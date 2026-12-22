import { rateLimit } from "express-rate-limit";

const common = { standardHeaders: true, legacyHeaders: false } as const;

export const generalLimiter = rateLimit({ ...common, windowMs: 15 * 60 * 1000, limit: 600 });
export const aiLimiter = rateLimit({
  ...common,
  windowMs: 60 * 1000,
  limit: 12,
  message: { success: false, message: "Too many assistant requests. Please wait a moment." },
});
export const contactLimiter = rateLimit({
  ...common,
  windowMs: 60 * 60 * 1000,
  limit: 10,
  message: { success: false, message: "Too many messages. Please try again later." },
});
