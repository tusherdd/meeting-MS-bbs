// v1.22.1: after `next build`, copy public/ and .next/static/ into .next/standalone/ (Next does not do
// this itself). Plain Node, so it works the same on Linux, macOS and Windows (no cp / rm in npm scripts).
// Runs automatically as `postbuild` of `npm run build`.
import { cpSync, existsSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const standalone = join(root, ".next", "standalone");

if (!existsSync(standalone)) {
  console.error("standalone-assets: .next/standalone is missing (run next build with output: standalone)");
  process.exit(1);
}

const copies = [
  [join(root, "public"), join(standalone, "public")],
  [join(root, ".next", "static"), join(standalone, ".next", "static")],
];
for (const [from, to] of copies) {
  rmSync(to, { recursive: true, force: true }); // no stale files from an older build
  cpSync(from, to, { recursive: true });
}
console.log("standalone-assets: public/ and .next/static/ copied into .next/standalone/");
