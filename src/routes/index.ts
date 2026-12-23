import { Router } from "express";
import { requireRole, verifyJWT } from "../middleware/auth.js";
import { adminBookingsRouter, bookingsRouter } from "../modules/bookings/bookings.routes.js";
import {
  adminTransactionsRouter,
  paymentCallbacksRouter,
  paymentsRouter,
} from "../modules/payments/payments.routes.js";
import profileRouter from "../modules/profile/profile.routes.js";
import reviewsRouter from "../modules/reviews/reviews.routes.js";
import assistantRouter from "../modules/assistant/assistant.routes.js";
import dashboardRouter from "../modules/dashboard/dashboard.routes.js";
import notificationsRouter from "../modules/notifications/notifications.routes.js";
import adminUsersRouter from "../modules/admin/users.routes.js";
import { adminCategoriesRouter, publicCategoriesRouter } from "../modules/categories/categories.routes.js";
import {
  adminPackagesRouter,
  managerPackagesRouter,
  publicPackagesRouter,
} from "../modules/packages/packages.routes.js";

import wishlistRouter from "../modules/wishlist/wishlist.routes.js";

const router = Router();

router.get("/health", (_req, res) => {
  res.json({ success: true, service: "caterpro-api", time: new Date().toISOString() });
});

// Returns the verified identity. Useful for testing token verification in production.
router.get("/me", verifyJWT, (req, res) => {
  res.json({ success: true, user: req.user });
});

// Role check smoke tests (remove later)
router.get("/admin/ping", verifyJWT, requireRole("admin"), (_req, res) => {
  res.json({ success: true, message: "admin ok" });
});
router.get("/manager/ping", verifyJWT, requireRole("manager"), (_req, res) => {
  res.json({ success: true, message: "manager ok" });
});

router.use("/categories", publicCategoriesRouter);
router.use("/packages", publicPackagesRouter);
router.use("/manager/packages", managerPackagesRouter);
router.use("/admin", adminUsersRouter);
router.use("/admin/bookings", adminBookingsRouter);
router.use("/bookings", bookingsRouter);
router.use("/notifications", notificationsRouter);
router.use("/dashboard", dashboardRouter);
router.use("/assistant", assistantRouter);
router.use("/reviews", reviewsRouter);
router.use("/profile", profileRouter);
router.use("/wishlist", wishlistRouter);
router.use("/payments", paymentCallbacksRouter);
router.use("/payments", paymentsRouter);
router.use("/admin/transactions", adminTransactionsRouter);
router.use("/admin/categories", adminCategoriesRouter);
router.use("/admin/packages", adminPackagesRouter);

// Next modules to mount here:
// router.use("/bookings", bookingsRouter);
// router.use("/payments", paymentsRouter);

export default router;
