const { ToolchainService } = require("./service");

async function toolchainRoutes(app) {
  const service = new ToolchainService(app.toolchain);

  app.get("/status", async () => service.status());

  app.get(
    "/manifest",
    {
      schema: {
        querystring: {
          type: "object",
          properties: {
            channel: { type: "string" },
            arch: { type: "string" },
            profile: { type: "string" }
          }
        }
      }
    },
    async (request) => service.manifest(request.query || {})
  );

  app.get("/components", async () => service.listComponents());

  app.get(
    "/components/:id",
    {
      schema: {
        params: {
          type: "object",
          properties: { id: { type: "string" } },
          required: ["id"]
        }
      }
    },
    async (request) => service.getComponent(request.params.id)
  );

  // curl -X PUT "$HOST/api/toolchain/upload?component=android-platform-34&arch=any&filename=android-34.tar.gz" \
  //   -H "X-Toolchain-Token: $TOOLCHAIN_UPLOAD_TOKEN" \
  //   --data-binary @android-34.tar.gz
  app.put(
    "/upload",
    {
      schema: {
        querystring: {
          type: "object",
          properties: {
            component: { type: "string" },
            arch: { type: "string" },
            filename: { type: "string" },
            sha256: { type: "string" }
          }
        }
      }
    },
    async (request) => service.upload(request)
  );
}

module.exports = toolchainRoutes;
