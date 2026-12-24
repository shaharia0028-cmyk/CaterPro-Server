import type { ObjectId } from "mongodb";

export const ROLES = ["admin", "manager", "customer"] as const;
export type Role = (typeof ROLES)[number];

export const BOOKING_STATUSES = [
  "Pending",
  "Confirmed",
  "Preparation",
  "In Progress",
  "Completed",
  "Rejected",
  "Cancelled",
] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

export const PAYMENT_STATUSES = ["Unpaid", "Pending", "Paid", "Failed", "Refunded"] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  isActive: boolean;
}

export const FOOD_CATEGORIES = ["Appetizer", "Main Course", "Side", "Dessert", "Beverage", "Other"] as const;
export type FoodCategory = (typeof FOOD_CATEGORIES)[number];

export interface MenuItem {
  name: string;
  description: string;
  foodCategory: FoodCategory;
  image?: string;
}

export interface PackageDoc {
  _id?: ObjectId;
  managerId: ObjectId;
  categoryId: ObjectId;
  name: string;
  description: string;
  pricePerPerson: number;
  minGuests: number;
  images: string[];
  menuItems: MenuItem[];
  additionalInfo?: string;
  isPublished: boolean;
  isDeleted: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface BookingDoc {
  _id?: ObjectId;
  customerId: ObjectId;
  managerId: ObjectId;
  packageId: ObjectId;
  packageSnapshot: {
    name: string;
    pricePerPerson: number;
    category?: string;
    menuItems: MenuItem[];
  };
  eventType: string;
  eventDate: Date;
  location: string;
  guestCount: number;
  specialInstructions?: string;
  totalAmount: number;
  bookingStatus: BookingStatus;
  paymentStatus: PaymentStatus;
  rejectionReason?: string;
  flagged: boolean;
  flagReason?: string;
  adminNote?: string;
  statusHistory: { status: BookingStatus; by: ObjectId; at: Date; note?: string }[];
  createdAt: Date;
  updatedAt: Date;
}

export interface PaymentDoc {
  _id?: ObjectId;
  bookingId: ObjectId;
  customerId: ObjectId;
  managerId: ObjectId;
  amount: number;
  gateway: "sslcommerz";
  transactionId: string;
  status: PaymentStatus;
  gatewayRef?: Record<string, unknown>;
  sessionKey?: string;
  gatewayUrl?: string;
  note?: string;
  createdAt: Date;
  paidAt?: Date;
}
