import type { GatewayTxn } from "./sslcommerz.js";

export type Evaluation =
  | { ok: true }
  | { ok: false; reason: "not_valid" | "mismatch" | "risky"; detail: string };

/**
 * Pure decision: does the gateway's answer prove that THIS payment attempt was paid in full?
 * The amount we compare against is always the one stored on our payment record.
 */
export function evaluateGatewayResult(
  payment: { transactionId: string; amount: number },
  gw: GatewayTxn | null,
): Evaluation {
  if (!gw) return { ok: false, reason: "not_valid", detail: "No answer from gateway" };
  if (gw.status !== "VALID" && gw.status !== "VALIDATED") {
    return { ok: false, reason: "not_valid", detail: `Gateway status: ${gw.status}` };
  }
  if (gw.tran_id !== payment.transactionId) {
    return { ok: false, reason: "mismatch", detail: "Transaction id mismatch" };
  }
  const currency = String(gw.currency_type ?? gw.currency ?? "BDT").toUpperCase();
  if (currency !== "BDT") return { ok: false, reason: "mismatch", detail: `Unexpected currency ${currency}` };

  const paid = Number(gw.amount);
  if (!Number.isFinite(paid) || Math.abs(paid - payment.amount) > 0.01) {
    return { ok: false, reason: "mismatch", detail: `Amount mismatch (expected ${payment.amount}, got ${gw.amount})` };
  }
  if (String(gw.risk_level ?? "0") === "1") {
    return { ok: false, reason: "risky", detail: "Held by gateway for risk review" };
  }
  return { ok: true };
}
