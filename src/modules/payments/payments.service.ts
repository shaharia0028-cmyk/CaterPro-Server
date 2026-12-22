import { randomBytes } from "node:crypto";
import { ObjectId } from "mongodb";
import { COLLECTIONS, getDb } from "../../db/mongo.js";
import type { BookingDoc, PaymentDoc } from "../../types/index.js";
import { notify } from "../notifications/notify.js";
import { evaluateGatewayResult } from "./evaluate.js";
import * as gateway from "./sslcommerz.js";

const payments = () => getDb().collection<PaymentDoc>(COLLECTIONS.payments);
const bookings = () => getDb().collection<BookingDoc>(COLLECTIONS.bookings);

export const newTransactionId = () => `CP${Date.now().toString(36).toUpperCase()}${randomBytes(4).toString("hex").toUpperCase()}`;

export type SettleOutcome = "paid" | "already_paid" | "not_found" | "not_valid" | "mismatch" | "risky" | "duplicate";

/** Makes sure the booking shows Paid whenever a verified payment exists (safe to repeat). */
async function reconcileBooking(payment: PaymentDoc) {
  await bookings().updateOne(
    { _id: payment.bookingId as any, paymentStatus: { $ne: "Paid" } },
    { $set: { paymentStatus: "Paid", updatedAt: new Date() } },
  );
}

/** Marks an attempt as failed, and the booking too when nothing else is pending or paid. */
export async function failAttempt(payment: PaymentDoc, note: string, bookingStatusAfter: "Failed" | "Unpaid" = "Failed") {
  await payments().updateOne({ _id: payment._id as any, status: "Pending" }, { $set: { status: "Failed", note } });
  const stillActive = await payments().countDocuments(
    { bookingId: payment.bookingId, status: { $in: ["Pending", "Paid"] } },
    { limit: 1 },
  );
  if (!stillActive) {
    await bookings().updateOne(
      { _id: payment.bookingId as any, paymentStatus: { $nin: ["Paid"] } },
      { $set: { paymentStatus: bookingStatusAfter, updatedAt: new Date() } },
    );
  }
}

/**
 * The ONLY place a payment becomes Paid.
 * 1) Ask the gateway (never trust the browser redirect or the request body).
 * 2) Check tran_id, currency and amount against OUR record.
 * 3) Flip Pending/Failed -> Paid with one conditional update, so repeats and duplicate IPNs do nothing.
 */
export async function settleFromGateway(transactionId: string, valId?: string): Promise<{ outcome: SettleOutcome; payment?: PaymentDoc }> {
  const payment = await payments().findOne({ transactionId });
  if (!payment) return { outcome: "not_found" };

  if (payment.status === "Paid") {
    await reconcileBooking(payment);
    return { outcome: "already_paid", payment };
  }

  const gw = valId ? await gateway.validateByValId(valId) : await gateway.validateByTranId(transactionId);
  const verdict = evaluateGatewayResult(payment, gw);

  if (!verdict.ok) {
    if (verdict.reason === "mismatch") {
      await payments().updateOne({ _id: payment._id as any, status: "Pending" }, { $set: { status: "Failed", note: verdict.detail, gatewayRef: pickRef(gw) } });
    }
    return { outcome: verdict.reason, payment };
  }

  let updated: PaymentDoc | null;
  try {
    updated = await payments().findOneAndUpdate(
      { _id: payment._id as any, status: { $in: ["Pending", "Failed"] } },
      { $set: { status: "Paid", paidAt: new Date(), gatewayRef: pickRef(gw) }, $unset: { note: "" } },
      { returnDocument: "after" },
    );
  } catch (e: any) {
    if (e?.code === 11000) {
      // Another attempt for this booking was already paid. Keep the money trail for the admin.
      await payments().updateOne(
        { _id: payment._id as any },
        { $set: { status: "Failed", note: "Duplicate payment: booking was already paid. Needs refund review.", gatewayRef: pickRef(gw) } },
      );
      return { outcome: "duplicate", payment };
    }
    throw e;
  }
  if (!updated) {
    const current = await payments().findOne({ _id: payment._id as any });
    if (current?.status === "Paid") await reconcileBooking(current);
    return { outcome: "already_paid", payment: current ?? payment };
  }

  await reconcileBooking(updated);
  const booking = await bookings().findOne({ _id: updated.bookingId as any });
  if (booking) {
    const text = `Payment of ${updated.amount} BDT received for ${booking.packageSnapshot.name}`;
    await Promise.all([
      notify(booking.customerId, "payment_received", text, booking._id),
      notify(booking.managerId, "payment_received", text, booking._id),
    ]);
  }
  return { outcome: "paid", payment: updated };
}

function pickRef(gw: gateway.GatewayTxn | null): Record<string, unknown> | undefined {
  if (!gw) return undefined;
  const { status, tran_id, val_id, amount, currency_type, bank_tran_id, card_type, risk_level } = gw;
  return { status, tran_id, val_id, amount, currency_type, bank_tran_id, card_type, risk_level };
}

export const objectId = (v: string) => new ObjectId(v);
