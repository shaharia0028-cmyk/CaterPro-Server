import { Router } from "express";
import { ObjectId, type Document } from "mongodb";
import { z } from "zod";
import { COLLECTIONS, getDb } from "../../db/mongo.js";
import { requireRole, verifyJWT } from "../../middleware/auth.js";
import { validate } from "../../middleware/validate.js";
import { asyncHandler } from "../../utils/asyncHandler.js";
import { AppError } from "../../utils/errors.js";
import { httpUrl } from "../../utils/url.js";

const router = Router();
router.use(verifyJWT);

const blank = z.literal("");
const phone = z.string().trim().regex(/^[0-9+\-\s()]{7,20}$/, "Enter a valid phone number").or(blank);
const url = httpUrl.or(blank);

export const profileSchema = z
  .object({ name: z.string().trim().min(2).max(80), phone, image: url })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");

export const businessSchema = z
  .object({
    businessName: z.string().trim().min(2).max(100),
    businessDescription: z.string().trim().max(500).or(blank),
    address: z.string().trim().max(200).or(blank),
    businessImage: url,
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");

/** Empty string means "clear this field". Everything else is saved as is. */
export function toUpdate(values: Record<string, string | undefined>) {
  const $set: Document = { updatedAt: new Date() };
  const $unset: Document = {};
  for (const [k, v] of Object.entries(values)) {
    if (v === undefined) continue;
    if (v === "") $unset[k] = "";
    else $set[k] = v;
  }
  return Object.keys($unset).length ? { $set, $unset } : { $set };
}

const FIELDS = { name: 1, email: 1, phone: 1, image: 1, role: 1, businessName: 1, businessDescription: 1, address: 1, businessImage: 1 };

async function load(id: string) {
  return getDb().collection(COLLECTIONS.users).findOne({ _id: new ObjectId(id) as any }, { projection: FIELDS });
}

router.get(
  "/",
  asyncHandler(async (req, res) => {
    const user = await load(req.user!.id);
    if (!user) throw new AppError(404, "User not found");
    res.json({ success: true, data: user });
  }),
);

/** Only these fields can be changed here. Role, email and active status can never be edited by the user. */
router.patch(
  "/",
  validate(profileSchema),
  asyncHandler(async (req, res) => {
    await getDb().collection(COLLECTIONS.users).updateOne({ _id: new ObjectId(req.user!.id) as any }, toUpdate(req.body));
    res.json({ success: true, data: await load(req.user!.id) });
  }),
);

router.patch(
  "/business",
  requireRole("manager"),
  validate(businessSchema),
  asyncHandler(async (req, res) => {
    const body = req.body as Record<string, string>;
    await getDb().collection(COLLECTIONS.users).updateOne({ _id: new ObjectId(req.user!.id) as any }, toUpdate(body));
    res.json({ success: true, data: await load(req.user!.id) });
  }),
);

export default router;
