/**
 * Returns true if a file path is one we should re-scan on change.
 * Filters by extension AND by hidden segments (so .git/HEAD doesn't fire).
 */
export declare function shouldWatchFile(absPath: string): boolean;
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
export declare function watchDirectory(dir: string, onFilesChanged: (changedFiles: string[]) => void): WatcherHandle;
/**
 * Install a SIGINT (Ctrl+C) handler that calls onExit exactly once, then
 * exits with the given code. Returns a teardown function that removes the
 * handler (useful in tests).
 *
 * Without this, Ctrl+C during a scan can leave the watcher handle open and
 * hang the process for a few seconds before Node finally exits.
 */
export declare function installCleanExit(onExit: () => void, exitCode?: number): () => void;
export default watchDirectory;
//# sourceMappingURL=watch.d.ts.map