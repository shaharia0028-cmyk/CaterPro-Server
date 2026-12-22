import { Router } from "express";
import { z } from "zod";
import { COLLECTIONS, getDb } from "../../db/mongo.js";
import { verifyJWT } from "../../middleware/auth.js";
import { validate } from "../../middleware/validate.js";
import { asyncHandler } from "../../utils/asyncHandler.js";
import { AppError } from "../../utils/errors.js";
import { toObjectId } from "../../utils/objectId.js";
import { emptyToUndefined } from "../../utils/pagination.js";

const router = Router();
router.use(verifyJWT);

const listQuery = z.object({
  unread: z.preprocess(emptyToUndefined, z.enum(["true"]).optional()),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

router.get(
  "/",
  validate(listQuery, "query"),
  asyncHandler(async (req, res) => {
    const q = req.query as unknown as z.infer<typeof listQuery>;
    const userId = toObjectId(req.user!.id);
    const col = getDb().collection(COLLECTIONS.notifications);
    const filter: Record<string, unknown> = { userId };
    if (q.unread) filter.isRead = false;
    const [data, unreadCount] = await Promise.all([
      col.find(filter).sort({ createdAt: -1 }).limit(q.limit).toArray(),
      col.countDocuments({ userId, isRead: false }),
    ]);
    res.json({ success: true, data, unreadCount });
  }),
);

router.patch(
  "/read-all",
  asyncHandler(async (req, res) => {
    await getDb()
      .collection(COLLECTIONS.notifications)
      .updateMany({ userId: toObjectId(req.user!.id), isRead: false }, { $set: { isRead: true } });
    res.json({ success: true });
  }),
);

router.patch(
  "/:id/read",
  asyncHandler(async (req, res) => {
    const result = await getDb()
      .collection(COLLECTIONS.notifications)
      .updateOne(
        { _id: toObjectId(String(req.params.id), "notification id") as any, userId: toObjectId(req.user!.id) },
        { $set: { isRead: true } },
      );
    if (!result.matchedCount) throw new AppError(404, "Notification not found");
    res.json({ success: true });
  }),
);

export default router;
