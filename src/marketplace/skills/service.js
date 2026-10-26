const { ApiError } = require("../../plugins/errors");

// Read-side logic over the skill registry: category listing, filtered +
// paginated skill listing and detail lookup. Purely synchronous because the
// registry is loaded once at startup.

function paginate(items, page, pageSize) {
  const total = items.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, totalPages);
  const start = (safePage - 1) * pageSize;
  return {
    items: items.slice(start, start + pageSize),
    page: safePage,
    pageSize,
    total,
    totalPages
  };
}

class SkillsService {
  constructor(registry, config) {
    this.registry = registry;
    this.pagination = config.skills.pagination;
  }

  listCategories() {
    return { categories: this.registry.listCategories() };
  }

  listSkills({ category, page, pageSize }) {
    if (category && !this.registry.hasCategory(category)) {
      throw new ApiError(400, "UNKNOWN_CATEGORY", `Unknown category "${category}"`);
    }

    const all = this.registry.listSummaries();
    const filtered = category ? all.filter((skill) => skill.categoryId === category) : all;
    return paginate(filtered, page, pageSize);
  }

  getSkill(id) {
    const detail = this.registry.getDetail(id);
    if (!detail) {
      throw new ApiError(404, "SKILL_NOT_FOUND", `Skill "${id}" does not exist`);
    }
    return detail;
  }
}

module.exports = { SkillsService, paginate };
