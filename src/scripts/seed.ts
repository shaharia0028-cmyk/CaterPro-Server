/**
 * Seeds categories, and sample packages for one manager.
 * Run: npm run seed
 * Packages need an existing manager account: create one as admin first, then set SEED_MANAGER_EMAIL.
 * Safe to run again: it upserts by name and skips packages that already exist.
 * Images are placeholders. Replace them with Cloudinary uploads from the manager dashboard.
 */
import { env } from "../config/env.js";
import { closeDb, COLLECTIONS, connectDb } from "../db/mongo.js";
import type { MenuItem } from "../types/index.js";

const img = (text: string, bg = "7A1F2B") =>
  `https://placehold.co/800x600/${bg}/FBF6EC?text=${encodeURIComponent(text)}`;

const CATEGORIES = [
  { name: "Wedding", description: "Grand menus for weddings, receptions and engagements." },
  { name: "Corporate", description: "Lunch boxes, seminars and office events." },
  { name: "Birthday & Party", description: "Menus for birthdays, anniversaries and family gatherings." },
  { name: "Religious & Community", description: "Iftar, milad, aqiqah and community feasts." },
  { name: "Buffet & BBQ", description: "Live stations, buffets and barbecue nights." },
];

const m = (name: string, foodCategory: MenuItem["foodCategory"], description = ""): MenuItem => ({
  name,
  foodCategory,
  description,
});

const PACKAGES = [
  {
    name: "Royal Wedding Feast",
    category: "Wedding",
    pricePerPerson: 950,
    minGuests: 100,
    description: "A full wedding spread with traditional Bangladeshi favourites, served buffet style with a dedicated service team.",
    items: [
      m("Chicken Roast", "Appetizer", "Slow cooked with whole spices"),
      m("Kacchi Biryani", "Main Course", "Aromatic basmati with tender mutton"),
      m("Beef Rezala", "Main Course", "Creamy white curry"),
      m("Mixed Vegetable", "Side"),
      m("Borhani", "Beverage", "Spiced yoghurt drink"),
      m("Firni", "Dessert", "Rice pudding with cardamom"),
    ],
  },
  {
    name: "Engagement Elegance",
    category: "Wedding",
    pricePerPerson: 700,
    minGuests: 50,
    description: "A lighter menu for engagements and holud ceremonies.",
    items: [
      m("Chicken Tikka", "Appetizer"),
      m("Polao with Roast", "Main Course"),
      m("Dal Tadka", "Side"),
      m("Rosogolla", "Dessert"),
      m("Lemon Mint Cooler", "Beverage"),
    ],
  },
  {
    name: "Executive Lunch Box",
    category: "Corporate",
    pricePerPerson: 350,
    minGuests: 20,
    description: "Neatly packed individual lunch boxes for meetings, trainings and seminars.",
    items: [
      m("Chicken Curry", "Main Course"),
      m("Steamed Rice", "Main Course"),
      m("Fresh Salad", "Side"),
      m("Fruit Cup", "Dessert"),
      m("Bottled Water", "Beverage"),
    ],
  },
  {
    name: "Conference Day Package",
    category: "Corporate",
    pricePerPerson: 550,
    minGuests: 40,
    description: "Tea breaks and a buffet lunch for full-day conferences.",
    items: [
      m("Assorted Sandwiches", "Appetizer"),
      m("Chicken Fried Rice", "Main Course"),
      m("Beef Bhuna", "Main Course"),
      m("Mixed Pickles", "Side"),
      m("Tea and Coffee", "Beverage"),
      m("Brownie Bites", "Dessert"),
    ],
  },
  {
    name: "Birthday Party Delight",
    category: "Birthday & Party",
    pricePerPerson: 450,
    minGuests: 15,
    description: "Crowd pleasers for birthdays and family parties, with a kids-friendly option.",
    items: [
      m("Chicken Nuggets", "Appetizer"),
      m("Fried Chicken", "Main Course"),
      m("Pasta Alfredo", "Main Course"),
      m("Garlic Bread", "Side"),
      m("Soft Drinks", "Beverage"),
      m("Chocolate Pudding", "Dessert"),
    ],
  },
  {
    name: "Iftar Majlis",
    category: "Religious & Community",
    pricePerPerson: 400,
    minGuests: 30,
    description: "A complete iftar spread with traditional items.",
    items: [
      m("Piyaju and Beguni", "Appetizer"),
      m("Haleem", "Main Course"),
      m("Jilapi", "Dessert"),
      m("Dates and Fruit Chaat", "Side"),
      m("Rooh Afza Sharbat", "Beverage"),
    ],
  },
  {
    name: "Aqiqah Feast",
    category: "Religious & Community",
    pricePerPerson: 600,
    minGuests: 40,
    description: "Mutton based menu suitable for aqiqah and milad gatherings.",
    items: [
      m("Mutton Roast", "Main Course"),
      m("Plain Polao", "Main Course"),
      m("Mixed Vegetable", "Side"),
      m("Payesh", "Dessert"),
      m("Mineral Water", "Beverage"),
    ],
  },
  {
    name: "Garden BBQ Night",
    category: "Buffet & BBQ",
    pricePerPerson: 850,
    minGuests: 30,
    description: "Live grill station with skewers, sides and desserts for evening events.",
    items: [
      m("Seekh Kebab", "Appetizer"),
      m("Grilled Chicken", "Main Course"),
      m("Beef Steak Skewers", "Main Course"),
      m("Naan and Salad", "Side"),
      m("Caramel Custard", "Dessert"),
      m("Iced Tea", "Beverage"),
    ],
  },
];

const COLORS = ["7A1F2B", "2F4B3A", "9A6B14", "4A3B33"];

async function main() {
  const db = await connectDb();
  const now = new Date();

  const catIds = new Map<string, any>();
  for (const c of CATEGORIES) {
    const res = await db.collection(COLLECTIONS.categories).findOneAndUpdate(
      { name: c.name },
      {
        $setOnInsert: { createdAt: now },
        $set: { description: c.description, isActive: true, image: img(c.name, "2F4B3A"), updatedAt: now },
      },
      { upsert: true, returnDocument: "after" },
    );
    catIds.set(c.name, res!._id);
  }
  console.log(`Categories ready: ${CATEGORIES.length}`);

  const email = env.SEED_MANAGER_EMAIL;
  if (!email) {
    console.log("SEED_MANAGER_EMAIL not set, skipping packages.");
    return;
  }
  const manager = await db.collection(COLLECTIONS.users).findOne({ email });
  if (!manager) {
    console.log(`No user found with email ${email}. Create the manager as admin first, then run again.`);
    return;
  }
  if (manager.role !== "manager") {
    console.log(`${email} has role "${manager.role}", not "manager". Skipping packages.`);
    return;
  }

  let created = 0;
  for (const [i, p] of PACKAGES.entries()) {
    const exists = await db.collection(COLLECTIONS.packages).findOne({ managerId: manager._id, name: p.name });
    if (exists) continue;
    const color = COLORS[i % COLORS.length];
    await db.collection(COLLECTIONS.packages).insertOne({
      managerId: manager._id,
      categoryId: catIds.get(p.category),
      name: p.name,
      description: p.description,
      pricePerPerson: p.pricePerPerson,
      minGuests: p.minGuests,
      images: [img(p.name, color)],
      menuItems: p.items,
      isPublished: true,
      isDeleted: false,
      createdAt: now,
      updatedAt: now,
    });
    created++;
  }
  console.log(`Packages created: ${created} (existing ones skipped)`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
