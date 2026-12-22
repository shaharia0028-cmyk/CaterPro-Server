import { ObjectId, type Document } from "mongodb";
import { COLLECTIONS, getDb } from "../../db/mongo.js";
import { escapeRegex, pageMeta } from "../../utils/pagination.js";
import type { PublicPackagesQuery } from "./packages.schema.js";

export const SORTS: Record<string, Document> = {
  newest: { createdAt: -1, _id: -1 },
  price_asc: { pricePerPerson: 1, _id: 1 },
  price_desc: { pricePerPerson: -1, _id: 1 },
  name_asc: { name: 1, _id: 1 },
};

/** Search over package name, description and menu item names. */
export function searchFilter(search?: string): Document | null {
  if (!search) return null;
  const rx = new RegExp(escapeRegex(search), "i");
  return { $or: [{ name: rx }, { description: rx }, { "menuItems.name": rx }] };
}

/** Packages visible to the public: published, not deleted, manager still active. */
export function buildPublicFilter(q: PublicPackagesQuery, inactiveManagerIds: ObjectId[] = []): Document {
  const filter: Document = { isPublished: true, isDeleted: false };
  if (inactiveManagerIds.length) filter.managerId = { $nin: inactiveManagerIds };
  if (q.category) filter.categoryId = new ObjectId(q.category);
  if (q.minPrice !== undefined || q.maxPrice !== undefined) {
    filter.pricePerPerson = {
      ...(q.minPrice !== undefined && { $gte: q.minPrice }),
      ...(q.maxPrice !== undefined && { $lte: q.maxPrice }),
    };
  }
  if (q.guests !== undefined) filter.minGuests = { $lte: q.guests };
  const search = searchFilter(q.search);
  if (search) Object.assign(filter, search);
  return filter;
}

export async function getInactiveManagerIds(): Promise<ObjectId[]> {
  const rows = await getDb()
    .collection(COLLECTIONS.users)
    .find({ role: "manager", isActive: false }, { projection: { _id: 1 } })
    .toArray();
  return rows.map((r) => r._id as unknown as ObjectId);
}

const lookups: Document[] = [
  {
    $lookup: {
      from: COLLECTIONS.categories,
      localField: "categoryId",
      foreignField: "_id",
      as: "category",
      pipeline: [{ $project: { name: 1 } }],
    },
  },
  { $unwind: { path: "$category", preserveNullAndEmptyArrays: true } },
  {
    $lookup: {
      from: COLLECTIONS.users,
      localField: "managerId",
      foreignField: "_id",
      as: "manager",
      pipeline: [{ $project: { name: 1, image: 1, businessName: 1 } }],
    },
  },
  { $unwind: { path: "$manager", preserveNullAndEmptyArrays: true } },
];

const listProjection: Document = {
  name: 1,
  description: 1,
  pricePerPerson: 1,
  minGuests: 1,
  isPublished: 1,
  createdAt: 1,
  category: 1,
  manager: 1,
  image: { $arrayElemAt: ["$images", 0] },
  menuPreview: { $slice: ["$menuItems.name", 4] },
  menuItemsCount: { $size: "$menuItems" },
};

/** One round trip: filtered, sorted, paginated list plus total count. */
export async function paginatePackages(filter: Document, sort: Document, page: number, limit: number) {
  const [result] = await getDb()
    .collection(COLLECTIONS.packages)
    .aggregate(
      [
        { $match: filter },
        { $sort: sort },
        {
          $facet: {
            data: [{ $skip: (page - 1) * limit }, { $limit: limit }, ...lookups, { $project: listProjection }],
            total: [{ $count: "n" }],
          },
        },
      ],
      { collation: { locale: "en" } },
    )
    .toArray();
  const total = result?.total?.[0]?.n ?? 0;
  return { data: result?.data ?? [], pagination: pageMeta(total, page, limit) };
}

export async function findPublicPackage(id: ObjectId) {
  const inactive = await getInactiveManagerIds();
  const match: Document = { _id: id, isPublished: true, isDeleted: false };
  if (inactive.length) match.managerId = { $nin: inactive };
  const [doc] = await getDb()
    .collection(COLLECTIONS.packages)
    .aggregate([{ $match: match }, ...lookups, { $project: { isDeleted: 0 } }])
    .toArray();
  return doc ?? null;
}
