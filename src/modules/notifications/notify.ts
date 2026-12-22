import type { ObjectId } from "mongodb";
import { COLLECTIONS, getDb } from "../../db/mongo.js";

/** Creates an in-app notification. Never throws: a failed notification must not break the main action. */
export async function notify(userId: ObjectId, type: string, message: string, bookingId?: ObjectId) {
  try {
    await getDb().collection(COLLECTIONS.notifications).insertOne({
      userId,
      type,
      message,
      bookingId,
      isRead: false,
      createdAt: new Date(),
    });
  } catch (e) {
    console.error("notify failed", e);
  }
}
