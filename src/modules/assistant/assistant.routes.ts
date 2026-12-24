import { Router } from "express";
import { ObjectId, type Document } from "mongodb";
import { z } from "zod";
import { COLLECTIONS, getDb } from "../../db/mongo.js";
import { aiLimiter } from "../../middleware/rateLimit.js";
import { validate } from "../../middleware/validate.js";
import { asyncHandler } from "../../utils/asyncHandler.js";
import { SORTS, buildPublicFilter, getInactiveManagerIds, paginatePackages } from "../packages/packages.query.js";
import type { PublicPackagesQuery } from "../packages/packages.schema.js";
import { HOW_IT_WORKS, extractWithHistory, hasSearchIntent, isHowItWorks, mentionsPackage, needsGuestCount, type Requirements } from "./extract.js";
import { askGemini, isGeminiConfigured } from "./gemini.js";
import { SYSTEM_PROMPT, buildPrompt, fallbackReply, type PackageHit } from "./reply.js";

const router = Router();

const bodySchema = z.object({
  message: z.string().trim().min(2, "Please type a message").max(500, "Please keep it under 500 characters"),
  history: z
    .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().trim().max(1000) }))
    .max(6)
    .optional(),
});

/** Finds real, published packages. Starts strict and relaxes one filter at a time if nothing matches. */
async function findPackages(r: Requirements) {
  const db = getDb();
  const inactive = await getInactiveManagerIds();

  let categoryId: string | undefined;
  if (r.categoryHint) {
    const cats = await db.collection(COLLECTIONS.categories).find({ isActive: true }, { projection: { name: 1 } }).toArray();
    categoryId = cats.find((c) => String(c.name).toLowerCase().includes(r.categoryHint!))?._id?.toString();
  }

  const base = (over: Partial<PublicPackagesQuery>): PublicPackagesQuery => ({ sort: "price_desc", page: 1, limit: 4, ...over });
  const price = r.maxPricePerPerson;
  const attempts: { q: PublicPackagesQuery; relaxed: string[] }[] = [
    { q: base({ category: categoryId, search: r.keywords[0], maxPrice: price, guests: r.guests }), relaxed: [] },
    { q: base({ category: categoryId, maxPrice: price, guests: r.guests }), relaxed: r.keywords.length ? ["food preference"] : [] },
    { q: base({ maxPrice: price, guests: r.guests }), relaxed: ["occasion", ...(r.keywords.length ? ["food preference"] : [])] },
    { q: base({ guests: r.guests }), relaxed: ["budget", "occasion"] },
  ];

  const seen = new Set<string>();
  for (const a of attempts) {
    const key = JSON.stringify(a.q);
    if (seen.has(key)) continue;
    seen.add(key);
    const filter: Document = buildPublicFilter(a.q, inactive);
    const { data } = await paginatePackages(filter, SORTS[a.q.sort], 1, 4);
    if (data.length) return { hits: data, relaxed: a.relaxed.filter(Boolean) };
  }
  return { hits: [] as any[], relaxed: [] as string[] };
}

/** Published packages that the message names, with their full menu. */
async function findNamedPackages(message: string) {
  const filter = buildPublicFilter({ sort: "newest", page: 1, limit: 3 }, await getInactiveManagerIds());
  const col = getDb().collection(COLLECTIONS.packages);
  const names = await col.find(filter, { projection: { name: 1 } }).toArray();
  const ids = names.filter((p) => mentionsPackage(message, String(p.name))).slice(0, 3).map((p) => p._id);
  if (!ids.length) return [];
  const [{ data }, full] = await Promise.all([
    paginatePackages({ _id: { $in: ids } }, SORTS.newest, 1, 3),
    col.find({ _id: { $in: ids } }, { projection: { menuItems: 1 } }).toArray(),
  ]);
  return data.map((p: any) => ({
    ...p,
    menuPreview: full.find((f) => String(f._id) === String(p._id))?.menuItems?.map((m: any) => m.name) ?? p.menuPreview,
  }));
}

router.post(
  "/chat",
  aiLimiter,
  validate(bodySchema),
  asyncHandler(async (req, res) => {
    const { message, history = [] } = req.body as z.infer<typeof bodySchema>;
    const r = extractWithHistory(message, history.filter((h) => h.role === "user").map((h) => h.content));
    const named = await findNamedPackages(message);

    // A total budget without a guest count cannot be turned into a per-person price.
    if (!named.length && needsGuestCount(r)) {
      return res.json({
        success: true,
        reply: `Happy to help within a ${r.budget!.toLocaleString("en-US")} BDT budget. How many guests are you expecting? I will work out the price per person.`,
        packages: [],
      });
    }

    let hits: PackageHit[] = [];
    let relaxed: string[] = [];
    if (named.length || hasSearchIntent(r)) {
      const found = named.length ? { hits: named, relaxed: [] as string[] } : await findPackages(r);
      relaxed = found.relaxed;
      hits = found.hits.map((p: any) => ({
        _id: String(p._id),
        name: p.name,
        description: p.description,
        pricePerPerson: p.pricePerPerson,
        minGuests: p.minGuests,
        image: p.image,
        category: p.category?.name,
        caterer: p.manager?.businessName ?? p.manager?.name,
        menu: p.menuPreview,
      }));
    }

    const faq = isHowItWorks(message) && hits.length === 0;
    let reply: string;
    let source: "gemini" | "database" = "database";
    if (isGeminiConfigured()) {
      try {
        reply = await askGemini({ system: SYSTEM_PROMPT, history, prompt: buildPrompt(message, r, hits, relaxed, HOW_IT_WORKS) });
        source = "gemini";
      } catch (e) {
        console.error("Gemini failed, using database answer:", (e as Error).message);
        reply = faq ? HOW_IT_WORKS : hits.length || hasSearchIntent(r) ? fallbackReply(r, hits, relaxed, named.length > 0) : defaultReply();
      }
    } else {
      reply = faq ? HOW_IT_WORKS : hits.length || hasSearchIntent(r) ? fallbackReply(r, hits, relaxed, named.length > 0) : defaultReply();
    }

    res.json({
      success: true,
      reply,
      source,
      packages: hits.map((h) => ({
        _id: h._id,
        name: h.name,
        pricePerPerson: h.pricePerPerson,
        minGuests: h.minGuests,
        image: h.image,
        category: h.category,
        estimatedTotal: r.guests ? h.pricePerPerson * r.guests : undefined,
      })),
    });
  }),
);

const defaultReply = () =>
  "Hi! I am CaterPro Assistant. Tell me your event type, number of guests, budget and food preferences, and I will suggest matching packages. You can also ask how booking and payment work.";

export default router;
