import { z } from "zod";
import { emptyToUndefined } from "../../utils/pagination.js";
import { httpUrl } from "../../utils/url.js";

const imageUrl = z.preprocess(emptyToUndefined, httpUrl.optional());

export const createCategorySchema = z.object({
  name: z.string().trim().min(2).max(50),
  description: z.string().trim().max(300).optional(),
  image: imageUrl,
});

export const updateCategorySchema = createCategorySchema
  .partial()
  .extend({ isActive: z.boolean().optional() })
  .refine((v) => Object.keys(v).length > 0, "Provide at least one field to update");
