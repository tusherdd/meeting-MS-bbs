import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * v1.22.1: secret variables that must never keep a value from an example file in production.
 * Only the variable NAMES are ever reported, never a value.
 */
export const PRODUCTION_SECRETS = [
  'JWT_ACCESS_SECRET',
  'JWT_REFRESH_SECRET',
  'DB_PASSWORD',
  'SMTP_PASSWORD',
  'SWAGGER_PASSWORD',
  'SEED_SUPER_ADMIN_PASSWORD',
  'DEFAULT_OFFICER_PASSWORD',
  'ANTHROPIC_API_KEY',
] as const;

/**
 * The example files. From src/config and from dist/config both paths point to backend/ and to the
 * repo's deploy/ folder. A missing file is skipped (the pattern check below still applies).
 */
const EXAMPLE_FILES = [
  join(__dirname, '..', '..', '.env.example'),
  join(__dirname, '..', '..', '..', 'deploy', 'backend.env.production.example'),
];

/** Typical placeholder texts ("change-me", "<secret>", "replace with …", "random characters …"). */
const PLACEHOLDER_PATTERN =
  /change.?me|replace.?(me|with|this)|placeholder|your.?(own.?)?(secret|password|key|api)|<[^>]*>|random.?characters|^x{6,}$|^\*{3,}$/i;

/** KEY=value pairs of one example file (inline " # comment" removed, quotes removed). */
export function parseExample(text: string): Map<string, string> {
  const values = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=(.*)$/.exec(line);
    if (!m) continue;
    const value = m[2]
      .replace(/\s+#.*$/, '')
      .trim()
      .replace(/^(['"])(.*)\1$/, '$2');
    values.set(m[1], value);
  }
  return values;
}

/** Non-empty example values per variable, from every example file that exists. */
export function exampleValues(
  files: readonly string[] = EXAMPLE_FILES,
): Map<string, Set<string>> {
  const result = new Map<string, Set<string>>();
  for (const file of files) {
    if (!existsSync(file)) continue;
    for (const [key, value] of parseExample(readFileSync(file, 'utf8'))) {
      if (!value) continue;
      if (!result.has(key)) result.set(key, new Set());
      result.get(key)!.add(value);
    }
  }
  return result;
}

/** True when `value` is an example-file value of `key` or looks like a placeholder text. */
export function isPlaceholder(
  key: string,
  value: string,
  examples: Map<string, Set<string>>,
): boolean {
  if (!value) return false;
  return (
    (examples.get(key)?.has(value) ?? false) || PLACEHOLDER_PATTERN.test(value)
  );
}
