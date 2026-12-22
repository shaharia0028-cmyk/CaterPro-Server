import { Router } from "express";
import { COLLECTIONS, getDb } from "../../db/mongo.js";
import { requireRole, verifyJWT } from "../../middleware/auth.js";
import { validate } from "../../middleware/validate.js";
import { asyncHandler } from "../../utils/asyncHandler.js";
import { AppError } from "../../utils/errors.js";
import { toObjectId } from "../../utils/objectId.js";
import { createCategorySchema, updateCategorySchema } from "./categories.schema.js";

/** Adds packageCount to each category (non-deleted; published only for the public list). */
function withPackageCount(publishedOnly: boolean) {
  const conds: unknown[] = [{ $eq: ["$categoryId", "$$cid"] }, { $eq: ["$isDeleted", false] }];
  if (publishedOnly) conds.push({ $eq: ["$isPublished", true] });
  return [
    {
      $lookup: {
        from: COLLECTIONS.packages,
        let: { cid: "$_id" },
        pipeline: [{ $match: { $expr: { $and: conds } } }, { $count: "n" }],
        as: "pc",
      },
    },
    { $addFields: { packageCount: { $ifNull: [{ $arrayElemAt: ["$pc.n", 0] }, 0] } } },
    { $project: { pc: 0 } },
  ];
}

// ---------- Public ----------
export const publicCategoriesRouter = Router();

publicCategoriesRouter.get(
  "/",
  asyncHandler(async (_req, res) => {
    const data = await getDb()
      .collection(COLLECTIONS.categories)
      .aggregate([{ $match: { isActive: true } }, { $sort: { name: 1 } }, ...withPackageCount(true)])
      .toArray();
    res.json({ success: true, data });
  }),
);

// ---------- Admin ----------
export const adminCategoriesRouter = Router();
adminCategoriesRouter.use(verifyJWT, requireRole("admin"));

adminCategoriesRouter.get(
  "/",
  asyncHandler(async (_req, res) => {
    const data = await getDb()
      .collection(COLLECTIONS.categories)
      .aggregate([{ $sort: { name: 1 } }, ...withPackageCount(false)])
      .toArray();
    res.json({ success: true, data });
  }),
);

adminCategoriesRouter.post(
  "/",
  validate(createCategorySchema),
  asyncHandler(async (req, res) => {
    const now = new Date();
    const doc = { ...req.body, isActive: true, createdAt: now, updatedAt: now };
    try {
      const result = await getDb().collection(COLLECTIONS.categories).insertOne(doc);
      res.status(201).json({ success: true, data: { _id: result.insertedId, ...doc } });
    } catch (e: any) {
      if (e?.code === 11000) throw new AppError(409, "A category with this name already exists");
      throw e;
    }
  }),
);

adminCategoriesRouter.patch(
  "/:id",
  validate(updateCategorySchema),
  asyncHandler(async (req, res) => {
    const id = toObjectId(String(req.params.id), "category id");
    try {
      const updated = await getDb()
        .collection(COLLECTIONS.categories)
        .findOneAndUpdate({ _id: id }, { $set: { ...req.body, updatedAt: new Date() } }, { returnDocument: "after" });
      if (!updated) throw new AppError(404, "Category not found");
      res.json({ success: true, data: updated });
    } catch (e: any) {
      if (e?.code === 11000) throw new AppError(409, "A category with this name already exists");
      throw e;
    }
  }),
);

adminCategoriesRouter.delete(
  "/:id",
  asyncHandler(async (req, res) => {
    const id = toObjectId(String(req.params.id), "category id");
    const db = getDb();
    const inUse = await db.collection(COLLECTIONS.packages).countDocuments({ categoryId: id, isDeleted: false }, { limit: 1 });
    if (inUse) {
      throw new AppError(409, "This category has packages. Deactivate it instead of deleting.");
    }
    const result = await db.collection(COLLECTIONS.categories).deleteOne({ _id: id });
    if (!result.deletedCount) throw new AppError(404, "Category not found");
    res.json({ success: true, message: "Category deleted" });
  }),
);
