const config = require("../config");
const { SkillRegistry } = require("./skills/registry");
const { SkillsService } = require("./skills/service");
const skillRoutes = require("./skills/routes");
const { makePromptsCollection } = require("./prompts");
const { makeSubagentsCollection } = require("./subagents");

// Marketplace root plugin. Loads every collection once at startup, exposes the
// loaded services on the instance (app.marketplace), and mounts all routes
// under one prefix. Skills keep their dedicated module; prompts and sub-agents
// share the generic CollectionRegistry in ./common/collection.
async function marketplacePlugin(app, opts) {
  const registry = new SkillRegistry(config.marketplace, app.log);
  registry.load();
  registry.warnings.forEach((warning) => app.log.warn({ warning }, "skill registry"));

  const skillsService = new SkillsService(registry, config.marketplace);

  const prompts = makePromptsCollection(app.log);
  const subagents = makeSubagentsCollection(app.log);
  prompts.registry.load();
  subagents.registry.load();

  app.decorate("marketplace", {
    skills: skillsService,
    prompts: prompts.service,
    subagents: subagents.service,
    registry
  });

  app.log.info(
    {
      skills: registry.skills.length,
      prompts: prompts.registry.items.length,
      subagents: subagents.registry.items.length
    },
    "marketplace collections loaded"
  );

  // This plugin is itself registered with the /api/marketplace prefix, so the
  // collection routes must mount at RELATIVE prefixes - do not re-apply it
  // (mismatched prefixes here produced the double-prefix 404s before).
  await app.register(skillRoutes, { service: skillsService });
  await app.register(prompts.routes, { prefix: "/prompts" });
  await app.register(subagents.routes, { prefix: "/subagents" });
}

module.exports = marketplacePlugin;
