import { Router } from "express";
import { ObjectId, type Document } from "mongodb";
import { COLLECTIONS, getDb } from "../../db/mongo.js";
import { requireRole, verifyJWT } from "../../middleware/auth.js";
import { validate } from "../../middleware/validate.js";
import { notify } from "../notifications/notify.js";
import type { AuthUser, BookingDoc, BookingStatus, PackageDoc } from "../../types/index.js";
import { asyncHandler } from "../../utils/asyncHandler.js";
import { AppError } from "../../utils/errors.js";
import { toObjectId } from "../../utils/objectId.js";
import { pageMeta } from "../../utils/pagination.js";
import { getInactiveManagerIds } from "../packages/packages.query.js";
import {
  adminCancelSchema,
  createBookingSchema,
  flagSchema,
  listBookingsQuery,
  reportSchema,
  statusUpdateSchema,
  type ListBookingsQuery,
} from "./bookings.schema.js";
import { ACTIVE_DATE_STATUSES, canAdminCancel, canCustomerCancel, canManagerMove } from "./transitions.js";

const bookings = () => getDb().collection<BookingDoc>(COLLECTIONS.bookings);
const fmtDate = (d: Date) => d.toISOString().slice(0, 10);

/** Who can see which bookings. Anything outside the scope behaves as "not found". */
function scopeFilter(user: AuthUser): Document {
  if (user.role === "customer") return { customerId: new ObjectId(user.id) };
  if (user.role === "manager") return { managerId: new ObjectId(user.id) };
  return {};
}

export const personLookups: Document[] = [
  {
    $lookup: {
      from: COLLECTIONS.users,
      localField: "customerId",
      foreignField: "_id",
      as: "customer",
      pipeline: [{ $project: { name: 1, email: 1, phone: 1 } }],
    },
  },
  { $unwind: { path: "$customer", preserveNullAndEmptyArrays: true } },
  {
    $lookup: {
      from: COLLECTIONS.users,
      localField: "managerId",
      foreignField: "_id",
      as: "manager",
      pipeline: [{ $project: { name: 1, businessName: 1, phone: 1 } }],
    },
  },
  { $unwind: { path: "$manager", preserveNullAndEmptyArrays: true } },
];

async function listBookings(user: AuthUser, q: ListBookingsQuery, extra: Document = {}) {
  const filter: Document = { ...scopeFilter(user), ...extra };
  if (q.status) filter.bookingStatus = q.status;
  if (q.paymentStatus) filter.paymentStatus = q.paymentStatus;
  if (q.awaitingPayment) {
    filter.bookingStatus = "Completed";
    filter.paymentStatus = { $in: ["Unpaid", "Pending", "Failed"] };
  }
  if (q.flagged) filter.flagged = true;
  if (user.role === "admin") {
    if (q.managerId) filter.managerId = new ObjectId(q.managerId);
    if (q.date) {
      const start = new Date(`${q.date}T00:00:00.000Z`);
      filter.eventDate = { $gte: start, $lt: new Date(start.getTime() + 86_400_000) };
    }
    if (q.customer) {
      const name = new RegExp(q.customer.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      const found = await getDb().collection(COLLECTIONS.users).find({ name }, { projection: { _id: 1 } }).toArray();
      filter.customerId = { $in: found.map((u) => u._id) };
    }
  }

  const [result] = await bookings()
    .aggregate([
      { $match: filter },
      { $sort: { createdAt: -1, _id: -1 } },
      {
        $facet: {
          data: [
            { $skip: (q.page - 1) * q.limit },
            { $limit: q.limit },
            ...personLookups,
            { $project: { statusHistory: 0, "packageSnapshot.menuItems": 0, ...(user.role === "customer" && { flagReason: 0 }) } },
          ],
          total: [{ $count: "n" }],
        },
      },
    ])
    .toArray();
  return { data: result?.data ?? [], pagination: pageMeta(result?.total?.[0]?.n ?? 0, q.page, q.limit) };
}

async function findVisible(user: AuthUser, id: ObjectId) {
  const doc = await bookings().findOne({ _id: id as any, ...scopeFilter(user) });
  if (!doc) throw new AppError(404, "Booking not found");
  return doc;
}

// ============ Customer, manager, admin ============
export const bookingsRouter = Router();
bookingsRouter.use(verifyJWT);

/** Customer creates a booking request. The total is ALWAYS calculated here. */
bookingsRouter.post(
  "/",
  requireRole("customer"),
  validate(createBookingSchema),
  asyncHandler(async (req, res) => {
    const b = req.body as {
      packageId: string;
      eventType: string;
      eventDate: Date;
      location: string;
      guestCount: number;
      specialInstructions?: string;
    };
    const db = getDb();
    const inactive = await getInactiveManagerIds();
    const pkg = await db.collection<PackageDoc>(COLLECTIONS.packages).findOne({
      _id: new ObjectId(b.packageId),
      isPublished: true,
      isDeleted: false,
      ...(inactive.length ? { managerId: { $nin: inactive } } : {}),
    });
    if (!pkg) throw new AppError(404, "This package is not available");
    if (b.guestCount < pkg.minGuests) {
      throw new AppError(400, `This package needs at least ${pkg.minGuests} guests`);
    }

    const customerId = new ObjectId(req.user!.id);
    const duplicate = await bookings().findOne({
      customerId,
      packageId: pkg._id!,
      eventDate: b.eventDate,
      bookingStatus: { $nin: ["Rejected", "Cancelled"] },
    });
    if (duplicate) throw new AppError(409, "You already have a booking for this package on that date");

    const category = await db.collection(COLLECTIONS.categories).findOne({ _id: pkg.categoryId as any });
    const now = new Date();
    const doc: BookingDoc = {
      customerId,
      managerId: pkg.managerId,
      packageId: pkg._id!,
      packageSnapshot: {
        name: pkg.name,
        pricePerPerson: pkg.pricePerPerson,
        category: category?.name,
        menuItems: pkg.menuItems,
      },
      eventType: b.eventType,
      eventDate: b.eventDate,
      location: b.location,
      guestCount: b.guestCount,
      specialInstructions: b.specialInstructions,
      totalAmount: pkg.pricePerPerson * b.guestCount, // never taken from the client
      bookingStatus: "Pending",
      paymentStatus: "Unpaid",
      flagged: false,
      statusHistory: [{ status: "Pending", by: customerId, at: now }],
      createdAt: now,
      updatedAt: now,
    };
    const result = await bookings().insertOne(doc);
    await notify(
      pkg.managerId,
      "booking_request",
      `New booking request: ${pkg.name} for ${b.guestCount} guests on ${fmtDate(b.eventDate)}`,
      result.insertedId,
    );
    res.status(201).json({ success: true, data: { ...doc, _id: result.insertedId } });
  }),
);

bookingsRouter.get(
  "/",
  validate(listBookingsQuery, "query"),
  asyncHandler(async (req, res) => {
    res.json({ success: true, ...(await listBookings(req.user!, req.query as unknown as ListBookingsQuery)) });
  }),
);

bookingsRouter.get(
  "/:id",
  asyncHandler(async (req, res) => {
    const user = req.user!;
    const id = toObjectId(String(req.params.id), "booking id");
    await findVisible(user, id); // 404 when not visible to this caller
    const [doc] = await bookings()
      .aggregate([{ $match: { _id: id } }, ...personLookups])
      .toArray();

    // Warning only: other active bookings for the same manager on the same day.
    let dateConflicts = 0;
    if (user.role !== "customer") {
      dateConflicts = await bookings().countDocuments({
        _id: { $ne: id as any },
        managerId: doc.managerId,
        eventDate: doc.eventDate,
        bookingStatus: { $in: ACTIVE_DATE_STATUSES },
      });
    }
    const review = await getDb()
      .collection(COLLECTIONS.reviews)
      .findOne({ bookingId: id }, { projection: { rating: 1, comment: 1, createdAt: 1 } });
    if (user.role === "customer") delete doc.flagReason; // may hold the other party's report
    res.json({ success: true, data: { ...doc, dateConflicts, review: review ?? null } });
  }),
);

/** Customer cancels their own Pending booking. */
bookingsRouter.patch(
  "/:id/cancel",
  requireRole("customer"),
  asyncHandler(async (req, res) => {
    const id = toObjectId(String(req.params.id), "booking id");
    const booking = await findVisible(req.user!, id);
    if (!canCustomerCancel(booking.bookingStatus)) {
      throw new AppError(409, "Only pending bookings can be cancelled");
    }
    const now = new Date();
    // Conditional update: if the manager accepted in the meantime this matches nothing.
    const updated = await bookings().findOneAndUpdate(
      { _id: id as any, customerId: booking.customerId, bookingStatus: "Pending" },
      {
        $set: { bookingStatus: "Cancelled", updatedAt: now },
        $push: { statusHistory: { status: "Cancelled", by: booking.customerId, at: now, note: "Cancelled by customer" } },
      },
      { returnDocument: "after" },
    );
    if (!updated) throw new AppError(409, "This booking was just updated. Refresh and try again");
    await notify(booking.managerId, "booking_cancelled", `A customer cancelled the request for ${booking.packageSnapshot.name}`, id);
    res.json({ success: true, data: updated });
  }),
);

/** Customer or manager reports a problem. It lands in the admin's flagged list. */
bookingsRouter.patch(
  "/:id/report",
  requireRole("customer", "manager"),
  validate(reportSchema),
  asyncHandler(async (req, res) => {
    const id = toObjectId(String(req.params.id), "booking id");
    const booking = await findVisible(req.user!, id);
    const result = await bookings().updateOne(
      { _id: id as any, flagged: { $ne: true } },
      { $set: { flagged: true, flagReason: `Reported by ${req.user!.role}: ${req.body.reason}`, updatedAt: new Date() } },
    );
    if (!result.modifiedCount) throw new AppError(409, "This booking is already under review");

    const admins = await getDb().collection(COLLECTIONS.users).find({ role: "admin" }, { projection: { _id: 1 } }).toArray();
    await Promise.all(
      admins.map((a) => notify(a._id, "booking_reported", `Issue reported on ${booking.packageSnapshot.name}`, id)),
    );
    res.json({ success: true });
  }),
);

// ============ Manager ============
const MESSAGES: Record<string, (b: BookingDoc, reason?: string) => string> = {
  Confirmed: (b) => `Your booking for ${b.packageSnapshot.name} on ${fmtDate(b.eventDate)} was accepted`,
  Rejected: (b, r) => `Your booking for ${b.packageSnapshot.name} was declined: ${r}`,
  Preparation: (b) => `Preparation has started for ${b.packageSnapshot.name}`,
  "In Progress": (b) => `Your catering service for ${b.packageSnapshot.name} is now in progress`,
  Completed: (b) => `Your event is completed. You can now pay ${b.totalAmount} BDT for ${b.packageSnapshot.name}`,
};

bookingsRouter.patch(
  "/:id/status",
  requireRole("manager"),
  validate(statusUpdateSchema),
  asyncHandler(async (req, res) => {
    const id = toObjectId(String(req.params.id), "booking id");
    const { status, reason } = req.body as { status: BookingStatus; reason?: string };
    const booking = await findVisible(req.user!, id); // managers only see their own

    if (!canManagerMove(booking.bookingStatus, status)) {
      throw new AppError(409, `A booking that is "${booking.bookingStatus}" cannot move to "${status}"`);
    }
    const now = new Date();
    const set: Document = { bookingStatus: status, updatedAt: now };
    if (status === "Rejected") set.rejectionReason = reason;

    const updated = await bookings().findOneAndUpdate(
      { _id: id as any, managerId: booking.managerId, bookingStatus: booking.bookingStatus },
      {
        $set: set,
        $push: { statusHistory: { status, by: booking.managerId, at: now, ...(reason && { note: reason }) } },
      },
      { returnDocument: "after" },
    );
    if (!updated) throw new AppError(409, "This booking was just updated. Refresh and try again");
    await notify(booking.customerId, `booking_${status.toLowerCase().replace(/ /g, "_")}`, MESSAGES[status](booking, reason), id);
    res.json({ success: true, data: updated });
  }),
);

// ============ Admin ============
export const adminBookingsRouter = Router();
adminBookingsRouter.use(verifyJWT, requireRole("admin"));

adminBookingsRouter.get(
  "/",
  validate(listBookingsQuery, "query"),
  asyncHandler(async (req, res) => {
    res.json({ success: true, ...(await listBookings(req.user!, req.query as unknown as ListBookingsQuery)) });
  }),
);

adminBookingsRouter.patch(
  "/:id/flag",
  validate(flagSchema),
  asyncHandler(async (req, res) => {
    const id = toObjectId(String(req.params.id), "booking id");
    const { flagged, reason, note } = req.body as { flagged: boolean; reason?: string; note?: string };
    const updated = await bookings().findOneAndUpdate(
      { _id: id as any },
      {
        $set: {
          flagged,
          flagReason: flagged ? reason : undefined,
          ...(note !== undefined && { adminNote: note }),
          updatedAt: new Date(),
        },
      },
      { returnDocument: "after", projection: { statusHistory: 0 } },
    );
    if (!updated) throw new AppError(404, "Booking not found");
    res.json({ success: true, data: updated });
  }),
);

adminBookingsRouter.patch(
  "/:id/cancel",
  validate(adminCancelSchema),
  asyncHandler(async (req, res) => {
    const id = toObjectId(String(req.params.id), "booking id");
    const booking = await bookings().findOne({ _id: id as any });
    if (!booking) throw new AppError(404, "Booking not found");
    if (!canAdminCancel(booking.bookingStatus)) throw new AppError(409, "This booking is already finished");
    if (booking.paymentStatus === "Paid") throw new AppError(409, "A paid booking cannot be cancelled here");

    const now = new Date();
    const note = req.body.note as string;
    const updated = await bookings().findOneAndUpdate(
      { _id: id as any, bookingStatus: booking.bookingStatus },
      {
        $set: { bookingStatus: "Cancelled", adminNote: note, updatedAt: now },
        $push: { statusHistory: { status: "Cancelled", by: new ObjectId(req.user!.id), at: now, note: `Admin: ${note}` } },
      },
      { returnDocument: "after", projection: { statusHistory: 0 } },
    );
    if (!updated) throw new AppError(409, "This booking was just updated. Refresh and try again");
    const msg = `A booking for ${booking.packageSnapshot.name} was cancelled by the admin`;
    await Promise.all([notify(booking.customerId, "booking_cancelled", msg, id), notify(booking.managerId, "booking_cancelled", msg, id)]);
    res.json({ success: true, data: updated });
  }),
);
