import { Router } from "express";
import { ObjectId } from "mongodb";
import { COLLECTIONS, getDb } from "../../db/mongo.js";
import { requireRole, verifyJWT } from "../../middleware/auth.js";
import { asyncHandler } from "../../utils/asyncHandler.js";
import { AppError } from "../../utils/errors.js";
import { SORTS, buildPublicFilter, findPublicPackage, getInactiveManagerIds, paginatePackages } from "../packages/packages.query.js";

const router = Router();
router.use(verifyJWT, requireRole("customer"));

const list = () => getDb().collection(COLLECTIONS.wishlists);

function parseId(value: unknown) {
  if (typeof value !== "string" || !ObjectId.isValid(value)) throw new AppError(400, "Invalid package id");
  return new ObjectId(value);
}

/** Saved packages that are still publicly visible. */
router.get(
  "/",
  asyncHandler(async (req, res) => {
    const rows = await list().find({ customerId: new ObjectId(req.user!.id) }).toArray();
    const filter = buildPublicFilter({} as any, await getInactiveManagerIds());
    filter._id = { $in: rows.map((r) => r.packageId) };
    const { data } = await paginatePackages(filter, SORTS.newest!, 1, 100);
    res.json({ success: true, data });
  }),
);

router.get(
  "/:packageId",
  asyncHandler(async (req, res) => {
    const found = await list().findOne({ customerId: new ObjectId(req.user!.id), packageId: parseId(req.params.packageId) });
    res.json({ success: true, data: { saved: Boolean(found) } });
  }),
);

router.put(
  "/:packageId",
  asyncHandler(async (req, res) => {
    const packageId = parseId(req.params.packageId);
    if (!(await findPublicPackage(packageId))) throw new AppError(404, "Package not found");
    const key = { customerId: new ObjectId(req.user!.id), packageId };
    await list().updateOne(key, { $setOnInsert: { ...key, createdAt: new Date() } }, { upsert: true });
    res.json({ success: true, data: { saved: true } });
  }),
);

router.delete(
  "/:packageId",
  asyncHandler(async (req, res) => {
    await list().deleteOne({ customerId: new ObjectId(req.user!.id), packageId: parseId(req.params.packageId) });
    res.json({ success: true, data: { saved: false } });
  }),
);

export default router;
