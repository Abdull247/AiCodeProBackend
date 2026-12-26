// Postgres access for the connectors feature.
// When DATABASE_URL is missing the marketplace and toolchain still work; every
// connector data call then fails with a clear 503 instead of crashing startup.

const { Pool } = require("pg");
const { ApiError } = require("../plugins/errors");

const CONNECTIVITY_CODES = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ETIMEDOUT",
  "ENOTFOUND",
  "EHOSTUNREACH",
  "EPIPE",
  "57P01",
  "57P02",
  "57P03",
  "53300"
]);

function isConnectivityError(err) {
  if (!err || err.severity) return false;
  if (err.code && CONNECTIVITY_CODES.has(err.code)) return true;
  return /ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND|EHOSTUNREACH|Connection terminated|timeout expired|connection error/i.test(
    String(err.message || "")
  );
}

function unavailable() {
  return new ApiError(503, "DATABASE_UNAVAILABLE", "the connectors database is not reachable");
}

function createDatabase(dbConfig, logger) {
  if (!dbConfig.url) {
    const notConfigured = () => {
      throw new ApiError(503, "DATABASE_NOT_CONFIGURED", "set DATABASE_URL to enable connectors");
    };
    return {
      enabled: false,
      pool: null,
      query: async () => notConfigured(),
      withTransaction: async () => notConfigured(),
      close: async () => {}
    };
  }

  const pool = new Pool({
    connectionString: dbConfig.url,
    ssl: dbConfig.ssl,
    max: Number(process.env.DATABASE_POOL_MAX) || 5,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000
  });

  pool.on("error", (err) => {
    if (logger) logger.warn({ err: { message: err.message } }, "postgres idle client error");
  });

  async function query(text, params) {
    try {
      return await pool.query(text, params);
    } catch (err) {
      if (isConnectivityError(err)) throw unavailable();
      throw err;
    }
  }

  async function withTransaction(work) {
    let client;
    try {
      client = await pool.connect();
    } catch (err) {
      throw unavailable();
    }
    try {
      await client.query("BEGIN");
      const result = await work({
        query: (text, params) => client.query(text, params)
      });
      await client.query("COMMIT");
      return result;
    } catch (err) {
      try {
        await client.query("ROLLBACK");
      } catch {
        // connection already gone; nothing to roll back
      }
      if (isConnectivityError(err)) throw unavailable();
      throw err;
    } finally {
      client.release();
    }
  }

  return {
    enabled: true,
    pool,
    query,
    withTransaction,
    close: () => pool.end()
  };
}

module.exports = { createDatabase };
