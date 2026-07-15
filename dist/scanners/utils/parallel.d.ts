/**
 * Default concurrency for parallel file scanning.
 *
 * v0.7.0: Tuned for the typical Node.js CI box. Higher values (16+) tend to
 * hit syscall/file-handle ceilings on cold caches; lower values (4) underuse
 * I/O bandwidth. 8 is a safe default that delivers a 3-5x speedup on real
 * codebases (Ghost CMS: 4s → ~1s, FastAPI: 1.8s → ~0.4s).
 */
export declare const DEFAULT_CONCURRENCY = 8;
/**
 * Hard floor on concurrency — anything below 1 makes no sense and would
 * divide-by-zero in the batcher. We coerce to 1 (effectively sequential,
 * identical to v0.6.1 behavior).
 */
export declare const MIN_CONCURRENCY = 1;
/**
 * Hard ceiling on concurrency. Beyond this we start hitting Node's default
 * libuv thread pool size (4 by default) and file-descriptor limits on some
 * CI runners. 64 is generous; users who genuinely need more should set
 * UV_THREADPOOL_SIZE as well.
 */
export declare const MAX_CONCURRENCY = 64;
export interface FileReadResult {
    absPath: string;
    content: string | null;
}
/**
 * Reads a list of files in parallel, preserving input order in the output.
 *
 * Determinism contract (CRITICAL for --diff mode):
 *   The output array is in the SAME ORDER as the input array. Failed reads
 *   are returned as { content: null } so the caller can skip them without
 *   reordering. This guarantees that two scans of the same directory produce
 *   byte-identical route arrays (assuming no source changes), which is what
 *   the diff cache depends on.
 *
 * Batching strategy:
 *   We split `files` into chunks of `concurrency` size, then await each
 *   chunk via Promise.all. This bounds the number of in-flight reads to
 *   `concurrency` without needing a queue or semaphore library — keeps the
 *   dependency surface zero.
 *
 * Error handling:
 *   Per-file read failures are logged via logger.warn and surfaced as
 *   { content: null }. We never throw — a single unreadable file should not
 *   abort the whole scan. This matches the v0.6.1 per-file try/catch
 *   behavior so existing edge-case tests continue to pass.
 *
 * @param files       Absolute file paths to read
 * @param concurrency Max simultaneous reads (clamped to [1, 64])
 */
export declare function readFilesParallel(files: string[], concurrency?: number): Promise<FileReadResult[]>;
/**
 * Validates a --concurrency CLI value. Returns the clamped integer, or
 * the default if the input is invalid. Never throws — invalid values
 * degrade to the default rather than aborting the scan.
 */
export declare function normalizeConcurrency(raw: unknown): number;
export default readFilesParallel;
//# sourceMappingURL=parallel.d.ts.map