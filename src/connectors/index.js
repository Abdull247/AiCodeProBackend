// Connectors plugin: users with their auth modes/devices, and provider links
// (WhatsApp first) whose Baileys sessions live on disk or in Postgres.
//
// Postgres is required for connector data. Without DATABASE_URL the rest of the
// backend (marketplace, toolchain) still works and connector data routes return
// 503 DATABASE_NOT_CONFIGURED.

const config = require("../config");
const { createDatabase } = require("../db");
const { runMigrations } = require("../db/migrate");
const { ConnectorRepository } = require("./repository");
const { UsersService } = require("./users/service");
const { WhatsAppManager } = require("./whatsapp/manager");
const { WhatsAppAgent } = require("./whatsapp/agent");
const { WhatsAppService } = require("./whatsapp/service");
const { YouTubeService } = require("./youtube/service");
const { GmailService } = require("./gmail/service");
const connectorRoutes = require("./routes");

async function connectorsPlugin(app) {
  const logger = app.log;
  const db = createDatabase(config.database, logger);
  let migrationsFailed = false;

  // Postgres can be slow to answer (for example a free database waking up).
  // Do not await migrations here: Fastify fails plugin startup after 10s.
  // Run them in the background and let the restore hook wait for them.
  const migrated = (async () => {
    if (!db.enabled) {
      logger.warn("connectors: DATABASE_URL is not set; connector data routes will answer 503");
      return;
    }
    if (!config.database.autoMigrate) return;
    try {
      const result = await runMigrations(db, config.database.migrationsDir, logger);
      if (result.applied.length > 0) {
        logger.info({ applied: result.applied }, "connector migrations applied");
      }
    } catch (err) {
      migrationsFailed = true;
      logger.error(
        { err: { message: err.message } },
        "connector migrations failed; run `npm run migrate` and check DATABASE_URL"
      );
    }
  })();

  const repo = new ConnectorRepository(db);
  const users = new UsersService({ repo, config });
  const manager = new WhatsAppManager({ repo, config, logger });
  const agent = new WhatsAppAgent({ repo, manager, config, logger });
  // Incoming messages feed the auto-reply agent (it checks autoReply per link).
  manager.onMessage = (linkId, event) => agent.handleIncoming(linkId, event);
  const whatsapp = new WhatsAppService({ repo, manager, agent, config, logger });
  const youtube = new YouTubeService({ repo, config, logger });
  const gmail = new GmailService({ repo, config, logger });

  app.decorate("connectors", { db, repo, users, whatsapp, youtube, gmail, manager, agent });

  app.addHook("onReady", async () => {
    if (!db.enabled || !config.connectors.whatsapp.restoreOnStart) return;
    migrated.then(() => {
      if (migrationsFailed) return;
      whatsapp.restore().catch((err) => {
        logger.warn({ err: { message: err.message } }, "whatsapp session restore failed");
      });
    });
  });

  app.addHook("onClose", async () => {
    try {
      await manager.stopAll();
    } catch (err) {
      logger.warn({ err: { message: err.message } }, "whatsapp shutdown failed");
    }
    try {
      await db.close();
    } catch {
      // pool already closed
    }
  });

  await app.register(connectorRoutes, {
    users,
    whatsapp,
    youtube,
    gmail,
    agent,
    config,
    dbEnabled: db.enabled
  });
}

module.exports = connectorsPlugin;
