import { MongoClient, type Db } from "mongodb";
import { env } from "../config/env.js";

let client: MongoClient | null = null;
let db: Db | null = null;

export const COLLECTIONS = {
  users: "user", // BetterAuth default collection name
  categories: "categories",
  packages: "packages",
  bookings: "bookings",
  payments: "payments",
  reviews: "reviews",
  notifications: "notifications",
  messages: "messages",
  chatLogs: "chatLogs",
  wishlists: "wishlists",
} as const;

export async function connectDb(): Promise<Db> {
  if (db) return db;
  client = new MongoClient(env.MONGODB_URI);
  await client.connect();
  db = client.db(env.DB_NAME);
  await ensureIndexes(db);
  console.log(`MongoDB connected (${env.DB_NAME})`);
  return db;
}

export function getDb(): Db {
  if (!db) throw new Error("Database not connected. Call connectDb() first.");
  return db;
}

export async function closeDb() {
  await client?.close();
  client = null;
  db = null;
}

async function ensureIndexes(database: Db) {
  const c = COLLECTIONS;
  await Promise.all([
    database.collection(c.wishlists).createIndex({ customerId: 1, packageId: 1 }, { unique: true }),
    database.collection(c.packages).createIndexes([
      { key: { managerId: 1 } },
      { key: { categoryId: 1 } },
      { key: { isPublished: 1, isDeleted: 1, pricePerPerson: 1 } },
      { key: { name: "text" } },
    ]),
    database.collection(c.bookings).createIndexes([
      { key: { customerId: 1, createdAt: -1 } },
      { key: { managerId: 1, eventDate: 1 } },
      { key: { bookingStatus: 1 } },
      { key: { paymentStatus: 1 } },
    ]),
    database.collection(c.payments).createIndexes([
      { key: { transactionId: 1 }, unique: true },
      { key: { bookingId: 1 } },
      // only one successful payment per booking
      {
        key: { bookingId: 1 },
        unique: true,
        partialFilterExpression: { status: "Paid" },
        name: "one_paid_per_booking",
      },
    ]),
    database.collection(c.reviews).createIndex({ bookingId: 1 }, { unique: true }),
    database.collection(c.notifications).createIndex({ userId: 1, isRead: 1, createdAt: -1 }),
    database.collection(c.categories).createIndex({ name: 1 }, { unique: true }),
  ]);
}
