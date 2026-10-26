const fs = require("fs");
const path = require("path");

const SKILL_ID_PATTERN = /^\d{8}$/;
// Mirrors the Android app's SkillRepository.isValidName: names become skill
// directory names on install, so the same characters must be rejected here.
const ILLEGAL_NAME_CHARS = /[\/\\:*?"<>|]/;
const MAX_NAME_LENGTH = 64;

function readJsonFile(filePath) {
  const raw = fs.readFileSync(filePath, "utf8");
  return JSON.parse(raw);
}

function validateSkillEntry(entry, fileName, categoryIds, config) {
  const problems = [];

  if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
    return ["entry is not a JSON object"];
  }

  if (typeof entry.id !== "string" || !SKILL_ID_PATTERN.test(entry.id)) {
    problems.push(`invalid id "${String(entry.id)}" (expected an 8-digit string)`);
  }

  if (typeof entry.categoryId !== "string" || entry.categoryId.trim().length === 0) {
    problems.push("missing categoryId");
  } else if (!categoryIds.has(entry.categoryId)) {
    problems.push(`unknown categoryId "${entry.categoryId}"`);
  }

  if (typeof entry.name !== "string" || entry.name.trim().length === 0) {
    problems.push("missing name");
  } else {
    const name = entry.name.trim();
    if (name.length > MAX_NAME_LENGTH) problems.push(`name longer than ${MAX_NAME_LENGTH} chars`);
    if (ILLEGAL_NAME_CHARS.test(name)) problems.push('name contains illegal directory characters (/ \\ : * ? " < > |)');
  }

  if (typeof entry.description !== "string" || entry.description.trim().length === 0) {
    problems.push("missing description");
  }

  if (typeof entry.instructions !== "string" || entry.instructions.trim().length === 0) {
    problems.push("missing instructions");
  } else if (entry.instructions.length > config.limits.maxInstructionsLength) {
    problems.push(`instructions exceed ${config.limits.maxInstructionsLength} chars`);
  }

  if (entry.requiredTools !== undefined && !Array.isArray(entry.requiredTools)) {
    problems.push("requiredTools must be an array of strings");
  }

  return problems;
}

// Loads categories.json plus every skill JSON in the skills folder at startup,
// validates each entry and exposes lookup helpers. A malformed file never
// crashes the server: the problem is recorded as a warning and the entry is
// skipped, so one bad upload cannot take the marketplace offline.
class SkillRegistry {
  constructor(config, logger) {
    this.config = config.skills;
    this.logger = logger;
    this.skills = [];
    this.categories = [];
    this.skillsById = new Map();
    this.skillIdsByCategory = new Map();
    this.warnings = [];
  }

  load() {
    this.skills = [];
    this.categories = [];
    this.skillsById = new Map();
    this.skillIdsByCategory = new Map();
    this.warnings = [];

    this.loadCategories();
    this.loadSkills();

    this.skills.sort((a, b) => a.id.localeCompare(b.id));
    this.categories.sort((a, b) => (a.order - b.order) || a.id.localeCompare(b.id));

    this.logger.info(
      { categories: this.categories.length, skills: this.skills.length, warnings: this.warnings.length },
      "skill registry loaded"
    );
  }

  loadCategories() {
    let fileContent;
    try {
      fileContent = readJsonFile(this.config.categoriesFile);
    } catch (err) {
      this.warnings.push(`categories.json unreadable: ${err.message}`);
      this.logger.error({ err }, "failed to read categories.json");
      return;
    }

    const list = Array.isArray(fileContent.categories) ? fileContent.categories : [];
    const seen = new Set();

    for (const item of list) {
      if (!item || typeof item.id !== "string" || item.id.trim().length === 0) {
        this.warnings.push("category entry without id skipped");
        continue;
      }
      const id = item.id.trim();
      if (seen.has(id)) {
        this.warnings.push(`duplicate category id "${id}" skipped`);
        continue;
      }
      seen.add(id);
      this.categories.push({
        id,
        name: typeof item.name === "string" && item.name.trim().length > 0 ? item.name.trim() : id,
        order: Number.isFinite(item.order) ? item.order : Number.MAX_SAFE_INTEGER
      });
    }
  }

  loadSkills() {
    const categoryIds = new Set(this.categories.map((category) => category.id));
    let fileNames = [];
    try {
      fileNames = fs
        .readdirSync(this.config.dir)
        .filter((name) => name.toLowerCase().endsWith(".json"))
        .sort();
    } catch (err) {
      this.warnings.push(`skills directory unreadable: ${err.message}`);
      this.logger.error({ err }, "failed to read skills directory");
      return;
    }

    for (const fileName of fileNames) {
      const filePath = path.join(this.config.dir, fileName);
      let entry;
      try {
        entry = readJsonFile(filePath);
      } catch (err) {
        this.warnings.push(`${fileName}: invalid JSON (${err.message})`);
        continue;
      }

      const problems = validateSkillEntry(entry, fileName, categoryIds, this.config);
      if (problems.length > 0) {
        for (const problem of problems) this.warnings.push(`${fileName}: ${problem}`);
        continue;
      }
      if (this.skillsById.has(entry.id)) {
        this.warnings.push(`${fileName}: duplicate skill id "${entry.id}" skipped`);
        continue;
      }

      const skill = {
        id: entry.id,
        categoryId: entry.categoryId,
        name: entry.name.trim(),
        description: entry.description.trim(),
        creator: typeof entry.creator === "string" && entry.creator.trim().length > 0 ? entry.creator.trim() : "AiCode",
        publishedAt: typeof entry.publishedAt === "string" ? entry.publishedAt : null,
        version: typeof entry.version === "string" && entry.version.trim().length > 0 ? entry.version.trim() : "1.0.0",
        scope: typeof entry.scope === "string" && entry.scope.trim().length > 0 ? entry.scope.trim() : this.config.defaultScope,
        requiredTools: Array.isArray(entry.requiredTools) ? entry.requiredTools.filter((tool) => typeof tool === "string") : [],
        instructions: entry.instructions,
        // Remember which file backs this entry so future admin endpoints can reload granularly.
        sourceFile: fileName
      };

      this.skills.push(skill);
      this.skillsById.set(skill.id, skill);
      if (!this.skillIdsByCategory.has(skill.categoryId)) {
        this.skillIdsByCategory.set(skill.categoryId, []);
      }
      this.skillIdsByCategory.get(skill.categoryId).push(skill.id);
    }
  }

  listCategories() {
    return this.categories.map((category) => ({
      id: category.id,
      name: category.name,
      skillCount: (this.skillIdsByCategory.get(category.id) || []).length
    }));
  }

  hasCategory(categoryId) {
    return this.categories.some((category) => category.id === categoryId);
  }

  listSummaries() {
    // Summaries deliberately omit `instructions` to keep list payloads small.
    return this.skills.map((skill) => ({
      id: skill.id,
      categoryId: skill.categoryId,
      name: skill.name,
      description: skill.description,
      creator: skill.creator,
      publishedAt: skill.publishedAt,
      version: skill.version,
      scope: skill.scope,
      requiredTools: skill.requiredTools
    }));
  }

  getDetail(id) {
    const skill = this.skillsById.get(id);
    if (!skill) return null;
    return {
      id: skill.id,
      categoryId: skill.categoryId,
      name: skill.name,
      description: skill.description,
      creator: skill.creator,
      publishedAt: skill.publishedAt,
      version: skill.version,
      scope: skill.scope,
      requiredTools: skill.requiredTools,
      instructions: skill.instructions
    };
  }
}

module.exports = { SkillRegistry, SKILL_ID_PATTERN };
