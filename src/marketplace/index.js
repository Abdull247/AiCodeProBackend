const path = require("path");
const config = require("../config");
const { SkillRegistry } = require("./skills/registry");
const { SkillsService } = require("./skills/service");
const skillRoutes = require("./skills/routes");

// Marketplace root plugin. Loads the skill registry once at startup, exposes
// the loaded services on the instance (app.marketplace) for future
// marketplaces (agents, prompts), and mounts all routes under one prefix.
async function marketplacePlugin(app, opts) {
  const registry = new SkillRegistry(config.marketplace, app.log);
  registry.load();
  registry.warnings.forEach((warning) => app.log.warn({ warning }, "skill registry"));

  const skillsService = new SkillsService(registry, config.marketplace);

  app.decorate("marketplace", {
    skills: skillsService,
    registry
  });

  // This plugin is itself registered with the /api/marketplace prefix, so the
  // skill routes must mount at the (empty) relative root - do not re-apply it.
  await app.register(skillRoutes, { service: skillsService });
}

module.exports = marketplacePlugin;
