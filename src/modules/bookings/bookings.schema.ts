import { z } from "zod";
import { BOOKING_STATUSES, PAYMENT_STATUSES } from "../../types/index.js";
import { objectIdString } from "../../utils/objectId.js";
import { emptyToUndefined, paginationFields } from "../../utils/pagination.js";

/** Today in Bangladesh (UTC+6) as YYYY-MM-DD. */
export const todayInDhaka = (now = new Date()) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);

function addDays(iso: string, days: number) {
  const d = new Date(`${iso}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export const eventDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use the format YYYY-MM-DD")
  .refine((s) => {
    const d = new Date(`${s}T00:00:00.000Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
  }, "Invalid date")
  .refine((s) => s > todayInDhaka(), "Event date must be in the future")
  .refine((s) => s <= addDays(todayInDhaka(), 730), "Event date is too far ahead")
  .transform((s) => new Date(`${s}T00:00:00.000Z`));

export const createBookingSchema = z.object({
  packageId: objectIdString,
  eventType: z.string().trim().min(2).max(60),
  eventDate: eventDateSchema,
  location: z.string().trim().min(5).max(200),
  guestCount: z.number().int().min(1).max(10000),
  specialInstructions: z.string().trim().max(500).optional(),
});

export const statusUpdateSchema = z
  .object({
    status: z.enum(["Confirmed", "Rejected", "Preparation", "In Progress", "Completed"]),
    reason: z.string().trim().min(3).max(300).optional(),
  })
  .refine((v) => v.status !== "Rejected" || !!v.reason, { message: "A reason is required to reject a booking", path: ["reason"] });

export const listBookingsQuery = z.object({
  status: z.preprocess(emptyToUndefined, z.enum(BOOKING_STATUSES).optional()),
  paymentStatus: z.preprocess(emptyToUndefined, z.enum(PAYMENT_STATUSES).optional()),
  awaitingPayment: z.preprocess(emptyToUndefined, z.enum(["true"]).optional()),
  flagged: z.preprocess(emptyToUndefined, z.enum(["true"]).optional()),
  // Admin-only filters
  customer: z.preprocess(emptyToUndefined, z.string().trim().max(80).optional()),
  managerId: z.preprocess(emptyToUndefined, z.string().regex(/^[a-f0-9]{24}$/i).optional()),
  date: z.preprocess(emptyToUndefined, z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional()),
  ...paginationFields(10, 50),
});
export type ListBookingsQuery = z.infer<typeof listBookingsQuery>;

export const flagSchema = z.object({
  flagged: z.boolean(),
  reason: z.string().trim().max(300).optional(),
  note: z.string().trim().max(500).optional(),
});

export const reportSchema = z.object({ reason: z.string().trim().min(5, "Please describe the problem").max(300) });

export const adminCancelSchema = z.object({ note: z.string().trim().min(3).max(500) });
