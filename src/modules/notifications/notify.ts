import type { ObjectId } from "mongodb";
import nodemailer from "nodemailer";
import { env } from "../../config/env.js";
import { COLLECTIONS, getDb } from "../../db/mongo.js";

const EMAIL_SUBJECTS: Record<string, string> = {
  booking_request: "New booking request",
  booking_confirmed: "Your catering quotation is approved",
  payment_received: "Payment completed",
};

const mailer =
  env.SMTP_USER && env.SMTP_PASS
    ? nodemailer.createTransport({
        service: "gmail",
        auth: { user: env.SMTP_USER, pass: env.SMTP_PASS },
        connectionTimeout: 5000,
        greetingTimeout: 5000,
        socketTimeout: 8000,
      })
    : null;

/** Sends an email for the important events. Skipped when SMTP is not configured. Never throws. */
async function sendEmail(userId: ObjectId, type: string, message: string) {
  const subject = EMAIL_SUBJECTS[type];
  if (!mailer || !subject) return;
  try {
    const user = await getDb().collection(COLLECTIONS.users).findOne({ _id: userId as any }, { projection: { email: 1 } });
    if (!user?.email) return;
    await mailer.sendMail({
      from: `CaterPro <${env.SMTP_USER}>`,
      to: user.email,
      subject: `CaterPro: ${subject}`,
      text: `${message}\n\nSign in to CaterPro to see the details: ${env.clientOrigins[0]}`,
    });
  } catch (e) {
    console.error("email failed", e);
  }
}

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
  await sendEmail(userId, type, message);
}
