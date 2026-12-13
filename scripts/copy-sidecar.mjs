import fs from "node:fs";
import path from "node:path";

const rootDir = path.resolve(import.meta.dirname, "..");
const srcSidecar = path.join(rootDir, "sidecar");
const dstSidecar = path.join(rootDir, "dist", "sidecar");

fs.mkdirSync(dstSidecar, { recursive: true });
for (const entry of fs.readdirSync(srcSidecar, { withFileTypes: true })) {
  if (!entry.isFile() || !entry.name.endsWith(".py")) {
    continue;
  }
  fs.copyFileSync(path.join(srcSidecar, entry.name), path.join(dstSidecar, entry.name));
}
console.log(`Copied sidecar Python files to ${dstSidecar}`);
