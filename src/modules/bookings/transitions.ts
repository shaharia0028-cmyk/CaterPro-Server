import type { BookingStatus } from "../../types/index.js";

/** Statuses a manager may move a booking TO, keyed by the current status. */
export const MANAGER_TRANSITIONS: Record<BookingStatus, BookingStatus[]> = {
  Pending: ["Confirmed", "Rejected"],
  Confirmed: ["Preparation"],
  Preparation: ["In Progress"],
  "In Progress": ["Completed"],
  Completed: [],
  Rejected: [],
  Cancelled: [],
};

export const FINAL_STATUSES: BookingStatus[] = ["Completed", "Rejected", "Cancelled"];

export const canManagerMove = (from: BookingStatus, to: BookingStatus) => MANAGER_TRANSITIONS[from]?.includes(to) ?? false;
export const canCustomerCancel = (from: BookingStatus) => from === "Pending";
/** Admin may cancel any booking that is not finished. */
export const canAdminCancel = (from: BookingStatus) => !FINAL_STATUSES.includes(from);
/** Statuses that occupy a manager's calendar. */
export const ACTIVE_DATE_STATUSES: BookingStatus[] = ["Confirmed", "Preparation", "In Progress"];
