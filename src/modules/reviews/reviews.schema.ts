import { z } from "zod";
import { objectIdString } from "../../utils/objectId.js";
import { paginationFields } from "../../utils/pagination.js";

export const createReviewSchema = z.object({
  bookingId: objectIdString,
  rating: z.number().int().min(1, "Choose a rating").max(5),
  comment: z.string().trim().min(5, "Please write at least 5 characters").max(500),
});

export const packageReviewsQuery = z.object({ ...paginationFields(5, 20) });
export const featuredQuery = z.object({ limit: z.coerce.number().int().min(1).max(12).default(6) });

/** "Rahim Uddin" -> "Rahim U." so testimonials do not show full names. */
export function shortName(name?: string | null) {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "Customer";
  if (parts.length === 1) return parts[0];
  return `${parts[0]} ${parts[parts.length - 1][0].toUpperCase()}.`;
}
