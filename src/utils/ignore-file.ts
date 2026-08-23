import * as fs from 'fs';
import * as path from 'path';
import minimatch from 'minimatch';

/**
 * .shadowauditignore — like .gitignore but for routes.
 *
 * Each line is a glob pattern that matches against ROUTE PATHS (not file paths).
 * Routes matching any pattern are excluded from the scan output.
 *
 * Example .shadowauditignore:
 *   # Health checks — no auth needed
 *   /health
 *   /healthz
 *   /ready
 *
 *   # Internal metrics — intentionally exposed for monitoring
 *   /metrics
 *   /api/internal/*
 *
 *   # Debug routes — disabled in production
 *   /debug/*
 *
 * Lines starting with # are comments. Empty lines are ignored.
 * Patterns are matched with minimatch — same syntax as .gitignore.
 *
 * Usage:
 *   const ignore = loadIgnoreFile('./src');
 *   if (ignore.matches('/api/internal/metrics')) { /* skip this route *\/ }
 */

export interface IgnorePattern {
  raw: string;       // original line from the file
  pattern: string;   // cleaned pattern (no comment, no whitespace)
  negated: boolean;  // true if pattern starts with !
}

export interface IgnoreFile {
  patterns: IgnorePattern[];
  fileCount: number;
}

const DEFAULT_IGNORE_FILENAMES = ['.shadowauditignore'];

/**
 * Load a .shadowauditignore file from the given directory.
 *
 * Looks for `.shadowauditignore` in the scan directory. If found, parses
 * it into a list of patterns. If not found, returns an empty IgnoreFile
 * (no patterns — nothing gets ignored).
 *
 * @param scanDir The directory being scanned (where .shadowauditignore lives)
 * @returns IgnoreFile object with parsed patterns + count
 */
export function loadIgnoreFile(scanDir: string): IgnoreFile {
  for (const filename of DEFAULT_IGNORE_FILENAMES) {
    const fullPath = path.join(scanDir, filename);
    try {
      const content = fs.readFileSync(fullPath, 'utf8');
      const patterns = parseIgnoreContent(content);
      return { patterns, fileCount: patterns.length };
    } catch {
      // File doesn't exist — try next filename, or return empty
      continue;
    }
  }

  return { patterns: [], fileCount: 0 };
}

/**
 * Parse the content of a .shadowauditignore file into IgnorePattern objects.
 *
 * Lines starting with # are comments. Empty lines are skipped. Lines
 * starting with ! are negated patterns (re-include previously excluded
 * routes). Trailing/leading whitespace is stripped from each pattern.
 *
 * @param content The raw file content
 * @returns Array of IgnorePattern objects
 */
function parseIgnoreContent(content: string): IgnorePattern[] {
  if (!content || typeof content !== 'string') return [];
  const patterns: IgnorePattern[] = [];

  const lines = content.split('\n');
  for (const rawLine of lines) {
    if (typeof rawLine !== 'string') continue;
    // Strip trailing comments (only if # is at start of line or after whitespace)
    // Actually — keep it simple: # only starts a comment if the line begins with #
    const trimmed = rawLine.trim();

    // Skip empty lines + comments
    if (!trimmed || trimmed.startsWith('#')) {
      continue;
    }

    // Check for negation (line starts with !)
    const negated = trimmed.startsWith('!');
    const pattern = negated ? trimmed.slice(1).trim() : trimmed;

    if (!pattern) continue;

    patterns.push({ raw: rawLine, pattern, negated });
  }

  return patterns;
}

/**
 * Check whether a route path matches any ignore pattern.
 *
 * A route is ignored if it matches at least one positive pattern AND
 * doesn't match any later negated pattern (re-include).
 *
 * Uses minimatch for glob matching. Supports:
 *   *        matches anything except /
 *   **       matches anything including /
 *   ?        matches a single character except /
 *   [abc]    matches one of the chars
 *   {a,b}    matches a or b
 *
 * @param ignore Loaded IgnoreFile
 * @param routePath The route path to check (e.g., /api/users/:id)
 * @returns true if the route should be ignored (excluded from output)
 */
export function shouldIgnoreRoute(ignore: IgnoreFile, routePath: string): boolean {
  if (ignore.patterns.length === 0) return false;
  if (!routePath || typeof routePath !== 'string') return false;

  let ignored = false;

  for (const { pattern, negated } of ignore.patterns) {
    const isMatch = minimatch(routePath, pattern, { dot: true });

    if (negated) {
      // Re-include the route if it matches a negated pattern
      if (isMatch) ignored = false;
    } else {
      // Exclude the route if it matches a positive pattern
      if (isMatch) ignored = true;
    }
  }

  return ignored;
}

/**
 * Filter an array of items, removing any whose `path` matches the
 * .shadowauditignore patterns. Returns a new array — does not mutate.
 *
 * Supports two item shapes:
 *   1. Flat:    { path: '/api/users' }                  (Route objects)
 *   2. Nested:  { route: { path: '/api/users' }, ... }  (Finding objects)
 *
 * @param ignore Loaded IgnoreFile (or null if no file found)
 * @param items Array of routes or findings
 * @returns Filtered array (items that should be included)
 */
export function filterIgnoredRoutes<T extends { path?: string; route?: { path?: string } }>(
  ignore: IgnoreFile | null,
  items: T[],
): T[] {
  if (!ignore || ignore.patterns.length === 0) return items;
  return items.filter((item) => {
    // Resolve the path — either at top-level (Route) or nested (Finding).
    const routePath = item.path ?? item.route?.path;
    if (!routePath) return true; // can't check it — keep
    return !shouldIgnoreRoute(ignore, routePath);
  });
}
