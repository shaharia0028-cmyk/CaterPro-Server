import { Router } from "express";
import { ObjectId, type Document } from "mongodb";
import { COLLECTIONS, getDb } from "../../db/mongo.js";
import { requireRole, verifyJWT } from "../../middleware/auth.js";
import { BOOKING_STATUSES } from "../../types/index.js";
import { asyncHandler } from "../../utils/asyncHandler.js";
import { personLookups } from "../bookings/bookings.routes.js";
import { fillMonths, lastMonths, monthsStart, type MonthRow } from "./months.js";

const router = Router();
router.use(verifyJWT);

const bookings = () => getDb().collection(COLLECTIONS.bookings);
const payments = () => getDb().collection(COLLECTIONS.payments);

/** Booking counts per status. All seven statuses are always present. */
async function statusCounts(match: Document) {
  const rows = await bookings()
    .aggregate([{ $match: match }, { $group: { _id: "$bookingStatus", n: { $sum: 1 } } }])
    .toArray();
  return Object.fromEntries(BOOKING_STATUSES.map((s) => [s, rows.find((r) => r._id === s)?.n ?? 0])) as Record<(typeof BOOKING_STATUSES)[number], number>;
}

/** Only verified (Paid) payments count as revenue. */
async function revenue(match: Document) {
  const [r] = await payments()
    .aggregate([{ $match: { ...match, status: "Paid" } }, { $group: { _id: null, total: { $sum: "$amount" }, count: { $sum: 1 } } }])
    .toArray();
  return { total: r?.total ?? 0, count: r?.count ?? 0 };
}

async function monthlyRevenue(match: Document, months = 6) {
  const slots = lastMonths(months);
  const rows = (await payments()
    .aggregate([
      { $match: { ...match, status: "Paid", paidAt: { $gte: monthsStart(slots) } } },
      {
        $group: {
          _id: {
            year: { $year: { date: "$paidAt", timezone: "Asia/Dhaka" } },
            month: { $month: { date: "$paidAt", timezone: "Asia/Dhaka" } },
          },
          amount: { $sum: "$amount" },
          count: { $sum: 1 },
        },
      },
    ])
    .toArray()) as unknown as MonthRow[];
  return fillMonths(rows, slots);
}

/** Most booked packages (cancelled and rejected requests do not count). */
async function popularPackages(match: Document, limit = 5) {
  return bookings()
    .aggregate([
      { $match: { ...match, bookingStatus: { $nin: ["Rejected", "Cancelled"] } } },
      {
        $group: {
          _id: "$packageId",
          name: { $first: "$packageSnapshot.name" },
          bookings: { $sum: 1 },
          guests: { $sum: "$guestCount" },
        },
      },
      { $sort: { bookings: -1, guests: -1, _id: 1 } },
      { $limit: limit },
      { $project: { _id: 1, name: 1, bookings: 1, guests: 1 } },
    ])
    .toArray();
}

/** Completed events that are not paid yet. */
async function awaitingPayment(match: Document) {
  const [r] = await bookings()
    .aggregate([
      { $match: { ...match, bookingStatus: "Completed", paymentStatus: { $in: ["Unpaid", "Pending", "Failed"] } } },
      { $group: { _id: null, count: { $sum: 1 }, amount: { $sum: "$totalAmount" } } },
    ])
    .toArray();
  return { count: r?.count ?? 0, amount: r?.amount ?? 0 };
}

async function recentBookings(match: Document, limit = 5) {
  return bookings()
    .aggregate([
      { $match: match },
      { $sort: { createdAt: -1, _id: -1 } },
      { $limit: limit },
      ...personLookups,
      {
        $project: {
          "packageSnapshot.name": 1,
          eventDate: 1,
          guestCount: 1,
          totalAmount: 1,
          bookingStatus: 1,
          paymentStatus: 1,
          "customer.name": 1,
          "manager.name": 1,
          "manager.businessName": 1,
        },
      },
    ])
    .toArray();
}

const ACTIVE = ["Confirmed", "Preparation", "In Progress"] as const;
const sum = (c: Record<string, number>, keys: readonly string[]) => keys.reduce((a, k) => a + (c[k] ?? 0), 0);

router.get(
  "/customer",
  requireRole("customer"),
  asyncHandler(async (req, res) => {
    const me = new ObjectId(req.user!.id);
    const [status, paid, awaiting, monthly, recent] = await Promise.all([
      statusCounts({ customerId: me }),
      revenue({ customerId: me }),
      awaitingPayment({ customerId: me }),
      monthlyRevenue({ customerId: me }),
      recentBookings({ customerId: me }),
    ]);
    res.json({
      success: true,
      data: {
        stats: {
          totalBookings: sum(status, BOOKING_STATUSES),
          pending: status.Pending,
          confirmed: sum(status, ACTIVE),
          completed: status.Completed,
          totalPaid: paid.total,
          awaitingPayment: awaiting,
        },
        statusDistribution: status,
        monthlySpending: monthly,
        recentBookings: recent,
      },
    });
  }),
);

router.get(
  "/manager",
  requireRole("manager"),
  asyncHandler(async (req, res) => {
    const me = new ObjectId(req.user!.id);
    const packagesCol = getDb().collection(COLLECTIONS.packages);
    const [status, received, awaiting, monthly, popular, recent, totalPackages, publishedPackages] = await Promise.all([
      statusCounts({ managerId: me }),
      revenue({ managerId: me }),
      awaitingPayment({ managerId: me }),
      monthlyRevenue({ managerId: me }),
      popularPackages({ managerId: me }),
      recentBookings({ managerId: me }),
      packagesCol.countDocuments({ managerId: me, isDeleted: false }),
      packagesCol.countDocuments({ managerId: me, isDeleted: false, isPublished: true }),
    ]);
    res.json({
      success: true,
      data: {
        stats: {
          totalPackages,
          publishedPackages,
          bookingRequests: sum(status, BOOKING_STATUSES),
          pendingRequests: status.Pending,
          confirmedBookings: sum(status, ACTIVE),
          completedEvents: status.Completed,
          receivedRevenue: received.total,
          successfulTransactions: received.count,
          awaitingPayment: awaiting,
        },
        statusDistribution: status,
        monthlyRevenue: monthly,
        popularPackages: popular,
        recentBookings: recent,
      },
    });
  }),
);

router.get(
  "/admin",
  requireRole("admin"),
  asyncHandler(async (_req, res) => {
    const db = getDb();
    const users = db.collection(COLLECTIONS.users);
    const all: Document = {};
    const [status, received, awaiting, monthly, popular, recent, customers, managers, packages, flagged, byManager] = await Promise.all([
      statusCounts(all),
      revenue(all),
      awaitingPayment(all),
      monthlyRevenue(all),
      popularPackages(all),
      recentBookings(all),
      users.countDocuments({ role: { $in: ["customer", null] } } as Document),
      users.countDocuments({ role: "manager" }),
      db.collection(COLLECTIONS.packages).countDocuments({ isDeleted: false }),
      bookings().countDocuments({ flagged: true }),
      // Bookings grouped by manager, with the manager's name looked up
      bookings()
        .aggregate([
          { $match: { bookingStatus: { $nin: ["Rejected", "Cancelled"] } } },
          { $group: { _id: "$managerId", bookings: { $sum: 1 }, completed: { $sum: { $cond: [{ $eq: ["$bookingStatus", "Completed"] }, 1, 0] } } } },
          { $sort: { bookings: -1, _id: 1 } },
          { $limit: 6 },
          {
            $lookup: {
              from: COLLECTIONS.users,
              localField: "_id",
              foreignField: "_id",
              as: "m",
              pipeline: [{ $project: { name: 1, businessName: 1 } }],
            },
          },
          { $unwind: { path: "$m", preserveNullAndEmptyArrays: true } },
          { $project: { bookings: 1, completed: 1, name: { $ifNull: ["$m.businessName", "$m.name"] } } },
        ])
        .toArray(),
    ]);
    res.json({
      success: true,
      data: {
        stats: {
          customers,
          managers,
          packages,
          bookings: sum(status, BOOKING_STATUSES),
          completedEvents: status.Completed,
          verifiedRevenue: received.total,
          successfulTransactions: received.count,
          awaitingPayment: awaiting,
          flaggedBookings: flagged,
        },
        statusDistribution: status,
        monthlyRevenue: monthly,
        popularPackages: popular,
        bookingsByManager: byManager,
        recentBookings: recent,
      },
    });
  }),
);

export default router;
