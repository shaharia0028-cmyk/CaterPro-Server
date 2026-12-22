import app from "./app.js";
import { env } from "./config/env.js";
import { closeDb, connectDb } from "./db/mongo.js";

async function main() {
  await connectDb();
  const server = app.listen(env.PORT, () => {
    console.log(`CaterPro API listening on port ${env.PORT}`);
  });

  const shutdown = async () => {
    server.close();
    await closeDb();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error("Failed to start server", err);
  process.exit(1);
});
