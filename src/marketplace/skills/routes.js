const { createSkillsController } = require("./controller");

// Routes are mounted under /api/marketplace (see src/marketplace/index.js):
//   GET /api/marketplace/categories
//   GET /api/marketplace/skills?category=&page=&pageSize=
//   GET /api/marketplace/skills/:id
async function skillRoutes(app, options) {
  const controller = createSkillsController(options.service);

  app.get(
    "/categories",
    {
      schema: {
        response: {
          200: {
            type: "object",
            properties: {
              categories: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    id: { type: "string" },
                    name: { type: "string" },
                    skillCount: { type: "number" }
                  },
                  required: ["id", "name", "skillCount"]
                }
              }
            },
            required: ["categories"]
          }
        }
      }
    },
    async () => controller.listCategories()
  );

  app.get(
    "/skills",
    {
      schema: {
        querystring: {
          type: "object",
          properties: {
            category: { type: "string" },
            page: { type: "string" },
            pageSize: { type: "string" }
          }
        }
      }
    },
    async (request) => controller.listSkills(request)
  );

  app.get("/skills/:id", { schema: { params: { type: "object", properties: { id: { type: "string" } }, required: ["id"] } } }, async (request) =>
    controller.getSkill(request)
  );
}

module.exports = skillRoutes;
