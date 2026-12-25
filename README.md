# CaterPro Server

Express + TypeScript + MongoDB API for the CaterPro catering management platform.

## Setup
1. `npm install`
2. Create `.env` (never commit it) with: `PORT`, `CLIENT_URL`, `SERVER_URL`, `MONGODB_URI`, `DB_NAME`, `BETTER_AUTH_URL`, `JWKS_URL`, `JWT_ISSUER`, `JWT_AUDIENCE`, `SSLCOMMERZ_STORE_ID`, `SSLCOMMERZ_STORE_PASSWORD`, `SSLCOMMERZ_IS_LIVE`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `SMTP_USER`, `SMTP_PASS`.
3. `npm run dev` (development) or `npm run build && npm start` (production)

## Structure
- `src/config` environment validation
- `src/db` MongoDB connection and indexes
- `src/middleware` JWT verification, role checks, validation, rate limits, errors
- `src/routes` API routes under `/api/v1`
- `src/types` shared types and status constants

## API (v1)

| Method | Route | Access |
|---|---|---|
| GET | `/categories` | Public |
| GET | `/packages?search&category&minPrice&maxPrice&guests&sort&page&limit` | Public |
| GET | `/packages/featured`, `/packages/:id` | Public |
| GET/POST | `/manager/packages` | Manager |
| GET/PATCH/DELETE | `/manager/packages/:id` | Manager (own packages only) |
| GET/POST | `/admin/categories` | Admin |
| PATCH/DELETE | `/admin/categories/:id` | Admin |
| GET | `/admin/packages` | Admin |
| PATCH | `/admin/packages/:id/visibility` | Admin |
| DELETE | `/admin/packages/:id` | Admin |

`sort` values: `newest`, `price_asc`, `price_desc`, `name_asc`. Packages with bookings are archived instead of deleted.

## Seed
`npm run seed` creates categories. Set `SEED_MANAGER_EMAIL` to also create sample packages for that manager.

Admin user routes: `GET /admin/managers`, `GET /admin/customers` (search, status, page), `PATCH /admin/users/:id/active`.
Managers are created by the client app (`POST /api/admin/managers`) because BetterAuth hashes the password there.

## Bookings and notifications

| Method | Route | Access |
|---|---|---|
| POST | `/bookings` | Customer (total = price x guests, calculated on the server, package snapshot saved) |
| GET | `/bookings`, `/bookings/:id` | Customer (own), Manager (assigned), Admin (all) |
| PATCH | `/bookings/:id/cancel` | Customer, Pending only |
| PATCH | `/bookings/:id/status` | Manager: Pending to Confirmed or Rejected (reason), then Preparation, In Progress, Completed |
| GET/PATCH | `/admin/bookings`, `/:id/flag`, `/:id/cancel` | Admin |
| GET/PATCH | `/notifications`, `/:id/read`, `/read-all` | Any signed-in user |

All status changes use conditional updates, so two simultaneous actions cannot both succeed. Payment status is never changed here.

## Payments (SSLCommerz)

Set `SSLCOMMERZ_STORE_ID` and `SSLCOMMERZ_STORE_PASSWORD` (sandbox first). Without them `POST /payments/initiate` returns 503.
Set `SERVER_URL` to the PUBLIC server URL, because the gateway calls back to `{SERVER_URL}/api/v1/payments/ssl/{success|fail|cancel|ipn}`.

| Method | Route | Access |
|---|---|---|
| POST | `/payments/initiate` | Customer. Booking must be Completed and unpaid. Amount is read from the booking |
| POST | `/payments/verify` | Owner, manager or admin. Re-checks a pending payment with the gateway |
| GET | `/payments/history` | Role scoped, with a verified-only total |
| GET | `/admin/transactions` | Admin |
| ALL | `/payments/ssl/*` | Gateway callbacks (public). Never trusted: every one is verified server-side |

A payment becomes Paid only in `settleFromGateway`: gateway validation, then tran_id, currency (BDT) and amount checked against our own record, then one conditional update. A unique index allows only one Paid payment per booking.

## Dashboards (MongoDB aggregations)
`GET /dashboard/customer|manager|admin` (role protected). Pipelines used: booking counts by status (`$group`), verified revenue (`$group` on Paid payments only), monthly revenue (`$group` by year and month in Asia/Dhaka, empty months filled), most popular packages (`$group` by package, sorted), bookings by manager (`$group` + `$lookup`), completed events awaiting payment. Manager dashboards are scoped to the logged-in manager's id.

## AI assistant
`POST /assistant/chat` `{ message, history? }`. The server extracts guests and budget (total budget / guests = max price per person), searches published packages in MongoDB (relaxing filters step by step if needed), then asks Gemini to explain ONLY those packages. Without a Gemini key, or if Gemini fails, it answers from the same database results. Rate limited to 12 requests per minute per IP.
Env: `GEMINI_API_KEY`, `GEMINI_MODEL`.

## Reviews and profiles
`POST /reviews` (customer; booking must be Completed and verified Paid; one review per booking), `GET /reviews/featured`, `GET /reviews/package/:id`. `GET/PATCH /profile`, `PATCH /profile/business` (name, phone, image and business details only; role and email can never be changed). All image links must be http(s).

## CaterPro Server
CaterPro is a catering service management platform: customers book packages and pay after the service is completed.

- Live site: https://cater-pro-client-eight.vercel.app
- Server API: https://cater-pro-server-cfzw.vercel.app

## Key features
- JWT verification with role-based middleware
- Booking workflow with server-calculated totals and verified payments
- MongoDB aggregation statistics, in-app and email notifications

## npm packages
Dependencies: cors, dotenv, express, express-rate-limit, helmet, jose, mongodb, morgan, nodemailer, zod

Dev dependencies: @types/cors, @types/express, @types/morgan, @types/node, @types/nodemailer, tsx, typescript
