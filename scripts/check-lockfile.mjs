// v1.23 part 3: every package entry of package-lock.json must have a "version".
// npm ci 11.19+ (the Windows server) stops with "Invalid Version" on an entry without one, e.g. a stub such as
// node_modules/rollup/node_modules/@rollup/rollup-linux-loong64-gnu that npm wrote when it could not read its
// cache. Links (workspaces, "link": true) and the root entry ("") have no version and are skipped.
// Usage (run by `npm run lint` in backend/ and frontend/):  node ../scripts/check-lockfile.mjs [lockfile ...]
// Without arguments: ./package-lock.json of the current folder. Fix: delete the bad entry, then
//   npx npm@11.19.1 install --package-lock-only --ignore-scripts   (and review the diff: no version may change).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const files = process.argv.slice(2);
if (files.length === 0) files.push("package-lock.json");

let failed = 0;
for (const file of files) {
  const path = resolve(file);
  let lock;
  try {
    lock = JSON.parse(readFileSync(path, "utf8"));
  } catch (err) {
    console.error(`check-lockfile: cannot read ${path}: ${err.message}`);
    failed++;
    continue;
  }
  const packages = lock.packages;
  if (!packages || typeof packages !== "object") {
    console.error(`check-lockfile: ${path} has no "packages" (lockfileVersion 2 or 3 expected)`);
    failed++;
    continue;
  }
  for (const [key, entry] of Object.entries(packages)) {
    if (key === "" || entry?.link === true) continue;
    if (typeof entry?.version !== "string" || entry.version.trim() === "") {
      console.error(`check-lockfile: ${path}: "${key}" has no version`);
      failed++;
    }
  }
}
if (failed > 0) {
  console.error(`check-lockfile: ${failed} problem(s). See the header of scripts/check-lockfile.mjs.`);
  process.exit(1);
}
console.log(`check-lockfile: OK (${files.join(", ")})`);
