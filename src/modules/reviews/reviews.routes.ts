import { Router } from "express";
import { ObjectId, type Document } from "mongodb";
import { COLLECTIONS, getDb } from "../../db/mongo.js";
import { requireRole, verifyJWT } from "../../middleware/auth.js";
import { validate } from "../../middleware/validate.js";
import type { BookingDoc } from "../../types/index.js";
import { asyncHandler } from "../../utils/asyncHandler.js";
import { AppError } from "../../utils/errors.js";
import { toObjectId } from "../../utils/objectId.js";
import { pageMeta } from "../../utils/pagination.js";
import { notify } from "../notifications/notify.js";
import { createReviewSchema, featuredQuery, packageReviewsQuery, shortName } from "./reviews.schema.js";

const reviews = () => getDb().collection(COLLECTIONS.reviews);

const customerLookup: Document[] = [
  {
    $lookup: {
      from: COLLECTIONS.users,
      localField: "customerId",
      foreignField: "_id",
      as: "c",
      pipeline: [{ $project: { name: 1 } }],
    },
  },
  { $unwind: { path: "$c", preserveNullAndEmptyArrays: true } },
];

const router = Router();

/** Best recent reviews for the home page. */
router.get(
  "/featured",
  validate(featuredQuery, "query"),
  asyncHandler(async (req, res) => {
    const { limit } = req.query as unknown as { limit: number };
    const rows = await reviews()
      .aggregate([
        { $match: { rating: { $gte: 4 } } },
        { $sort: { rating: -1, createdAt: -1 } },
        { $limit: limit },
        ...customerLookup,
        {
          $lookup: {
            from: COLLECTIONS.bookings,
            localField: "bookingId",
            foreignField: "_id",
            as: "b",
            pipeline: [{ $project: { "packageSnapshot.name": 1, eventType: 1 } }],
          },
        },
        { $unwind: { path: "$b", preserveNullAndEmptyArrays: true } },
        { $project: { rating: 1, comment: 1, createdAt: 1, "c.name": 1, "b.packageSnapshot.name": 1, "b.eventType": 1 } },
      ])
      .toArray();
    res.json({
      success: true,
      data: rows.map((r) => ({
        _id: r._id,
        rating: r.rating,
        comment: r.comment,
        createdAt: r.createdAt,
        name: shortName(r.c?.name),
        packageName: r.b?.packageSnapshot?.name,
        eventType: r.b?.eventType,
      })),
    });
  }),
);

/** Reviews and rating summary for one package. */
router.get(
  "/package/:id",
  validate(packageReviewsQuery, "query"),
  asyncHandler(async (req, res) => {
    const q = req.query as unknown as { page: number; limit: number };
    const packageId = toObjectId(String(req.params.id), "package id");
    const [result] = await reviews()
      .aggregate([
        { $match: { packageId } },
        { $sort: { createdAt: -1, _id: -1 } },
        {
          $facet: {
            data: [{ $skip: (q.page - 1) * q.limit }, { $limit: q.limit }, ...customerLookup, { $project: { rating: 1, comment: 1, createdAt: 1, "c.name": 1 } }],
            summary: [{ $group: { _id: null, average: { $avg: "$rating" }, count: { $sum: 1 } } }],
          },
        },
      ])
      .toArray();
    const s = result?.summary?.[0];
    res.json({
      success: true,
      data: (result?.data ?? []).map((r: any) => ({ _id: r._id, rating: r.rating, comment: r.comment, createdAt: r.createdAt, name: shortName(r.c?.name) })),
      summary: { average: s ? Math.round(s.average * 10) / 10 : 0, count: s?.count ?? 0 },
      pagination: pageMeta(s?.count ?? 0, q.page, q.limit),
    });
  }),
);

/**
 * A customer may review a booking only when it is theirs, Completed, and verified Paid.
 * One review per booking is enforced by a unique index on bookingId.
 */
router.post(
  "/",
  verifyJWT,
  requireRole("customer"),
  validate(createReviewSchema),
  asyncHandler(async (req, res) => {
    const { bookingId, rating, comment } = req.body as { bookingId: string; rating: number; comment: string };
    const customerId = new ObjectId(req.user!.id);
    const booking = await getDb()
      .collection<BookingDoc>(COLLECTIONS.bookings)
      .findOne({ _id: new ObjectId(bookingId) as any, customerId });
    if (!booking) throw new AppError(404, "Booking not found");
    if (booking.bookingStatus !== "Completed") throw new AppError(409, "You can review a booking after the event is completed");

    const verifiedPayment = await getDb()
      .collection(COLLECTIONS.payments)
      .countDocuments({ bookingId: booking._id, status: "Paid" }, { limit: 1 });
    if (booking.paymentStatus !== "Paid" || !verifiedPayment) throw new AppError(409, "You can review a booking after payment is complete");

    const doc = {
      bookingId: booking._id,
      customerId,
      managerId: booking.managerId,
      packageId: booking.packageId,
      rating,
      comment,
      createdAt: new Date(),
    };
    try {
      const result = await reviews().insertOne(doc);
      await notify(booking.managerId, "review_received", `New ${rating}-star review for ${booking.packageSnapshot.name}`, booking._id);
      res.status(201).json({ success: true, data: { ...doc, _id: result.insertedId } });
    } catch (e: any) {
      if (e?.code === 11000) throw new AppError(409, "You have already reviewed this booking");
      throw e;
    }
  }),
);

export default router;
