const path = require("path");

// Marketplace data lives under data/marketplace. Categories are declared in a
// single JSON file, while every skill is its own JSON file in the skills folder.
const dataRoot = path.join(__dirname, "..", "..", "data", "marketplace");

module.exports = {
  env: process.env.NODE_ENV || "development",
  host: process.env.HOST || "0.0.0.0",
  port: Number(process.env.PORT) || 8787,
  log: {
    level: process.env.LOG_LEVEL || "info"
  },
  marketplace: {
    dataRoot,
    skills: {
      // Folder holding one JSON file per skill.
      dir: path.join(dataRoot, "skills"),
      // Single source of truth for marketplace categories.
      categoriesFile: path.join(dataRoot, "categories.json"),
      // Scope attached to skills that do not declare one themselves.
      defaultScope: "project",
      pagination: {
        defaultPageSize: 20,
        maxPageSize: 100
      },
      limits: {
        maxInstructionsLength: 200000
      }
    }
  }
};
