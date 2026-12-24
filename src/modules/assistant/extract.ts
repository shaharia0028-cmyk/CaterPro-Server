export interface Requirements {
  guests?: number;
  budget?: number; // as stated by the user
  budgetIsPerPerson: boolean;
  maxPricePerPerson?: number; // derived
  categoryHint?: string;
  keywords: string[];
}

const num = (s: string, suffix?: string) => {
  const n = Number(s.replace(/,/g, ""));
  if (!Number.isFinite(n)) return undefined;
  return suffix?.toLowerCase() === "k" ? n * 1000 : n;
};

const CATEGORY_HINTS: [RegExp, string][] = [
  [/wedding|engagement|holud|reception|biye/i, "wedding"],
  [/corporate|office|conference|seminar|meeting|company|training/i, "corporate"],
  [/birthday|anniversary|party|family gathering/i, "birthday"],
  [/iftar|aqiqah|aqeeqah|milad|religious|community|ramadan/i, "religious"],
  [/bbq|barbecue|buffet|grill/i, "buffet"],
];

const DISH_WORDS = [
  "biryani", "kacchi", "polao", "pulao", "roast", "kebab", "bbq", "haleem", "rezala", "curry", "chicken", "beef", "mutton",
  "fish", "pasta", "sandwich", "lunch", "dinner", "dessert", "payesh", "firni", "borhani", "tea", "coffee", "salad", "steak",
];

export function extractRequirements(message: string): Requirements {
  const text = message.replace(/৳/g, " tk ");
  const req: Requirements = { budgetIsPerPerson: false, keywords: [] };

  const g = text.match(/(\d{1,5})\s*(?:guests?|people|persons?|pax|members?|heads?|জন)/i);
  if (g) req.guests = Number(g[1]);

  // "40000 tk", "tk 40,000", "40k", "budget 40000", "under 500"
  const withCurrency = text.match(/(\d[\d,]*(?:\.\d+)?)\s*(k)?\s*(?:tk|taka|bdt)\b/i) ?? text.match(/\b(?:tk|taka|bdt)\s*(\d[\d,]*(?:\.\d+)?)\s*(k)?/i);
  const withWord = text.match(/\b(?:budget|under|within|below|up to|upto|max(?:imum)?|around|about)\b\D{0,12}?(\d[\d,]*(?:\.\d+)?)\s*(k)?/i);
  const m = withCurrency ?? withWord;
  if (m) {
    const b = num(m[1], m[2]);
    // A bare number that is really the guest count must not become the budget
    if (b !== undefined && b > 0 && !(req.guests !== undefined && b === req.guests && !withCurrency)) req.budget = b;
  }

  req.budgetIsPerPerson = /per\s*(?:person|head|guest|plate)|each\s*(?:person|guest)|\/\s*person/i.test(text);
  if (req.budget !== undefined) {
    if (req.budgetIsPerPerson) req.maxPricePerPerson = req.budget;
    else if (req.guests) req.maxPricePerPerson = Math.floor((req.budget / req.guests) * 100) / 100;
  }

  req.categoryHint = CATEGORY_HINTS.find(([rx]) => rx.test(text))?.[1];
  const lower = text.toLowerCase();
  req.keywords = DISH_WORDS.filter((w) => new RegExp(`\\b${w}\\b`).test(lower));
  return req;
}

/** Fills what the current message leaves out from earlier user messages (newest wins). */
export function extractWithHistory(message: string, earlier: string[]): Requirements {
  const current = extractRequirements(message);
  if (!hasSearchIntent(current)) return current; // small talk or FAQ: do not repeat an old search

  const merged: Requirements = { budgetIsPerPerson: false, keywords: [] };
  for (const r of [...earlier.map(extractRequirements), current]) {
    if (r.guests !== undefined) merged.guests = r.guests;
    if (r.budget !== undefined) {
      merged.budget = r.budget;
      merged.budgetIsPerPerson = r.budgetIsPerPerson;
    }
    if (r.categoryHint) merged.categoryHint = r.categoryHint;
    if (r.keywords.length) merged.keywords = r.keywords;
  }
  if (merged.budget !== undefined) {
    if (merged.budgetIsPerPerson) merged.maxPricePerPerson = merged.budget;
    else if (merged.guests) merged.maxPricePerPerson = Math.floor((merged.budget / merged.guests) * 100) / 100;
  }
  return merged;
}

const plain = (s: string) => ` ${s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").replace(/\bpackage\b/g, " ").replace(/\s+/g, " ").trim()} `;

/** True when the message mentions this package by name ("the Royal Feast package"). */
export const mentionsPackage = (message: string, name: string) => plain(name).trim().length >= 4 && plain(message).includes(plain(name));

export const hasSearchIntent = (r: Requirements) =>
  r.guests !== undefined || r.budget !== undefined || r.categoryHint !== undefined || r.keywords.length > 0;

export const needsGuestCount = (r: Requirements) => r.budget !== undefined && !r.budgetIsPerPerson && r.guests === undefined;

export const isHowItWorks = (message: string) =>
  /\b(how|what|when|can i|do i|is it)\b.*\b(pay|payment|book|booking|cancel|refund|work|process|deposit|advance|status|confirm)/i.test(message) ||
  /\b(payment|cancel|refund|deposit|advance)\b/i.test(message);

export const HOW_IT_WORKS = [
  "How CaterPro works:",
  "1) Pick a package and send a booking request with your event date, location and guest count. No payment is taken at this stage.",
  "2) The caterer accepts or declines. If accepted, the booking is Confirmed, then moves through Preparation, In Progress and Completed.",
  "3) Payment opens only after the service is Completed. You pay the full amount once, online, with SSLCommerz.",
  "4) After payment you can leave a review.",
  "You can cancel a request yourself only while it is still Pending. There are no advance or partial payments.",
].join("\n");
