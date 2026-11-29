// v1.22.1: the npm scripts used on a production server must also run in Windows cmd / PowerShell
// (npm runs scripts with cmd.exe on Windows). Fails on Unix-only commands or syntax.
// Run from the repo root:  node deploy/check-npm-scripts.mjs
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Scripts a server runs (DEPLOY.md). Dev-only scripts (dev, preview, test, lint ...) are not checked. */
const PRODUCTION = {
  backend: ["build", "start:prod", "migration:run:prod", "migration:show:prod", "seed", "users:apply-default-password"],
  frontend: ["build", "postbuild", "start:prod"],
};

const UNIX_ONLY = [
  [/(^|[\s;&|(])(rm|cp|mv|mkdir -p|ln|chmod|chown|cat|touch|sed|grep|find|which)\s/, "Unix command"],
  [/(^|[\s;&|])export\s+\w+=/, "export VAR=value"],
  [/(^|[\s;&|])[A-Z][A-Z0-9_]*=\S*\s+\S/, "VAR=value prefix"],
  [/\$\(|`/, "shell substitution"],
  [/\$[A-Za-z_{]/, "$VAR (cmd uses %VAR%)"],
  [/(^|\s)\.\/\S/, "./program (cmd needs no ./)"],
  [/'/, "single quotes (cmd does not treat them as quotes)"],
];

let failed = 0;
for (const [pkg, names] of Object.entries(PRODUCTION)) {
  const scripts = JSON.parse(readFileSync(join(root, pkg, "package.json"), "utf8")).scripts ?? {};
  for (const name of names) {
    const cmd = scripts[name];
    if (cmd === undefined) {
      console.log(`MISSING  ${pkg}: ${name}`);
      failed++;
      continue;
    }
    const problems = UNIX_ONLY.filter(([re]) => re.test(cmd)).map(([, why]) => why);
    console.log(`${problems.length ? "FAIL" : "ok  "}  ${pkg}: ${name} = ${cmd}${problems.length ? `  <- ${problems.join(", ")}` : ""}`);
    failed += problems.length ? 1 : 0;
  }
}
if (failed) {
  console.error(`${failed} production npm script(s) are not Windows-safe`);
  process.exit(1);
}
console.log("All production npm scripts are Windows-safe.");
