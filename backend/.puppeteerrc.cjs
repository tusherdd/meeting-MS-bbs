// Puppeteer configuration (v1.22.1). Read by `npm ci` (Chrome download) and at runtime, searched
// from the current folder upwards, so the backend service must run with backend/ as working folder.
//
// Windows: Chrome is kept next to the app (backend\.cache\puppeteer, git-ignored) instead of the
// installing user's profile, so the Windows Service account finds the same Chrome with no extra install.
// Linux / macOS: unchanged (~/.cache/puppeteer of the app user). PUPPETEER_CACHE_DIR always wins.
const { join } = require('node:path');

module.exports =
  process.platform === 'win32'
    ? { cacheDirectory: join(__dirname, '.cache', 'puppeteer') }
    : {};
