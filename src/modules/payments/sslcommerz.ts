import { env } from "../../config/env.js";
import { AppError } from "../../utils/errors.js";

export const isConfigured = () => Boolean(env.SSLCOMMERZ_STORE_ID && env.SSLCOMMERZ_STORE_PASSWORD);

const baseUrl = () =>
  (env.SSLCOMMERZ_BASE_URL ??
    (env.SSLCOMMERZ_IS_LIVE === "true" ? "https://securepay.sslcommerz.com" : "https://sandbox.sslcommerz.com")).replace(/\/$/, "");

const timeout = () => AbortSignal.timeout(15_000);

export interface InitParams {
  transactionId: string;
  amount: number;
  customer: { name: string; email: string; phone: string; address: string };
  productName: string;
  urls: { success: string; fail: string; cancel: string; ipn: string };
  bookingId: string;
}

/** Starts a hosted payment session. Returns the page the customer must be sent to. */
export async function initSession(p: InitParams): Promise<{ gatewayUrl: string; sessionKey?: string }> {
  const body = new URLSearchParams({
    store_id: env.SSLCOMMERZ_STORE_ID!,
    store_passwd: env.SSLCOMMERZ_STORE_PASSWORD!,
    total_amount: p.amount.toFixed(2),
    currency: "BDT",
    tran_id: p.transactionId,
    success_url: p.urls.success,
    fail_url: p.urls.fail,
    cancel_url: p.urls.cancel,
    ipn_url: p.urls.ipn,
    shipping_method: "NO",
    product_name: p.productName.slice(0, 100),
    product_category: "Catering Service",
    product_profile: "non-physical-goods",
    cus_name: p.customer.name,
    cus_email: p.customer.email,
    cus_add1: p.customer.address.slice(0, 100),
    cus_city: "Bangladesh",
    cus_country: "Bangladesh",
    cus_phone: p.customer.phone,
    value_a: p.bookingId,
  });

  let data: Record<string, any>;
  try {
    const res = await fetch(`${baseUrl()}/gwprocess/v4/api.php`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
      signal: timeout(),
    });
    data = await res.json();
  } catch {
    throw new AppError(502, "Could not reach the payment gateway. Please try again.");
  }
  if (data.status !== "SUCCESS" || !data.GatewayPageURL) {
    console.error("SSLCommerz init failed:", data.failedreason ?? data);
    throw new AppError(502, "The payment gateway rejected the request. Please try again later.");
  }
  return { gatewayUrl: String(data.GatewayPageURL), sessionKey: data.sessionkey };
}

export interface GatewayTxn {
  status: string; // VALID, VALIDATED, INVALID_TRANSACTION, ...
  tran_id?: string;
  val_id?: string;
  amount?: string;
  currency_type?: string;
  currency?: string;
  bank_tran_id?: string;
  card_type?: string;
  risk_level?: string;
  [key: string]: unknown;
}

async function getJson(url: string): Promise<Record<string, any> | null> {
  try {
    const res = await fetch(url, { signal: timeout() });
    return (await res.json()) as Record<string, any>;
  } catch {
    return null;
  }
}

/** Server-side validation using the val_id sent with the success callback or IPN. */
export async function validateByValId(valId: string): Promise<GatewayTxn | null> {
  const qs = new URLSearchParams({
    val_id: valId,
    store_id: env.SSLCOMMERZ_STORE_ID!,
    store_passwd: env.SSLCOMMERZ_STORE_PASSWORD!,
    format: "json",
  });
  const data = await getJson(`${baseUrl()}/validator/api/validationserverAPI.php?${qs}`);
  return data && typeof data.status === "string" ? (data as GatewayTxn) : null;
}

/** Looks a transaction up by our own tran_id (used when no val_id is available). */
export async function validateByTranId(tranId: string): Promise<GatewayTxn | null> {
  const qs = new URLSearchParams({
    tran_id: tranId,
    store_id: env.SSLCOMMERZ_STORE_ID!,
    store_passwd: env.SSLCOMMERZ_STORE_PASSWORD!,
    format: "json",
  });
  const data = await getJson(`${baseUrl()}/validator/api/merchantTransIDvalidationAPI.php?${qs}`);
  const rows = Array.isArray(data?.element) ? (data!.element as GatewayTxn[]) : [];
  // Prefer a successful row if the gateway returns several attempts for the same tran_id.
  return rows.find((r) => r.status === "VALID" || r.status === "VALIDATED") ?? rows[0] ?? null;
}
