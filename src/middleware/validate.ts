import type { RequestHandler } from "express";
import type { ZodType } from "zod";

type Source = "body" | "query" | "params";

/** Validates and replaces req[source] with the parsed (typed, trimmed) value. */
export const validate =
  (schema: ZodType, source: Source = "body"): RequestHandler =>
  (req, _res, next) => {
    const result = schema.safeParse(req[source]);
    if (!result.success) return next(result.error);
    if (source === "query") {
      Object.defineProperty(req, "query", { value: result.data, configurable: true });
    } else {
      (req as any)[source] = result.data;
    }
    next();
  };
