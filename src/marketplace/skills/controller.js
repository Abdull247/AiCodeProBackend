const { ApiError } = require("../../plugins/errors");

// Translates HTTP queries into service calls. Query validation lives here so
// the service stays transport-agnostic.

function parsePage(raw) {
  if (raw === undefined) return 1;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) {
    throw new ApiError(400, "INVALID_PAGE", "page must be a positive integer");
  }
  return value;
}

function parsePageSize(raw, pagination) {
  if (raw === undefined) return pagination.defaultPageSize;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) {
    throw new ApiError(400, "INVALID_PAGE_SIZE", "pageSize must be a positive integer");
  }
  return Math.min(value, pagination.maxPageSize);
}

function parseCategory(raw) {
  if (raw === undefined || raw === null || String(raw).trim().length === 0) return null;
  return String(raw).trim();
}

function createSkillsController(service) {
  return {
    async listCategories() {
      return service.listCategories();
    },

    async listSkills(request) {
      const query = request.query || {};
      return service.listSkills({
        category: parseCategory(query.category),
        page: parsePage(query.page),
        pageSize: parsePageSize(query.pageSize, service.pagination)
      });
    },

    async getSkill(request) {
      const id = String((request.params && request.params.id) || "").trim();
      if (id.length === 0) {
        throw new ApiError(400, "INVALID_SKILL_ID", "Skill id must not be empty");
      }
      return service.getSkill(id);
    }
  };
}

module.exports = { createSkillsController };
