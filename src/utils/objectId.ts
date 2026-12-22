import { ObjectId } from "mongodb";
import { AppError } from "./errors.js";

export function toObjectId(value: string, label = "id"): ObjectId {
  if (!ObjectId.isValid(value) || String(new ObjectId(value)) !== value) {
    throw new AppError(400, `Invalid ${label}`);
  }
  return new ObjectId(value);
}

import { z } from "zod";

/** Zod schema for a 24-char hex ObjectId string. */
export const objectIdString = z.string().regex(/^[a-f\d]{24}$/i, "Invalid id");
