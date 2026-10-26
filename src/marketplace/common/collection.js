// Generic collection marketplace: one JSON file per item, scanned once at
// startup, validated by a per-collection validator. Skills use their own
// bespoke registry (category bookkeeping); prompts and sub-agents share this
// generic engine - same response envelopes and error contract.

const fs = require("fs");
const path = require("path");
const { ApiError } = require("../../plugins/errors");

function readJsonFile(filePath) {
  const raw = fs.readFileSync(filePath, "utf8");
  return JSON.parse(raw);
}

// Names/instances seen by the app become file or fragment names, so mirror
// the app's rules: reject directory-hostile characters outright.
const ILLEGAL_NAME_CHARS = /[\/\\:*?"<>|]/;

class CollectionRegistry {
  /**
   * @param {object} options
   * @param {string} options.dir folder holding one JSON file per item
   * @param {string} options.name human-readable collection name for logs
   * @param {string} options.idPrefix required 8-digit id prefix, e.g. "20"
   * @param {(entry: object, filePath: string) => string[]} options.validator
   *        returns a list of problems; empty means the entry is accepted.
   * @param {object} logger pino logger
   */
  constructor(options) {
    this.dir = options.dir;
    this.name = options.name;
    this.idPrefix = options.idPrefix;
    this.validator = options.validator;
    this.logger = options.logger;
    this.items = [];
    this.byId = new Map();
    this.warnings = [];
  }

  load() {
    this.items = [];
    this.byId = new Map();
    this.warnings = [];

    let fileNames = [];
    try {
      fileNames = fs
        .readdirSync(this.dir)
        .filter((name) => name.toLowerCase().endsWith(".json"))
        .sort();
    } catch (err) {
      this.warnings.push(`directory unreadable: ${err.message}`);
      this.logger.error({ err, collection: this.name }, "collection directory unreadable");
      return;
    }

    for (const fileName of fileNames) {
      const filePath = path.join(this.dir, fileName);
      let entry;
      try {
        entry = readJsonFile(filePath);
      } catch (err) {
        this.warnings.push(`${fileName}: invalid JSON (${err.message})`);
        continue;
      }

      const problems = this.validate(entry, filePath);
      if (problems.length > 0) {
        problems.forEach((problem) => this.warnings.push(`${fileName}: ${problem}`));
        continue;
      }
      if (this.byId.has(entry.id)) {
        this.warnings.push(`${fileName}: duplicate id "${entry.id}" skipped`);
        continue;
      }

      const item = {
        id: entry.id,
        name: String(entry.name).trim(),
        description: String(entry.description || "").trim(),
        creator: typeof entry.creator === "string" && entry.creator.trim() ? entry.creator.trim() : "AiCode",
        publishedAt: typeof entry.publishedAt === "string" ? entry.publishedAt : null,
        version: typeof entry.version === "string" && entry.version.trim() ? entry.version.trim() : "1.0.0",
        // Keep the original entry so per-collection detail mappers can expose
        // kind-specific payload fields (body, prompt, mode, ...).
        raw: entry,
        sourceFile: fileName
      };
      this.items.push(item);
      this.byId.set(item.id, item);
    }

    this.items.sort((a, b) => a.id.localeCompare(b.id));
    this.logger.info(
      { collection: this.name, items: this.items.length, warnings: this.warnings.length },
      "collection loaded"
    );
  }

  validate(entry, filePath) {
    const problems = [];
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      return ["entry is not a JSON object"];
    }
    if (typeof entry.id !== "string" || !new RegExp(`^${this.idPrefix}\\d{6}$`).test(entry.id)) {
      problems.push(`invalid id "${String(entry.id)}" (expected ${this.idPrefix}xxxxxx)`);
    }
    if (typeof entry.name !== "string" || entry.name.trim().length === 0) {
      problems.push("missing name");
    } else if (entry.name.trim().length > 64) {
      problems.push("name longer than 64 chars");
    } else if (ILLEGAL_NAME_CHARS.test(entry.name.trim())) {
      problems.push('name contains illegal characters (/ \\ : * ? " < > |)');
    }
    problems.push(...this.validator(entry, filePath));
    return problems;
  }

  listSummaries() {
    // Summaries omit kind-specific payload fields to keep list responses small.
    return this.items.map((item) => ({
      id: item.id,
      name: item.name,
      description: item.description,
      creator: item.creator,
      publishedAt: item.publishedAt,
      version: item.version
    }));
  }

  getDetail(id) {
    return this.byId.get(id) || null;
  }
}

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

class CollectionService {
  constructor(registry, pagination, detailMapper) {
    this.registry = registry;
    this.pagination = pagination;
    this.detailMapper = detailMapper;
  }

  list({ page, pageSize }) {
    return paginate(this.registry.listSummaries(), page, pageSize);
  }

  get(id) {
    const detail = this.registry.getDetail(id);
    if (!detail) {
      throw new ApiError(404, "ITEM_NOT_FOUND", `Item "${id}" does not exist`);
    }
    return this.detailMapper(detail);
  }
}

function createCollectionController(service) {
  return {
    async list(request) {
      const query = request.query || {};
      let page = 1;
      let pageSize = service.pagination.defaultPageSize;
      if (query.page !== undefined) {
        const value = Number(query.page);
        if (!Number.isInteger(value) || value < 1) {
          throw new ApiError(400, "INVALID_PAGE", "page must be a positive integer");
        }
        page = value;
      }
      if (query.pageSize !== undefined) {
        const value = Number(query.pageSize);
        if (!Number.isInteger(value) || value < 1) {
          throw new ApiError(400, "INVALID_PAGE_SIZE", "pageSize must be a positive integer");
        }
        pageSize = Math.min(value, service.pagination.maxPageSize);
      }
      return service.list({ page, pageSize });
    },

    async get(request) {
      const id = String((request.params && request.params.id) || "").trim();
      if (id.length === 0) {
        throw new ApiError(400, "INVALID_ITEM_ID", "id must not be empty");
      }
      return service.get(id);
    }
  };
}

function createCollectionRoutes(service) {
  const controller = createCollectionController(service);
  return async function routes(app) {
    app.get("/", { schema: { querystring: { type: "object", properties: { page: { type: "string" }, pageSize: { type: "string" } } } } }, async (request) =>
      controller.list(request)
    );
    app.get("/:id", { schema: { params: { type: "object", properties: { id: { type: "string" } }, required: ["id"] } } }, async (request) =>
      controller.get(request)
    );
  };
}

module.exports = { CollectionRegistry, CollectionService, createCollectionRoutes, paginate };
