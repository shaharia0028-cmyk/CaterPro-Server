import { Router } from "express";
import { ObjectId, type Document } from "mongodb";
import { COLLECTIONS, getDb } from "../../db/mongo.js";
import { requireRole, verifyJWT } from "../../middleware/auth.js";
import { validate } from "../../middleware/validate.js";
import type { PackageDoc } from "../../types/index.js";
import { asyncHandler } from "../../utils/asyncHandler.js";
import { AppError } from "../../utils/errors.js";
import { toObjectId } from "../../utils/objectId.js";
import {
  SORTS,
  buildPublicFilter,
  findPublicPackage,
  getInactiveManagerIds,
  paginatePackages,
  searchFilter,
} from "./packages.query.js";
import {
  adminPackagesQuery,
  createPackageSchema,
  ownPackagesQuery,
  publicPackagesQuery,
  updatePackageSchema,
  visibilitySchema,
  type PublicPackagesQuery,
} from "./packages.schema.js";

async function assertActiveCategory(categoryId: string) {
  const cat = await getDb()
    .collection(COLLECTIONS.categories)
    .findOne({ _id: new ObjectId(categoryId) as any, isActive: true });
  if (!cat) throw new AppError(400, "Category not found or inactive");
}

/** Hard delete when no booking references the package, otherwise archive (soft delete). */
async function removePackage(filter: Document) {
  const db = getDb();
  const pkg = await db.collection(COLLECTIONS.packages).findOne(filter, { projection: { _id: 1 } });
  if (!pkg) throw new AppError(404, "Package not found");
  const hasBookings = await db
    .collection(COLLECTIONS.bookings)
    .countDocuments({ packageId: pkg._id }, { limit: 1 });
  if (hasBookings) {
    await db
      .collection(COLLECTIONS.packages)
      .updateOne({ _id: pkg._id }, { $set: { isDeleted: true, isPublished: false, updatedAt: new Date() } });
    return "archived" as const;
  }
  await db.collection(COLLECTIONS.packages).deleteOne({ _id: pkg._id });
  return "deleted" as const;
}

// ===================== Public =====================
export const publicPackagesRouter = Router();

publicPackagesRouter.get(
  "/",
  validate(publicPackagesQuery, "query"),
  asyncHandler(async (req, res) => {
    const q = req.query as unknown as PublicPackagesQuery;
    const filter = buildPublicFilter(q, await getInactiveManagerIds());
    const result = await paginatePackages(filter, SORTS[q.sort], q.page, q.limit);
    res.json({ success: true, ...result });
  }),
);

publicPackagesRouter.get(
  "/featured",
  asyncHandler(async (_req, res) => {
    const filter = buildPublicFilter({ sort: "newest", page: 1, limit: 6 }, await getInactiveManagerIds());
    const { data } = await paginatePackages(filter, SORTS.newest, 1, 6);
    res.json({ success: true, data });
  }),
);

publicPackagesRouter.get(
  "/:id",
  asyncHandler(async (req, res) => {
    const pkg = await findPublicPackage(toObjectId(String(req.params.id), "package id"));
    if (!pkg) throw new AppError(404, "Package not found");
    res.json({ success: true, data: pkg });
  }),
);

// ===================== Manager =====================
export const managerPackagesRouter = Router();
managerPackagesRouter.use(verifyJWT, requireRole("manager"));

managerPackagesRouter.get(
  "/",
  validate(ownPackagesQuery, "query"),
  asyncHandler(async (req, res) => {
    const q = req.query as unknown as { search?: string; status?: string; page: number; limit: number };
    const filter: Document = { managerId: toObjectId(req.user!.id), isDeleted: false };
    if (q.status === "published") filter.isPublished = true;
    if (q.status === "draft") filter.isPublished = false;
    const search = searchFilter(q.search);
    if (search) Object.assign(filter, search);
    res.json({ success: true, ...(await paginatePackages(filter, SORTS.newest, q.page, q.limit)) });
  }),
);

managerPackagesRouter.get(
  "/:id",
  asyncHandler(async (req, res) => {
    const pkg = await getDb()
      .collection(COLLECTIONS.packages)
      .findOne({
        _id: toObjectId(String(req.params.id), "package id") as any,
        managerId: toObjectId(req.user!.id),
        isDeleted: false,
      });
    if (!pkg) throw new AppError(404, "Package not found");
    res.json({ success: true, data: pkg });
  }),
);

managerPackagesRouter.post(
  "/",
  validate(createPackageSchema),
  asyncHandler(async (req, res) => {
    const b = req.body;
    await assertActiveCategory(b.categoryId);
    const now = new Date();
    const doc: PackageDoc = {
      managerId: toObjectId(req.user!.id),
      categoryId: new ObjectId(b.categoryId),
      name: b.name,
      description: b.description,
      pricePerPerson: b.pricePerPerson,
      minGuests: b.minGuests ?? 1,
      images: b.images,
      menuItems: b.menuItems,
      additionalInfo: b.additionalInfo,
      isPublished: b.isPublished ?? false,
      isDeleted: false,
      createdAt: now,
      updatedAt: now,
    };
    const result = await getDb().collection<PackageDoc>(COLLECTIONS.packages).insertOne(doc);
    res.status(201).json({ success: true, data: { ...doc, _id: result.insertedId } });
  }),
);

managerPackagesRouter.patch(
  "/:id",
  validate(updatePackageSchema),
  asyncHandler(async (req, res) => {
    const id = toObjectId(String(req.params.id), "package id");
    const { categoryId, ...rest } = req.body;
    const set: Document = { ...rest, updatedAt: new Date() };
    if (categoryId) {
      await assertActiveCategory(categoryId);
      set.categoryId = new ObjectId(categoryId);
    }
    // Ownership is part of the filter: another manager's package simply "does not exist".
    const updated = await getDb()
      .collection(COLLECTIONS.packages)
      .findOneAndUpdate(
        { _id: id as any, managerId: toObjectId(req.user!.id), isDeleted: false },
        { $set: set },
        { returnDocument: "after" },
      );
    if (!updated) throw new AppError(404, "Package not found");
    res.json({ success: true, data: updated });
  }),
);

managerPackagesRouter.delete(
  "/:id",
  asyncHandler(async (req, res) => {
    const result = await removePackage({
      _id: toObjectId(String(req.params.id), "package id"),
      managerId: toObjectId(req.user!.id),
      isDeleted: false,
    });
    res.json({
      success: true,
      result,
      message: result === "archived" ? "Package has bookings, so it was archived instead of deleted" : "Package deleted",
    });
  }),
);

// ===================== Admin =====================
export const adminPackagesRouter = Router();
adminPackagesRouter.use(verifyJWT, requireRole("admin"));

adminPackagesRouter.get(
  "/",
  validate(adminPackagesQuery, "query"),
  asyncHandler(async (req, res) => {
    const q = req.query as unknown as {
      search?: string;
      category?: string;
      manager?: string;
      status?: string;
      page: number;
      limit: number;
    };
    const filter: Document = { isDeleted: false };
    if (q.category) filter.categoryId = new ObjectId(q.category);
    if (q.manager) filter.managerId = new ObjectId(q.manager);
    if (q.status === "published") filter.isPublished = true;
    if (q.status === "draft") filter.isPublished = false;
    const search = searchFilter(q.search);
    if (search) Object.assign(filter, search);
    res.json({ success: true, ...(await paginatePackages(filter, SORTS.newest, q.page, q.limit)) });
  }),
);

adminPackagesRouter.get(
  "/:id",
  asyncHandler(async (req, res) => {
    const doc = await getDb()
      .collection(COLLECTIONS.packages)
      .findOne({ _id: toObjectId(String(req.params.id), "package id") as any, isDeleted: false });
    if (!doc) throw new AppError(404, "Package not found");
    res.json({ success: true, data: doc });
  }),
);

adminPackagesRouter.patch(
  "/:id",
  validate(updatePackageSchema),
  asyncHandler(async (req, res) => {
    const { categoryId, ...rest } = req.body;
    const set: Document = { ...rest, updatedAt: new Date() };
    if (categoryId) {
      await assertActiveCategory(categoryId);
      set.categoryId = new ObjectId(categoryId);
    }
    const updated = await getDb()
      .collection(COLLECTIONS.packages)
      .findOneAndUpdate(
        { _id: toObjectId(String(req.params.id), "package id") as any, isDeleted: false },
        { $set: set },
        { returnDocument: "after" },
      );
    if (!updated) throw new AppError(404, "Package not found");
    res.json({ success: true, data: updated });
  }),
);

adminPackagesRouter.patch(
  "/:id/visibility",
  validate(visibilitySchema),
  asyncHandler(async (req, res) => {
    const updated = await getDb()
      .collection(COLLECTIONS.packages)
      .findOneAndUpdate(
        { _id: toObjectId(String(req.params.id), "package id") as any, isDeleted: false },
        { $set: { isPublished: req.body.isPublished, updatedAt: new Date() } },
        { returnDocument: "after", projection: { name: 1, isPublished: 1 } },
      );
    if (!updated) throw new AppError(404, "Package not found");
    res.json({ success: true, data: updated });
  }),
);

adminPackagesRouter.delete(
  "/:id",
  asyncHandler(async (req, res) => {
    const result = await removePackage({
      _id: toObjectId(String(req.params.id), "package id"),
      isDeleted: false,
    });
    res.json({ success: true, result });
  }),
);
