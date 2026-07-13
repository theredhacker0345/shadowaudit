import * as fs from 'fs';
import * as path from 'path';
import { Finding } from './types';
import { logger } from './utils/logger';

/**
 * Cache schema for --diff mode.
 * Stored at .shadowaudit-cache.json in process.cwd().
 */
export interface ScanMeta {
  dir: string;
  spec: string;
  framework: string;
}

export interface DiffCache {
  version: string;
  timestamp: string;
  scanMeta: ScanMeta;
  findings: CacheFinding[];
}

export interface CacheFinding {
  method: string;
  path: string;
  file: string;
  line: number;
  severity: 'CRITICAL' | 'HIGH' | 'INFO';
  hasAuth: boolean;
}

export interface DiffResult {
  newFindings: Finding[];
  resolvedFindings: Finding[];
  unchangedFindings: Finding[];
}

export const CACHE_VERSION = '0.6.0';
export const CACHE_FILENAME = '.shadowaudit-cache.json';

/**
 * Generates a cache key for a finding — used to compare findings across scans.
 * Two findings are "same" if method + path + file match.
 */
function findingKey(f: { method: string; path: string; file: string }): string {
  return `${f.method}|${f.path}|${f.file}`;
}

/**
 * Converts a Finding to a CacheFinding for storage.
 */
function findingToCache(f: Finding): CacheFinding {
  return {
    method: f.route.method,
    path: f.route.path,
    file: f.route.file,
    line: f.route.line,
    severity: f.severity,
    hasAuth: f.route.hasAuth,
  };
}

/**
 * Converts a CacheFinding back to a Finding for comparison.
 */
function cacheToFinding(f: CacheFinding): Finding {
  return {
    route: {
      method: f.method,
      path: f.path,
      file: f.file,
      line: f.line,
      hasAuth: f.hasAuth,
    },
    severity: f.severity,
    reason: f.severity === 'CRITICAL'
      ? 'Undocumented route with no authentication middleware detected — publicly accessible shadow API'
      : 'Undocumented route — missing from OpenAPI spec but authentication middleware is present',
  };
}

/**
 * Loads the diff cache from disk.
 * Returns null if:
 *   - File doesn't exist (first run)
 *   - File is corrupted/invalid JSON
 *   - File exists but can't be parsed as DiffCache
 */
export function loadCache(cacheFile: string): DiffCache | null {
  if (!fs.existsSync(cacheFile)) {
    return null;
  }

  try {
    const content = fs.readFileSync(cacheFile, 'utf-8');
    const parsed = JSON.parse(content) as DiffCache;

    // Validate basic structure
    if (
      !parsed.version ||
      !parsed.timestamp ||
      !parsed.scanMeta ||
      !Array.isArray(parsed.findings)
    ) {
      logger.warn('Cache file corrupted, running full scan');
      try { fs.unlinkSync(cacheFile); } catch { /* best effort */ }
      return null;
    }

    return parsed;
  } catch {
    logger.warn('Cache file corrupted, running full scan');
    try { fs.unlinkSync(cacheFile); } catch { /* best effort */ }
    return null;
  }
}

/**
 * Saves the diff cache to disk.
 */
export function saveCache(
  cacheFile: string,
  findings: Finding[],
  meta: ScanMeta,
): void {
  const cache: DiffCache = {
    version: CACHE_VERSION,
    timestamp: new Date().toISOString(),
    scanMeta: meta,
    findings: findings.map(findingToCache),
  };

  try {
    fs.writeFileSync(cacheFile, JSON.stringify(cache, null, 2), 'utf-8');
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    logger.warn(`Could not save diff cache: ${msg}`);
  }
}

/**
 * Computes the diff between current findings and cached findings.
 *
 * A finding is "same" if method + path + file match.
 * Severity change on same route = counts as NEW finding.
 *
 * - newFindings: in current, not in cache (or severity changed)
 * - resolvedFindings: in cache, not in current (fixed!)
 * - unchangedFindings: in both, same severity
 */
export function computeDiff(
  current: Finding[],
  cached: Finding[],
): DiffResult {
  const cachedMap = new Map<string, Finding>();
  for (const f of cached) {
    cachedMap.set(findingKey(f.route), f);
  }

  const currentMap = new Map<string, Finding>();
  for (const f of current) {
    currentMap.set(findingKey(f.route), f);
  }

  const newFindings: Finding[] = [];
  const unchangedFindings: Finding[] = [];

  for (const f of current) {
    const key = findingKey(f.route);
    const cachedFinding = cachedMap.get(key);

    if (!cachedFinding) {
      // Not in cache → new finding
      newFindings.push(f);
    } else if (cachedFinding.severity !== f.severity) {
      // Same route, different severity → counts as new
      newFindings.push(f);
    } else {
      // Same route, same severity → unchanged
      unchangedFindings.push(f);
    }
  }

  // Resolved: in cache but not in current
  const resolvedFindings: Finding[] = [];
  for (const f of cached) {
    const key = findingKey(f.route);
    if (!currentMap.has(key)) {
      resolvedFindings.push(f);
    }
  }

  return { newFindings, resolvedFindings, unchangedFindings };
}

/**
 * Ensures .shadowaudit-cache.json is in .gitignore.
 * Appends if not present. Checks first to avoid duplicates.
 */
export function ensureGitignore(cacheDir: string): void {
  const gitignorePath = path.join(cacheDir, '.gitignore');
  const entry = '.shadowaudit-cache.json';

  try {
    let content = '';
    if (fs.existsSync(gitignorePath)) {
      content = fs.readFileSync(gitignorePath, 'utf-8');
      if (content.includes(entry)) return; // Already present
    }
    // Append
    const newContent = content.endsWith('\n') || content === ''
      ? `${content}${entry}\n`
      : `${content}\n${entry}\n`;
    fs.writeFileSync(gitignorePath, newContent, 'utf-8');
  } catch {
    // Best effort — don't crash if .gitignore can't be written
  }
}

export default { loadCache, saveCache, computeDiff, ensureGitignore, CACHE_FILENAME, CACHE_VERSION };
