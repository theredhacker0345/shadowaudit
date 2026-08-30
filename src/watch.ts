import * as fs from 'fs';
import * as path from 'path';
import { logger } from './utils/logger';

/**
 * v0.7.0: File watcher for --watch mode.
 *
 * Uses Node's native fs.watch with recursive:true (stable on Linux/macOS/
 * Windows since Node 20). Avoids pulling in chokidar to keep the dependency
 * surface at zero.
 *
 * Debounce: collect change events for DEBOUNCE_MS, then fire onFilesChanged
 * exactly once. This prevents bursty saves (e.g. editor "save all", or a
 * formatter that writes 5 files in 50ms) from triggering 5 separate scans.
 *
 * Filter: only fires for file extensions the scanners actually parse.
 * Directory events, hidden files, and unrelated extensions are ignored.
 */

const DEBOUNCE_MS = 300;

/**
 * File extensions the scanners care about. Anything outside this list is
 * ignored by the watcher to avoid spurious re-scans when the user edits
 * a README, .gitignore, etc.
 *
 * .spec.ts / .test.ts are explicitly INCLUDED here (not filtered out at the
 * watcher level) because excluding them would create a subtle UX trap: the
 * user edits a test, expects the scan to refresh, but nothing happens. The
 * scanners themselves skip these files, so the cost of including them in
 * the watcher is one no-op re-scan.
 */
const WATCHED_EXTENSIONS = new Set<string>([
  '.js',
  '.ts',
  '.jsx',
  '.tsx',
  '.py',
]);

/**
 * Hidden files/dirs that should never trigger a re-scan even if they happen
 * to have a watched extension (e.g. .cache.ts).
 */
function isHiddenSegment(segment: string): boolean {
  // v1.9.0 FIX: '..' was treated as a hidden segment, so any watch dir given
  // as a relative path containing .. (e.g. `--dir ../fixture`) silently
  // ignored ALL file-change events. (Brutal-test agent 6-c bug #3.)
  return segment.startsWith('.') && segment !== '.' && segment !== '..';
}

/**
 * Returns true if a file path is one we should re-scan on change.
 * Filters by extension AND by hidden segments (so .git/HEAD doesn't fire).
 */
export function shouldWatchFile(absPath: string): boolean {
  const ext = path.extname(absPath).toLowerCase();
  if (!WATCHED_EXTENSIONS.has(ext)) return false;

  const normalizedPath = absPath.replace(/\\/g, '/');
  const segments = normalizedPath.split('/');
  for (const seg of segments) {
    if (isHiddenSegment(seg)) return false;
  }

  // Skip node_modules, dist, build, coverage — these change constantly
  // during build/test runs and would spam the watcher.
  const skipDirs = new Set(['node_modules', 'dist', 'build', 'coverage', '__pycache__', '.venv', 'venv']);
  for (const seg of segments) {
    if (skipDirs.has(seg)) return false;
  }

  return true;
}

export interface WatcherHandle {
  /** Stop watching and release the fs.watch handle. Idempotent. */
  close(): void;
}

/**
 * Watch a directory for file changes that the scanners care about.
 *
 * Contract:
 *   - Calls onFilesChanged at most once per DEBOUNCE_MS window
 *   - Never throws from the watcher itself (errors are logged)
 *   - close() is safe to call from inside onFilesChanged
 *   - Works on Linux (Node 20+), macOS, Windows
 *
 * @param dir            Directory to watch (recursive)
 * @param onFilesChanged Called (debounced) when a relevant file changes.
 *                       Receives the list of changed file paths since last fire.
 * @returns              Handle with a close() method
 */
export function watchDirectory(
  dir: string,
  onFilesChanged: (changedFiles: string[]) => void,
): WatcherHandle {
  let debounceTimer: NodeJS.Timeout | null = null;
  const pendingFiles = new Set<string>();
  let closed = false;
  let watcher: fs.FSWatcher | null = null;

  const flush = () => {
    debounceTimer = null;
    if (closed) return;
    const files = Array.from(pendingFiles);
    pendingFiles.clear();
    if (files.length > 0) {
      onFilesChanged(files);
    }
  };

  try {
    // persistent: true (default) — the watcher keeps the event loop alive.
    // v0.7.0 ADVERSARIAL FIX: previously used persistent: false, which
    // caused the process to exit immediately after main() returned. We
    // rely on the watcher to keep the process alive; SIGINT (Ctrl+C) is
    // the only way out.
    watcher = fs.watch(dir, { recursive: true, persistent: true }, (eventType, filename) => {
      if (closed) return;
      if (!filename) return; // some platforms emit null filename

      // filename is relative to dir on most platforms
      const absPath = path.isAbsolute(filename) ? filename : path.join(dir, filename);

      if (!shouldWatchFile(absPath)) return;

      pendingFiles.add(absPath);

      // Debounce: reset the timer each time a new event arrives within the window
      if (debounceTimer) {
        clearTimeout(debounceTimer);
      }
      debounceTimer = setTimeout(flush, DEBOUNCE_MS);
    });
  } catch (err: unknown) {
    logger.warn(
      `Could not start watcher on ${dir}: ${
        err instanceof Error ? err.message : String(err)
      }. --watch disabled.`,
    );
    return { close: () => {} };
  }

  // Watcher can emit 'error' on Linux when the directory disappears mid-watch
  watcher.on('error', (err: Error) => {
    if (closed) return;
    logger.warn(`Watcher error: ${err.message}`);
  });

  return {
    close() {
      if (closed) return;
      closed = true;
      if (debounceTimer) {
        clearTimeout(debounceTimer);
        debounceTimer = null;
      }
      pendingFiles.clear();
      if (watcher) {
        try {
          watcher.close();
        } catch {
          // ignore — already closed
        }
      }
    },
  };
}

/**
 * Install a SIGINT (Ctrl+C) handler that calls onExit exactly once, then
 * exits with the given code. Returns a teardown function that removes the
 * handler (useful in tests).
 *
 * Without this, Ctrl+C during a scan can leave the watcher handle open and
 * hang the process for a few seconds before Node finally exits.
 */
export function installCleanExit(onExit: () => void, exitCode: number = 0): () => void {
  let called = false;
  const handler = () => {
    if (called) return;
    called = true;
    try {
      onExit();
    } finally {
      process.exit(exitCode);
    }
  };
  process.on('SIGINT', handler);
  process.on('SIGTERM', handler);
  return () => {
    process.off('SIGINT', handler);
    process.off('SIGTERM', handler);
  };
}

export default watchDirectory;
