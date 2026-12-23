import "dotenv/config";
import { z } from "zod";

const optional = z.string().optional().or(z.literal("").transform(() => undefined));

const schema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  PORT: z.coerce.number().default(5000),

  CLIENT_URL: z.string().min(1), // comma separated list allowed
  SERVER_URL: z.string().url(),

  MONGODB_URI: z.string().min(1),
  DB_NAME: z.string().default("caterpro"),

  BETTER_AUTH_URL: z.string().url(),
  JWKS_URL: z.string().url(),
  JWT_ISSUER: z.string().min(1),
  JWT_AUDIENCE: z.string().min(1),

  SSLCOMMERZ_STORE_ID: optional,
  SSLCOMMERZ_STORE_PASSWORD: optional,
  SSLCOMMERZ_IS_LIVE: z.enum(["true", "false"]).default("false"),
  SSLCOMMERZ_BASE_URL: optional, // only for testing against a fake gateway

  GEMINI_API_KEY: optional,
  GEMINI_MODEL: optional,
  GEMINI_BASE_URL: optional, // only for testing against a fake Gemini

  SMTP_USER: optional, // Gmail address that sends the emails
  SMTP_PASS: optional, // Gmail App Password

  SEED_MANAGER_EMAIL: optional,
  SEED_ADMIN_NAME: optional,
  SEED_ADMIN_EMAIL: optional,
  SEED_ADMIN_PASSWORD: optional,
});

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
  console.error("Invalid environment variables:");
  for (const issue of parsed.error.issues) {
    console.error(` - ${issue.path.join(".")}: ${issue.message}`);
  }
  process.exit(1);
}

export const env = {
  ...parsed.data,
  isProd: parsed.data.NODE_ENV === "production",
  clientOrigins: parsed.data.CLIENT_URL.split(",").map((s) => s.trim().replace(/\/$/, "")),
};
