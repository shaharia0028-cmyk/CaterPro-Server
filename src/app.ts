/// <reference path="./types/express.d.ts" />
import cors from "cors";
import express from "express";
import helmet from "helmet";
import morgan from "morgan";
import { env } from "./config/env.js";
import { errorHandler, notFoundHandler } from "./middleware/errorHandler.js";
import { generalLimiter } from "./middleware/rateLimit.js";
import routes from "./routes/index.js";
import { connectDb } from "./db/mongo.js";

const app = express();

app.set("trust proxy", 1); // Railway / Vercel sit behind a proxy
app.use(helmet());
app.use(
  cors({
    origin(origin, cb) {
      // allow non-browser tools (no origin) and configured client origins
      if (!origin || env.clientOrigins.includes(origin)) return cb(null, true);
      cb(null, false); // browser will block the response
    },
    credentials: true,
    methods: ["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  }),
);
app.use(morgan(env.isProd ? "combined" : "dev"));
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true })); // SSLCommerz IPN and callbacks post form data
app.use(generalLimiter);

app.get("/", (_req, res) => {
  res.json({ success: true, message: "CaterPro API is running" });
});
let dbReady: Promise<unknown> | null = null;
app.use("/api/v1", async (_req, _res, next) => {
  try {
    dbReady ??= connectDb();
    await dbReady;
    next();
  } catch (err) {
    dbReady = null; // retry on the next request
    next(err);
  }
});
app.use("/api/v1", routes);

app.use(notFoundHandler);
app.use(errorHandler);

export default app;

