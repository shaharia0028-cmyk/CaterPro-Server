const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export interface MonthSlot {
  year: number;
  month: number; // 1-12
  label: string;
}

/** Year and month of a date as seen in Bangladesh (UTC+6). */
export function dhakaYearMonth(d: Date) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka", year: "numeric", month: "2-digit" }).formatToParts(d);
  return {
    year: Number(parts.find((p) => p.type === "year")!.value),
    month: Number(parts.find((p) => p.type === "month")!.value),
  };
}

/** The last n calendar months (oldest first), ending with the current month. */
export function lastMonths(n: number, now = new Date()): MonthSlot[] {
  let { year, month } = dhakaYearMonth(now);
  const out: MonthSlot[] = [];
  for (let i = 0; i < n; i++) {
    out.unshift({ year, month, label: `${MONTHS[month - 1]} ${String(year).slice(2)}` });
    month -= 1;
    if (month === 0) {
      month = 12;
      year -= 1;
    }
  }
  return out;
}

/** UTC instant at which the first slot's month starts in Dhaka. */
export function monthsStart(slots: MonthSlot[]) {
  const first = slots[0];
  return new Date(Date.UTC(first.year, first.month - 1, 1) - 6 * 60 * 60 * 1000);
}

export interface MonthRow {
  _id: { year: number; month: number };
  amount: number;
  count: number;
}

/** Aggregation only returns months that had payments. This adds the empty months so charts are continuous. */
export function fillMonths(rows: MonthRow[], slots: MonthSlot[]) {
  return slots.map((s) => {
    const r = rows.find((x) => x._id.year === s.year && x._id.month === s.month);
    return { label: s.label, year: s.year, month: s.month, amount: r?.amount ?? 0, count: r?.count ?? 0 };
  });
}
