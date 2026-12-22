import { z } from "zod";

/** A web link that must start with http:// or https:// (rejects javascript:, data:, file: and the like). */
export const httpUrl = z
  .string()
  .max(500)
  .refine((u) => {
    try {
      const p = new URL(u).protocol;
      return p === "https:" || p === "http:";
    } catch {
      return false;
    }
  }, "Must be a valid http(s) link");
