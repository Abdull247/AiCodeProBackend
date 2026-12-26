// Baileys v7 ships as an ES module. Load it lazily with dynamic import() so
// this CommonJS backend works on every supported Node version and startup does
// not pay the import cost when connectors are unused.

let loaded = null;

async function loadBaileys() {
  if (!loaded) {
    const mod = await import("@whiskeysockets/baileys");
    const makeWASocket =
      mod.makeWASocket || (typeof mod.default === "function" ? mod.default : mod.default && mod.default.default);
    if (typeof makeWASocket !== "function") {
      throw new Error("could not load makeWASocket from @whiskeysockets/baileys");
    }
    loaded = { ...mod, makeWASocket };
  }
  return loaded;
}

module.exports = { loadBaileys };
