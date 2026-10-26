// Sub-agent definition collection.
//
// The Android app reads sub-agent definitions from `agents/<name>.md`:
// YAML frontmatter + prompt body (see AgentDefinitionParser). Shapes:
//   summary: { id, name, description, creator, publishedAt, version }
//   detail:  + { prompt, mode, reasoningEffort, inject[], allowedTools[],
//                disallowedTools[], providerId, model }
// Field names and allowed values mirror the app's parser exactly:
//   mode           build | plan | ask          (omitted = inherit)
//   reasoningEffort low | medium | high | xhigh (omitted = inherit)
//   inject         base | mainRules | skills | memory | projectRules
//                  (omitted = app default; ["none"] = inject nothing)

const { CollectionRegistry, CollectionService, createCollectionRoutes } = require("./common/collection");
const config = require("../config");

const VALID_MODES = ["build", "plan", "ask"];
const VALID_EFFORTS = ["low", "medium", "high", "xhigh"];
const VALID_INJECT = ["base", "mainrules", "skills", "memory", "projectrules"];

function optionalToken(value, allowed, label, problems) {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") {
    problems.push(`${label} must be a string when present`);
    return null;
  }
  const normalized = value.trim().toLowerCase();
  if (!allowed.includes(normalized)) {
    problems.push(`${label} "${value}" is invalid (allowed: ${allowed.join(", ")})`);
    return null;
  }
  return normalized;
}

function validateSubagent(entry) {
  const problems = [];

  if (typeof entry.prompt !== "string" || entry.prompt.trim().length === 0) {
    problems.push("missing prompt");
  } else if (entry.prompt.length > config.marketplace.subagents.limits.maxPromptLength) {
    problems.push(`prompt exceeds ${config.marketplace.subagents.limits.maxPromptLength} chars`);
  }

  // Name doubles as the definition file name on the device: must satisfy the
  // device's 40-char filename limit (charset is checked by the shared validator).
  if (typeof entry.name === "string" && entry.name.trim().length > 40) {
    problems.push("name longer than 40 chars (device filename limit)");
  }

  if (entry.description !== undefined) {
    if (typeof entry.description !== "string") {
      problems.push("description must be a string");
    } else if (entry.description.length > 500) {
      problems.push("description exceeds 500 chars (device limit)");
    }
  }

  optionalToken(entry.mode, VALID_MODES, "mode", problems);
  optionalToken(entry.reasoningEffort, VALID_EFFORTS, "reasoningEffort", problems);

  if (entry.inject !== undefined) {
    const tokens = Array.isArray(entry.inject) ? entry.inject : [entry.inject];
    if (tokens.length === 1 && String(tokens[0]).trim().toLowerCase() === "none") {
      // Allowed: the app treats a single "none" as "inject nothing".
      return problems;
    }
    for (const token of tokens) {
      const normalized = String(token || "").trim().toLowerCase().replace("-", "").replace("_", "");
      if (!VALID_INJECT.includes(normalized)) {
        problems.push(`inject "${token}" is invalid (allowed: base, mainRules, skills, memory, projectRules, none)`);
      }
    }
  }

  for (const field of ["allowedTools", "disallowedTools"]) {
    if (entry[field] !== undefined && !Array.isArray(entry[field])) {
      problems.push(`${field} must be an array of strings`);
    }
  }

  return problems;
}

function normalizeInject(entry) {
  if (entry.inject === undefined) return null;
  const tokens = Array.isArray(entry.inject) ? entry.inject : [entry.inject];
  if (tokens.length === 1 && String(tokens[0]).trim().toLowerCase() === "none") return ["none"];
  return tokens.map((token) => String(token || "").trim()).filter(Boolean);
}

function stringList(value) {
  if (value === undefined || !Array.isArray(value)) return [];
  return value.map((tool) => String(tool || "").trim()).filter(Boolean);
}

function detailMapper(item) {
  const entry = item.raw;
  return {
    id: item.id,
    name: item.name,
    description: item.description,
    creator: item.creator,
    publishedAt: item.publishedAt,
    version: item.version,
    prompt: entry.prompt,
    mode: optionalToken(entry.mode, VALID_MODES, "mode", []),
    reasoningEffort: optionalToken(entry.reasoningEffort, VALID_EFFORTS, "reasoningEffort", []),
    inject: normalizeInject(entry),
    allowedTools: stringList(entry.allowedTools),
    disallowedTools: stringList(entry.disallowedTools),
    providerId: typeof entry.providerId === "string" && entry.providerId.trim() ? entry.providerId.trim() : null,
    model: typeof entry.model === "string" && entry.model.trim() ? entry.model.trim() : null
  };
}

function makeSubagentsCollection(logger) {
  const spec = config.marketplace.subagents;
  const registry = new CollectionRegistry({
    dir: spec.dir,
    name: "subagents",
    idPrefix: "30",
    validator: validateSubagent,
    logger
  });
  const service = new CollectionService(registry, spec.pagination, detailMapper);
  return { registry, service, routes: createCollectionRoutes(service) };
}

module.exports = { makeSubagentsCollection };
