// Minimal SQL migration runner: every *.sql file in the migrations folder is
// applied once, in file-name order, inside a transaction, and recorded in
// schema_migrations. A session-level advisory lock keeps two server instances
// from applying the same migration at the same time.

const fs = require("fs");
const path = require("path");

const MIGRATION_LOCK_ID = 8787001;

async function runMigrations(db, migrationsDir, logger) {
  if (!db.enabled) {
    throw new Error("runMigrations needs a configured database (DATABASE_URL)");
  }

  let files;
  try {
    files = fs
      .readdirSync(migrationsDir)
      .filter((name) => name.toLowerCase().endsWith(".sql"))
      .sort();
  } catch (err) {
    throw new Error(`cannot read migrations folder ${migrationsDir}: ${err.message}`);
  }

  const client = await db.pool.connect();
  let locked = false;
  try {
    await client.query("SELECT pg_advisory_lock($1)", [MIGRATION_LOCK_ID]);
    locked = true;

    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        name text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      )
    `);

    const { rows } = await client.query("SELECT name FROM schema_migrations");
    const applied = new Set(rows.map((row) => row.name));
    const done = [];

    for (const file of files) {
      if (applied.has(file)) continue;
      const sql = fs.readFileSync(path.join(migrationsDir, file), "utf8");
      await client.query("BEGIN");
      try {
        await client.query(sql);
        await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [file]);
        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK");
        err.message = `migration ${file} failed: ${err.message}`;
        throw err;
      }
      done.push(file);
      if (logger) logger.info({ migration: file }, "sql migration applied");
    }

    return { applied: done, total: files.length };
  } finally {
    if (locked) {
      try {
        await client.query("SELECT pg_advisory_unlock($1)", [MIGRATION_LOCK_ID]);
      } catch {
        // lock disappears with the connection anyway
      }
    }
    client.release();
  }
}

module.exports = { runMigrations };
