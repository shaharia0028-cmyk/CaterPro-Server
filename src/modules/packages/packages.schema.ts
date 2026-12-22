import { z } from "zod";
import { FOOD_CATEGORIES } from "../../types/index.js";
import { objectIdString } from "../../utils/objectId.js";
import { httpUrl } from "../../utils/url.js";
import {
  emptyToUndefined,
  optionalNumber,
  optionalString,
  paginationFields,
} from "../../utils/pagination.js";

export const menuItemSchema = z.object({
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(300).optional(),
  foodCategory: z.enum(FOOD_CATEGORIES),
  image: z.preprocess(emptyToUndefined, httpUrl.optional()),
});

export const packageBodySchema = z.object({
  name: z.string().trim().min(3).max(100),
  description: z.string().trim().min(10).max(2000),
  categoryId: objectIdString,
  pricePerPerson: z.number().positive().max(100000),
  minGuests: z.number().int().min(1).max(10000).optional(),
  images: z.array(httpUrl).min(1, "Add at least one image").max(6),
  menuItems: z.array(menuItemSchema).min(1, "Add at least one menu item").max(40),
  additionalInfo: z.string().trim().max(1000).optional(),
  isPublished: z.boolean().optional(),
});

export const createPackageSchema = packageBodySchema;

export const updatePackageSchema = packageBodySchema
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Provide at least one field to update");

export const visibilitySchema = z.object({ isPublished: z.boolean() });

export const PUBLIC_SORTS = ["newest", "price_asc", "price_desc", "name_asc"] as const;

export const publicPackagesQuery = z
  .object({
    search: optionalString(60),
    category: z.preprocess(emptyToUndefined, objectIdString.optional()),
    minPrice: optionalNumber(),
    maxPrice: optionalNumber(),
    guests: optionalNumber(z.number().int().min(1)),
    sort: z.enum(PUBLIC_SORTS).default("newest"),
    ...paginationFields(9, 24),
  })
  .refine((q) => q.minPrice === undefined || q.maxPrice === undefined || q.minPrice <= q.maxPrice, {
    message: "minPrice cannot be greater than maxPrice",
    path: ["minPrice"],
  });

export const ownPackagesQuery = z.object({
  search: optionalString(60),
  status: z.preprocess(emptyToUndefined, z.enum(["published", "draft"]).optional()),
  ...paginationFields(10, 50),
});

export const adminPackagesQuery = z.object({
  search: optionalString(60),
  category: z.preprocess(emptyToUndefined, objectIdString.optional()),
  manager: z.preprocess(emptyToUndefined, objectIdString.optional()),
  status: z.preprocess(emptyToUndefined, z.enum(["published", "draft"]).optional()),
  ...paginationFields(10, 50),
});

export type PublicPackagesQuery = z.infer<typeof publicPackagesQuery>;
