import { z } from "zod";

/** Treats "" and null from query strings as "not provided". */
export const emptyToUndefined = (v: unknown) => (v === "" || v === null ? undefined : v);

export const optionalNumber = (schema: z.ZodNumber = z.number().min(0)) =>
  z.preprocess(emptyToUndefined, z.coerce.number().pipe(schema).optional());

export const optionalString = (max = 80) =>
  z.preprocess(emptyToUndefined, z.string().trim().max(max).optional());

export function paginationFields(defaultLimit = 10, maxLimit = 50) {
  return {
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(maxLimit).default(defaultLimit),
  };
}

export function pageMeta(total: number, page: number, limit: number) {
  return { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) };
}

export const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
