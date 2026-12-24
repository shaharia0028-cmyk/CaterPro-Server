import { Router, type Request, type Response } from "express";
import { ObjectId, type Document } from "mongodb";
import rateLimit from "express-rate-limit";
import { env } from "../../config/env.js";
import { COLLECTIONS, getDb } from "../../db/mongo.js";
import { requireRole, verifyJWT } from "../../middleware/auth.js";
import { validate } from "../../middleware/validate.js";
import type { AuthUser, BookingDoc, PaymentDoc } from "../../types/index.js";
import { asyncHandler } from "../../utils/asyncHandler.js";
import { AppError } from "../../utils/errors.js";
import { toObjectId } from "../../utils/objectId.js";
import { pageMeta } from "../../utils/pagination.js";
import { callbackSchema, historyQuery, initiateSchema, verifySchema, type HistoryQuery } from "./payments.schema.js";
import { failAttempt, newTransactionId, settleFromGateway } from "./payments.service.js";
import * as gateway from "./sslcommerz.js";

const payments = () => getDb().collection<PaymentDoc>(COLLECTIONS.payments);
const bookings = () => getDb().collection<BookingDoc>(COLLECTIONS.bookings);

const paymentLimiter = rateLimit({
  windowMs: 60_000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: "Too many payment requests. Please wait a moment." },
});

// ===================== Gateway callbacks (public, never trusted) =====================
export const paymentCallbacksRouter = Router();

const clientBase = () => env.clientOrigins[0];

function redirectToClient(res: Response, tranId: string | undefined, result: string) {
  if (!tranId) return res.redirect(303, `${clientBase()}/dashboard`);
  res.redirect(303, `${clientBase()}/payment/status?tran_id=${encodeURIComponent(tranId)}&result=${result}`);
}

function readCallback(req: Request) {
  const parsed = callbackSchema.safeParse({ ...(req.query as object), ...(req.body as object) });
  return parsed.success ? parsed.data : {};
}

/** Success, fail and cancel pages all go through the same check: ask the gateway what really happened. */
async function handleReturn(kind: "success" | "fail" | "cancel", req: Request, res: Response) {
  const { tran_id: tranId, val_id: valId } = readCallback(req);
  if (!tranId) return redirectToClient(res, undefined, kind);

  const { outcome, payment } = await settleFromGateway(tranId, valId);
  if (outcome === "paid" || outcome === "already_paid") return redirectToClient(res, tranId, "success");

  if (payment && payment.status === "Pending" && outcome !== "risky") {
    await failAttempt(payment, kind === "cancel" ? "Cancelled by customer" : "Payment failed or was declined", kind === "cancel" ? "Unpaid" : "Failed");
  }
  return redirectToClient(res, tranId, outcome === "risky" ? "pending" : kind === "cancel" ? "cancelled" : "failed");
}

for (const kind of ["success", "fail", "cancel"] as const) {
  paymentCallbacksRouter.all(
    `/ssl/${kind}`,
    asyncHandler(async (req, res) => {
      await handleReturn(kind, req, res);
    }),
  );
}

/** Server-to-server notification. Safe to receive many times. */
paymentCallbacksRouter.post(
  "/ssl/ipn",
  asyncHandler(async (req, res) => {
    const { tran_id: tranId, val_id: valId } = readCallback(req);
    if (tranId) await settleFromGateway(tranId, valId);
    res.status(200).send("OK");
  }),
);

// ===================== Authenticated =====================
export const paymentsRouter = Router();

paymentsRouter.post(
  "/initiate",
  paymentLimiter,
  verifyJWT,
  requireRole("customer"),
  validate(initiateSchema),
  asyncHandler(async (req, res) => {
    if (!gateway.isConfigured()) throw new AppError(503, "Online payment is not available yet. Please contact the administrator.");

    const customerId = new ObjectId(req.user!.id);
    const booking = await bookings().findOne({ _id: toObjectId(req.body.bookingId, "booking id") as any, customerId });
    if (!booking) throw new AppError(404, "Booking not found");
    if (booking.bookingStatus !== "Completed") throw new AppError(409, "Payment opens after the catering service is completed");
    if (booking.paymentStatus === "Paid") throw new AppError(409, "This booking is already paid");

    // The amount comes from the stored booking. Anything the client sends is ignored.
    const amount = booking.totalAmount;
    const user = await getDb().collection(COLLECTIONS.users).findOne({ _id: customerId as any }, { projection: { phone: 1 } });

    // A second tab or double click must not open a second charge.
    const open = await payments().find({ bookingId: booking._id!, status: "Pending" }).sort({ createdAt: -1 }).limit(5).toArray();
    for (const attempt of open) {
      const { outcome } = await settleFromGateway(attempt.transactionId);
      if (outcome === "paid" || outcome === "already_paid") throw new AppError(409, "This booking is already paid");
    }
    const recent = open.find((a) => a.gatewayUrl && Date.now() - a.createdAt.getTime() < 10 * 60_000);
    if (recent) {
      return void res.json({ success: true, data: { gatewayUrl: recent.gatewayUrl, transactionId: recent.transactionId } });
    }

    const now = new Date();
    const payment: PaymentDoc = {
      bookingId: booking._id!,
      customerId,
      managerId: booking.managerId,
      amount,
      gateway: "sslcommerz",
      transactionId: newTransactionId(),
      status: "Pending",
      createdAt: now,
    };
    const inserted = await payments().insertOne(payment);
    await bookings().updateOne({ _id: booking._id as any, paymentStatus: { $ne: "Paid" } }, { $set: { paymentStatus: "Pending", updatedAt: now } });

    const api = `${env.SERVER_URL.replace(/\/$/, "")}/api/v1/payments/ssl`;
    try {
      const session = await gateway.initSession({
        transactionId: payment.transactionId,
        amount,
        bookingId: String(booking._id),
        productName: booking.packageSnapshot.name,
        customer: {
          name: req.user!.name || "Customer",
          email: req.user!.email,
          phone: (user?.phone as string | undefined) || "01000000000",
          address: booking.location,
        },
        urls: { success: `${api}/success`, fail: `${api}/fail`, cancel: `${api}/cancel`, ipn: `${api}/ipn` },
      });
      await payments().updateOne({ _id: inserted.insertedId as any }, { $set: { sessionKey: session.sessionKey, gatewayUrl: session.gatewayUrl } });
      res.json({ success: true, data: { gatewayUrl: session.gatewayUrl, transactionId: payment.transactionId } });
    } catch (e) {
      await failAttempt({ ...payment, _id: inserted.insertedId }, "Could not start the gateway session");
      throw e;
    }
  }),
);

/** The status page calls this. It asks the gateway again if the attempt is still pending (late callbacks). */
paymentsRouter.post(
  "/verify",
  paymentLimiter,
  verifyJWT,
  validate(verifySchema),
  asyncHandler(async (req, res) => {
    const user = req.user!;
    const owned = await payments().findOne({ transactionId: req.body.transactionId });
    const visible =
      owned &&
      (user.role === "admin" ||
        (user.role === "customer" && String(owned.customerId) === user.id) ||
        (user.role === "manager" && String(owned.managerId) === user.id));
    if (!visible) throw new AppError(404, "Payment not found");

    if (owned.status === "Pending" && gateway.isConfigured()) await settleFromGateway(owned.transactionId);
    const current = await payments().findOne({ transactionId: owned.transactionId });
    res.json({
      success: true,
      data: {
        transactionId: current!.transactionId,
        status: current!.status,
        amount: current!.amount,
        bookingId: current!.bookingId,
        paidAt: current!.paidAt,
        note: current!.note,
      },
    });
  }),
);

function scope(user: AuthUser): Document {
  if (user.role === "customer") return { customerId: new ObjectId(user.id) };
  if (user.role === "manager") return { managerId: new ObjectId(user.id) };
  return {};
}

const historyHandler = asyncHandler(async (req, res) => {
  const q = req.query as unknown as HistoryQuery;
  const filter: Document = { ...scope(req.user!) };
  if (q.status) filter.status = q.status;

  const [result] = await payments()
    .aggregate([
      { $match: filter },
      { $sort: { createdAt: -1, _id: -1 } },
      {
        $facet: {
          data: [
            { $skip: (q.page - 1) * q.limit },
            { $limit: q.limit },
            {
              $lookup: {
                from: COLLECTIONS.bookings,
                localField: "bookingId",
                foreignField: "_id",
                as: "booking",
                pipeline: [{ $project: { "packageSnapshot.name": 1, eventDate: 1, eventType: 1 } }],
              },
            },
            { $unwind: { path: "$booking", preserveNullAndEmptyArrays: true } },
            {
              $lookup: {
                from: COLLECTIONS.users,
                localField: "customerId",
                foreignField: "_id",
                as: "customer",
                pipeline: [{ $project: { name: 1, email: 1 } }],
              },
            },
            { $unwind: { path: "$customer", preserveNullAndEmptyArrays: true } },
            {
              $lookup: {
                from: COLLECTIONS.users,
                localField: "managerId",
                foreignField: "_id",
                as: "manager",
                pipeline: [{ $project: { name: 1, businessName: 1 } }],
              },
            },
            { $unwind: { path: "$manager", preserveNullAndEmptyArrays: true } },
            { $project: { gatewayRef: 0, sessionKey: 0, gatewayUrl: 0 } },
          ],
          total: [{ $count: "n" }],
          paid: [{ $match: { status: "Paid" } }, { $group: { _id: null, amount: { $sum: "$amount" }, count: { $sum: 1 } } }],
        },
      },
    ])
    .toArray();

  res.json({
    success: true,
    data: result?.data ?? [],
    pagination: pageMeta(result?.total?.[0]?.n ?? 0, q.page, q.limit),
    // Only verified payments count as received money
    summary: { paidTotal: result?.paid?.[0]?.amount ?? 0, paidCount: result?.paid?.[0]?.count ?? 0 },
  });
});

paymentsRouter.get("/history", verifyJWT, validate(historyQuery, "query"), historyHandler);

export const adminTransactionsRouter = Router();
adminTransactionsRouter.get("/", verifyJWT, requireRole("admin"), validate(historyQuery, "query"), historyHandler);
