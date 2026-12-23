/// <reference path="../types/express.d.ts" />
import type { RequestHandler } from "express";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { ObjectId } from "mongodb";
import { env } from "../config/env.js";
import { COLLECTIONS, getDb } from "../db/mongo.js";
import { ROLES, type AuthUser, type Role } from "../types/index.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { AppError } from "../utils/errors.js";

// Keys are fetched from the Next.js BetterAuth JWKS endpoint and cached by jose.
const jwks = createRemoteJWKSet(new URL(env.JWKS_URL));

async function findUser(sub: string) {
  const users = getDb().collection(COLLECTIONS.users);
  if (ObjectId.isValid(sub)) {
    const byObjectId = await users.findOne({ _id: new ObjectId(sub) as any });
    if (byObjectId) return byObjectId;
  }
  return users.findOne({ id: sub });
}

/**
 * 1) Verifies the BetterAuth JWT (signature, issuer, audience, expiry).
 * 2) Loads the user from MongoDB so role and isActive are always current.
 *    The role is NEVER taken from the token or the request body.
 */
export const verifyJWT: RequestHandler = asyncHandler(async (req, _res, next) => {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) throw new AppError(401, "Authentication required");

  const token = header.slice(7).trim();
  let sub: string | undefined;
  try {
    const { payload } = await jwtVerify(token, jwks, {
      issuer: env.JWT_ISSUER,
      audience: env.JWT_AUDIENCE,
    });
    sub = (payload.sub ?? (payload as Record<string, unknown>).id) as string | undefined;
  } catch {
    throw new AppError(401, "Invalid or expired token");
  }
  if (!sub) throw new AppError(401, "Invalid token payload");

  const user = await findUser(sub);
  if (!user) throw new AppError(401, "User not found");
  if (user.isActive === false) throw new AppError(403, "Your account is deactivated");

  const role: Role = ROLES.includes(user.role) ? user.role : "customer";
  const authUser: AuthUser = {
    id: String(user._id ?? user.id),
    email: String(user.email ?? ""),
    name: String(user.name ?? ""),
    role,
    isActive: user.isActive !== false,
  };
  req.user = authUser;
  next();
});

/** Use after verifyJWT. Example: requireRole("admin") or requireRole("manager", "admin"). */
export const requireRole =
  (...allowed: Role[]): RequestHandler =>
  (req, _res, next) => {
    if (!req.user) return next(new AppError(401, "Authentication required"));
    if (!allowed.includes(req.user.role)) {
      return next(new AppError(403, "You do not have permission to perform this action"));
    }
    next();
  };

/** Resource-level check: the caller owns the resource, or is an admin. */
export function assertOwnerOrAdmin(user: AuthUser, ownerId: ObjectId | string) {
  if (user.role === "admin") return;
  if (String(ownerId) !== user.id) {
    throw new AppError(403, "You cannot access this resource");
  }
}

declare global {
  namespace Express {
    interface Request {
      user?: import("../types/index.js").AuthUser;
    }
  }
}
