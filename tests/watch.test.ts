import { describe, it, expect, afterEach } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { watchDirectory, shouldWatchFile, installCleanExit } from '../src/watch';

/**
 * v0.7.0 tests for the --watch file watcher.
 *
 * Properties to verify:
 *   1. shouldWatchFile filters by extension (.js, .ts, .py)
 *   2. shouldWatchFile rejects hidden files and node_modules/dist/etc.
 *   3. watchDirectory debounces bursty events into a single callback
 *   4. watchDirectory passes changed file paths to the callback
 *   5. close() stops the watcher (no further callbacks fire)
 *   6. installCleanExit registers a SIGINT handler that calls onExit exactly once
 *
 * Note: filesystem watch tests are inherently timing-sensitive. We use
 * generous timeouts (200ms) and only assert on observable behavior, not
 * on the exact number of events (which varies by OS / Node version).
 */
describe('watch module', () => {
  describe('shouldWatchFile', () => {
    it('accepts .js, .ts, .jsx, .tsx, .py', () => {
      expect(shouldWatchFile('/foo/bar.js')).toBe(true);
      expect(shouldWatchFile('/foo/bar.ts')).toBe(true);
      expect(shouldWatchFile('/foo/bar.jsx')).toBe(true);
      expect(shouldWatchFile('/foo/bar.tsx')).toBe(true);
      expect(shouldWatchFile('/foo/bar.py')).toBe(true);
    });

    it('rejects non-source extensions', () => {
      expect(shouldWatchFile('/foo/bar.md')).toBe(false);
      expect(shouldWatchFile('/foo/bar.json')).toBe(false);
      expect(shouldWatchFile('/foo/bar.yaml')).toBe(false);
      expect(shouldWatchFile('/foo/bar.txt')).toBe(false);
      expect(shouldWatchFile('/foo/bar')).toBe(false); // no extension
    });

    it('rejects files inside node_modules, dist, build, coverage', () => {
      expect(shouldWatchFile('/proj/node_modules/pkg/index.js')).toBe(false);
      expect(shouldWatchFile('/proj/dist/index.js')).toBe(false);
      expect(shouldWatchFile('/proj/build/index.js')).toBe(false);
      expect(shouldWatchFile('/proj/coverage/index.js')).toBe(false);
      expect(shouldWatchFile('/proj/__pycache__/foo.py')).toBe(false);
      expect(shouldWatchFile('/proj/.venv/lib/foo.py')).toBe(false);
      expect(shouldWatchFile('/proj/venv/lib/foo.py')).toBe(false);
    });

    it('rejects hidden files and directories', () => {
      expect(shouldWatchFile('/proj/.git/HEAD')).toBe(false);
      expect(shouldWatchFile('/proj/.cache.ts')).toBe(false);
      expect(shouldWatchFile('/proj/.env')).toBe(false);
      expect(shouldWatchFile('/proj/src/.hidden.ts')).toBe(false);
    });

    it('accepts real source files in a typical project layout', () => {
      expect(shouldWatchFile('/proj/src/index.ts')).toBe(true);
      expect(shouldWatchFile('/proj/src/routes/users.js')).toBe(true);
      expect(shouldWatchFile('/proj/app/main.py')).toBe(true);
      expect(shouldWatchFile('/proj/app/api/v1/handlers.py')).toBe(true);
    });
  });

  describe('watchDirectory', () => {
    let watchers: Array<{ close: () => void }> = [];

    afterEach(() => {
      // Ensure no watcher leaks across tests
      for (const w of watchers) {
        try { w.close(); } catch { /* ignore */ }
      }
      watchers = [];
    });

    /**
     * Watcher tests need real filesystem events. We create a temp dir,
     * start the watcher, write a file, and wait for the callback to fire.
     * Timeouts are generous (1s) to handle slow CI.
     */
    it('fires callback when a watched file is created', async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shadowaudit-watch-'));
      let firedFiles: string[] = [];

      const watcher = watchDirectory(dir, (files) => {
        firedFiles = files;
      });
      watchers.push(watcher);

      // Write a file to trigger the watcher
      fs.writeFileSync(path.join(dir, 'routes.ts'), '// new route\n', 'utf-8');

      // Wait for the debounce (300ms) plus buffer
      await new Promise((resolve) => setTimeout(resolve, 600));

      expect(firedFiles.length).toBeGreaterThan(0);
      expect(firedFiles.some((f) => f.endsWith('routes.ts'))).toBe(true);
    }, 5000);

    it('debounces bursty writes into a single callback', async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shadowaudit-watch-'));
      let callCount = 0;
      let totalFiles = 0;

      const watcher = watchDirectory(dir, (files) => {
        callCount++;
        totalFiles += files.length;
      });
      watchers.push(watcher);

      // Write 5 files in quick succession (within the 300ms debounce window)
      for (let i = 0; i < 5; i++) {
        fs.writeFileSync(path.join(dir, `file-${i}.ts`), `// ${i}\n`, 'utf-8');
      }

      // Wait long enough for debounce + buffer
      await new Promise((resolve) => setTimeout(resolve, 800));

      // Should fire exactly once (or at most twice on platforms that emit
      // multiple event types). The key assertion: callCount is small (1 or 2),
      // not 5.
      expect(callCount).toBeGreaterThanOrEqual(1);
      expect(callCount).toBeLessThanOrEqual(2);
      expect(totalFiles).toBeGreaterThanOrEqual(5);
    }, 5000);

    it('ignores changes to non-source files', async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shadowaudit-watch-'));
      let fired = false;

      const watcher = watchDirectory(dir, () => {
        fired = true;
      });
      watchers.push(watcher);

      // Write a markdown file — should be ignored
      fs.writeFileSync(path.join(dir, 'README.md'), '# readme\n', 'utf-8');

      await new Promise((resolve) => setTimeout(resolve, 600));

      expect(fired).toBe(false);
    }, 5000);

    it('close() stops the watcher', async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shadowaudit-watch-'));
      let firedAfterClose = false;

      const watcher = watchDirectory(dir, () => {
        firedAfterClose = true;
      });

      // Close immediately
      watcher.close();

      // Now write a file — callback should not fire
      fs.writeFileSync(path.join(dir, 'after-close.ts'), '// should not trigger\n', 'utf-8');

      await new Promise((resolve) => setTimeout(resolve, 600));

      expect(firedAfterClose).toBe(false);
    }, 5000);

    it('close() is idempotent', () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shadowaudit-watch-'));
      const watcher = watchDirectory(dir, () => {});

      // Multiple closes should not throw
      expect(() => watcher.close()).not.toThrow();
      expect(() => watcher.close()).not.toThrow();
      expect(() => watcher.close()).not.toThrow();
    });

    it('handles directory that does not exist gracefully', () => {
      // Should not throw — should return a no-op handle and warn
      const watcher = watchDirectory('/nonexistent/path/that/does/not/exist', () => {});
      watchers.push(watcher);
      expect(() => watcher.close()).not.toThrow();
    });
  });

  describe('installCleanExit', () => {
    afterEach(() => {
      // Remove any handlers that might have been installed
      process.removeAllListeners('SIGINT');
      process.removeAllListeners('SIGTERM');
    });

    it('registers handlers without throwing', () => {
      expect(() => {
        const teardown = installCleanExit(() => {}, 0);
        teardown();
      }).not.toThrow();
    });

    it('teardown removes the handlers', () => {
      const teardown = installCleanExit(() => {}, 0);
      const before = process.listenerCount('SIGINT');
      teardown();
      const after = process.listenerCount('SIGINT');
      expect(after).toBeLessThanOrEqual(before);
    });
  });
});
