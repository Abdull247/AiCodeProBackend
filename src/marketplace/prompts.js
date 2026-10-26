// Prompt-fragment collection.
//
// The Android app stores prompt fragments as `<NN>-<title>.md` files; the
// leading `<!-- ... -->` comment in the body is the list summary. Shapes:
//   summary: { id, name, description, creator, publishedAt, version }
//   detail:  + { title, body }   (title = fragment title, body = prompt text)
// The app composes the final file content as `<!-- description -->\n<body>`
// and picks its own 2-digit number, so none is stored here.

const { CollectionRegistry, CollectionService, createCollectionRoutes } = require("./common/collection");
const config = require("../config");

function validatePrompt(entry) {
  const problems = [];

  if (typeof entry.body !== "string" || entry.body.trim().length === 0) {
    problems.push("missing body");
  } else if (entry.body.length > config.marketplace.prompts.limits.maxBodyLength) {
    problems.push(`body exceeds ${config.marketplace.prompts.limits.maxBodyLength} chars`);
  }

  // Optional override for the fragment title; defaults to name.
  if (entry.title !== undefined && (typeof entry.title !== "string" || entry.title.trim().length === 0)) {
    problems.push("title must be a non-empty string when present");
  }

  if (entry.description !== undefined) {
    if (typeof entry.description !== "string") {
      problems.push("description must be a string");
    } else if (entry.description.length > 500) {
      problems.push("description exceeds 500 chars");
    }
  }

  return problems;
}

function detailMapper(item) {
  return {
    id: item.id,
    name: item.name,
    description: item.description,
    creator: item.creator,
    publishedAt: item.publishedAt,
    version: item.version,
    title: typeof item.raw.title === "string" && item.raw.title.trim() ? item.raw.title.trim() : item.name,
    body: item.raw.body
  };
}

function makePromptsCollection(logger) {
  const spec = config.marketplace.prompts;
  const registry = new CollectionRegistry({
    dir: spec.dir,
    name: "prompts",
    idPrefix: "20",
    validator: validatePrompt,
    logger
  });
  const service = new CollectionService(registry, spec.pagination, detailMapper);
  return { registry, service, routes: createCollectionRoutes(service) };
}

module.exports = { makePromptsCollection };
