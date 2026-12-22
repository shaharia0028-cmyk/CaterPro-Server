import { z } from "zod";
import { PAYMENT_STATUSES } from "../../types/index.js";
import { objectIdString } from "../../utils/objectId.js";
import { emptyToUndefined, paginationFields } from "../../utils/pagination.js";

export const initiateSchema = z.object({ bookingId: objectIdString });

export const verifySchema = z.object({
  transactionId: z.string().regex(/^[A-Za-z0-9_-]{8,60}$/, "Invalid transaction id"),
});

export const historyQuery = z.object({
  status: z.preprocess(emptyToUndefined, z.enum(PAYMENT_STATUSES).optional()),
  ...paginationFields(10, 50),
});
export type HistoryQuery = z.infer<typeof historyQuery>;

/** Fields the gateway posts back. Everything is treated as untrusted text. */
export const callbackSchema = z.object({
  tran_id: z.string().regex(/^[A-Za-z0-9_-]{8,60}$/).optional(),
  val_id: z.string().max(80).optional(),
});
