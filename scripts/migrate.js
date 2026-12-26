#!/usr/bin/env node
// Apply pending SQL migrations from ./migrations.
// Usage: npm run migrate   (needs DATABASE_URL in the environment)

const config = require("../src/config");
const { createDatabase } = require("../src/db");
const { runMigrations } = require("../src/db/migrate");

async function main() {
  if (!config.database.url) {
    console.error("DATABASE_URL is not set. Set it and run `npm run migrate` again.");
    process.exitCode = 1;
    return;
  }
  const db = createDatabase(config.database);
  try {
    const result = await runMigrations(db, config.database.migrationsDir, null);
    if (result.applied.length === 0) {
      console.log(`No pending migrations (${result.total} already applied).`);
    } else {
      console.log(`Applied ${result.applied.length} migration(s): ${result.applied.join(", ")}`);
    }
  } finally {
    await db.close();
  }
}

main().catch((err) => {
  console.error(err.message || err);
  process.exitCode = 1;
});
