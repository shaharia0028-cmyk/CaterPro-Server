import { Router } from "express";
import { ObjectId, type Document } from "mongodb";
import { z } from "zod";
import { COLLECTIONS, getDb } from "../../db/mongo.js";
import { requireRole, verifyJWT } from "../../middleware/auth.js";
import { validate } from "../../middleware/validate.js";
import { asyncHandler } from "../../utils/asyncHandler.js";
import { AppError } from "../../utils/errors.js";
import { toObjectId } from "../../utils/objectId.js";
import { emptyToUndefined, escapeRegex, optionalString, pageMeta, paginationFields } from "../../utils/pagination.js";

const router = Router();

const listQuery = z.object({
  search: optionalString(60),
  status: z.preprocess(emptyToUndefined, z.enum(["active", "inactive"]).optional()),
  ...paginationFields(10, 50),
});
type ListQuery = z.infer<typeof listQuery>;

const activeSchema = z.object({ isActive: z.boolean() });

const userProjection: Document = {
  name: 1,
  email: 1,
  image: 1,
  phone: 1,
  isActive: 1,
  createdAt: 1,
  businessName: 1,
  address: 1,
};

function listUsers(role: "manager" | "customer") {
  return asyncHandler(async (req, res) => {
    const q = req.query as unknown as ListQuery;
    const filter: Document = { role };
    if (role === "customer") filter.role = { $in: ["customer", null] }; // users created before roles existed
    if (q.status === "inactive") filter.isActive = false;
    if (q.status === "active") filter.isActive = { $ne: false };
    if (q.search) {
      const rx = new RegExp(escapeRegex(q.search), "i");
      filter.$or = [{ name: rx }, { email: rx }, { businessName: rx }];
    }

    const extra: Document[] =
      role === "manager"
        ? [
            {
              $lookup: {
                from: COLLECTIONS.packages,
                let: { mid: "$_id" },
                pipeline: [
                  { $match: { $expr: { $and: [{ $eq: ["$managerId", "$$mid"] }, { $eq: ["$isDeleted", false] }] } } },
                  { $count: "n" },
                ],
                as: "pc",
              },
            },
            { $addFields: { packageCount: { $ifNull: [{ $arrayElemAt: ["$pc.n", 0] }, 0] } } },
            { $project: { pc: 0 } },
          ]
        : [];

    const [result] = await getDb()
      .collection(COLLECTIONS.users)
      .aggregate([
        { $match: filter },
        { $sort: { createdAt: -1, _id: -1 } },
        {
          $facet: {
            data: [
              { $skip: (q.page - 1) * q.limit },
              { $limit: q.limit },
              { $project: userProjection },
              ...extra,
            ],
            total: [{ $count: "n" }],
          },
        },
      ])
      .toArray();

    res.json({
      success: true,
      data: result?.data ?? [],
      pagination: pageMeta(result?.total?.[0]?.n ?? 0, q.page, q.limit),
    });
  });
}

router.get("/managers", verifyJWT, requireRole("admin"), validate(listQuery, "query"), listUsers("manager"));
router.get("/customers", verifyJWT, requireRole("admin"), validate(listQuery, "query"), listUsers("customer"));

/** Activate or deactivate a manager or customer. Admin accounts cannot be changed here. */
router.patch(
  "/users/:id/active",
  verifyJWT,
  requireRole("admin"),
  validate(activeSchema),
  asyncHandler(async (req, res) => {
    const id = toObjectId(String(req.params.id), "user id");
    if (id.toString() === req.user!.id) throw new AppError(400, "You cannot change your own account");

    const users = getDb().collection(COLLECTIONS.users);
    const user = await users.findOne({ _id: id as any }, { projection: { role: 1 } });
    if (!user) throw new AppError(404, "User not found");
    if (user.role === "admin") throw new AppError(403, "Admin accounts cannot be changed here");

    await users.updateOne({ _id: id as any }, { $set: { isActive: req.body.isActive, updatedAt: new Date() } });

    if (!req.body.isActive) {
      // End any active sessions right away (userId may be stored as string or ObjectId).
      await getDb()
        .collection("session")
        .deleteMany({ userId: { $in: [id.toString(), id] as any[] } });
    }
    res.json({ success: true, data: { _id: id, isActive: req.body.isActive } });
  }),
);

/** One manager or customer with their packages and bookings. */
router.get(
  "/users/:id",
  verifyJWT,
  requireRole("admin"),
  asyncHandler(async (req, res) => {
    const id = toObjectId(String(req.params.id), "user id");
    const db = getDb();
    const user = await db.collection(COLLECTIONS.users).findOne({ _id: id as any }, { projection: userProjection });
    if (!user) throw new AppError(404, "User not found");
    const [packages, bookings] = await Promise.all([
      db.collection(COLLECTIONS.packages).find({ managerId: id, isDeleted: false }, { projection: { name: 1, pricePerPerson: 1 } }).toArray(),
      db
        .collection(COLLECTIONS.bookings)
        .find({ $or: [{ managerId: id }, { customerId: id }] }, { projection: { "packageSnapshot.name": 1, eventDate: 1, bookingStatus: 1, paymentStatus: 1, totalAmount: 1 } })
        .sort({ createdAt: -1 })
        .limit(50)
        .toArray(),
    ]);
    res.json({ success: true, data: { user, packages, bookings } });
  }),
);

/** Admin promotes a customer to Manager or Admin. */
router.patch(
  "/users/:id/role",
  verifyJWT,
  requireRole("admin"),
  asyncHandler(async (req, res) => {
    const role = req.body?.role;
    if (role !== "manager" && role !== "admin") throw new AppError(400, "Role must be manager or admin");
    const id = toObjectId(String(req.params.id), "user id");
    const result = await getDb()
      .collection(COLLECTIONS.users)
      .updateOne({ _id: id as any, role: { $in: ["customer", null] } }, { $set: { role, updatedAt: new Date() } });
    if (!result.matchedCount) throw new AppError(404, "Customer not found");
    // Sign the user out so the new role applies at the next login.
    await getDb().collection("session").deleteMany({ userId: { $in: [id.toString(), id] as any[] } });
    res.json({ success: true, data: { _id: id, role } });
  }),
);

export default router;
