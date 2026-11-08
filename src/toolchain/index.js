const { ToolchainRegistry } = require("./registry");

async function toolchainPlugin(app) {
  const binaryTypes = [
    "application/octet-stream",
    "application/gzip",
    "application/zip",
    "application/x-tar",
    "application/zstd",
    "application/x-www-form-urlencoded"
  ];
  app.addContentTypeParser(binaryTypes, { parseAs: "buffer" }, (_req, body, done) => {
    done(null, body);
  });
  app.addContentTypeParser("*", { parseAs: "buffer" }, (_req, body, done) => {
    done(null, body);
  });

  const registry = new ToolchainRegistry(app.log);
  registry.load();
  registry.warnings.forEach((warning) => app.log.warn({ warning }, "toolchain registry"));
  app.decorate("toolchain", registry);
  app.log.info(
    {
      channels: registry.channels.size,
      versions: registry.versions.size,
      components: registry.components.size
    },
    "toolchain registry loaded"
  );
  await app.register(require("./routes"));
}

module.exports = toolchainPlugin;
