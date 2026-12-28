"use strict";

const path = require("node:path");
const fs = require("node:fs/promises");

async function main() {
  const root = path.resolve(__dirname, "..");
  const src = path.join(root, "node_modules", "monaco-editor", "min", "vs");
  const dest = path.join(root, "src", "renderer", "vendor", "monaco", "vs");

  await fs.rm(dest, { recursive: true, force: true });
  await fs.mkdir(path.dirname(dest), { recursive: true });
  await fs.cp(src, dest, { recursive: true });
  console.log(`Copied Monaco Editor assets to ${dest}`);
}

main().catch(err => {
  console.error("Failed to copy Monaco assets:", err);
  process.exit(1);
});
