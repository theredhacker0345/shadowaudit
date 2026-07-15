import { describe, it, expect } from 'vitest';
import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';
import {
  readFilesParallel,
  normalizeConcurrency,
  DEFAULT_CONCURRENCY,
  MIN_CONCURRENCY,
  MAX_CONCURRENCY,
} from '../../src/scanners/utils/parallel';

/**
 * v0.7.0 tests for the parallel file-scanning helper.
 *
 * Critical properties to verify:
 *   1. Output order matches input order (determinism for --diff cache)
 *   2. Failed reads surface as { content: null } without aborting the batch
 *   3. Concurrency is clamped to [1, 64]
 *   4. normalizeConcurrency handles strings, NaN, infinity, negatives
 *   5. Concurrency=1 is identical to sequential (degenerate case)
 *   6. Many files actually complete (sanity check on batching math)
 */
describe('parallel scanner utils', () => {
  /**
   * Helper: write N temp files with deterministic content, return their paths.
   */
  function makeTempFiles(count: number): { dir: string; files: string[] } {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shadowaudit-parallel-'));
    const files: string[] = [];
    for (let i = 0; i < count; i++) {
      const p = path.join(dir, `file-${String(i).padStart(3, '0')}.ts`);
      // Content varies by index so we can verify ordering
      fs.writeFileSync(p, `// file ${i}\nexport const idx = ${i};\n`, 'utf-8');
      files.push(p);
    }
    return { dir, files };
  }

  describe('readFilesParallel', () => {
    it('preserves input order in output (determinism contract)', async () => {
      const { files } = makeTempFiles(20);
      // Shuffle the input order to make sure we don't accidentally pass
      // by reading in sorted order
      const shuffled = [...files].reverse();

      const results = await readFilesParallel(shuffled, 8);

      expect(results.length).toBe(shuffled.length);
      for (let i = 0; i < shuffled.length; i++) {
        expect(results[i].absPath).toBe(shuffled[i]);
        expect(results[i].content).not.toBeNull();
        // Verify the content matches the file we wrote
        const expectedIdx = files.length - 1 - i; // because we reversed
        expect(results[i].content).toContain(`// file ${expectedIdx}`);
      }
    });

    it('returns { content: null } for unreadable files without aborting the batch', async () => {
      const { files } = makeTempFiles(5);
      // Inject a non-existent path in the middle
      const mixed = [
        files[0],
        files[1],
        '/nonexistent/path/missing.ts',
        files[3],
        files[4],
      ];

      const results = await readFilesParallel(mixed, 2);

      expect(results.length).toBe(5);
      expect(results[0].content).not.toBeNull();
      expect(results[1].content).not.toBeNull();
      expect(results[2].content).toBeNull(); // failed read
      expect(results[2].absPath).toBe('/nonexistent/path/missing.ts');
      expect(results[3].content).not.toBeNull();
      expect(results[4].content).not.toBeNull();
    });

    it('handles empty input array', async () => {
      const results = await readFilesParallel([], 8);
      expect(results).toEqual([]);
    });

    it('handles single-file input', async () => {
      const { files } = makeTempFiles(1);
      const results = await readFilesParallel(files, 8);
      expect(results.length).toBe(1);
      expect(results[0].absPath).toBe(files[0]);
      expect(results[0].content).not.toBeNull();
    });

    it('concurrency=1 produces identical output to higher concurrency (degenerate case)', async () => {
      const { files } = makeTempFiles(10);

      const sequential = await readFilesParallel(files, 1);
      const parallel = await readFilesParallel(files, 8);

      expect(sequential.length).toBe(parallel.length);
      for (let i = 0; i < sequential.length; i++) {
        expect(sequential[i].absPath).toBe(parallel[i].absPath);
        expect(sequential[i].content).toBe(parallel[i].content);
      }
    });

    it('handles many files (batching math sanity)', async () => {
      // 25 files, concurrency=8 → 4 batches (8, 8, 8, 1)
      const { files } = makeTempFiles(25);
      const results = await readFilesParallel(files, 8);

      expect(results.length).toBe(25);
      // All should be readable
      for (const r of results) {
        expect(r.content).not.toBeNull();
      }
    });

    it('handles concurrency higher than file count', async () => {
      const { files } = makeTempFiles(3);
      const results = await readFilesParallel(files, 64);
      expect(results.length).toBe(3);
      for (const r of results) {
        expect(r.content).not.toBeNull();
      }
    });
  });

  describe('normalizeConcurrency', () => {
    it('returns default for undefined', () => {
      expect(normalizeConcurrency(undefined)).toBe(DEFAULT_CONCURRENCY);
    });

    it('returns default for null', () => {
      expect(normalizeConcurrency(null)).toBe(DEFAULT_CONCURRENCY);
    });

    it('returns default for NaN', () => {
      expect(normalizeConcurrency(NaN)).toBe(DEFAULT_CONCURRENCY);
    });

    it('returns default for non-numeric string', () => {
      expect(normalizeConcurrency('abc')).toBe(DEFAULT_CONCURRENCY);
    });

    it('parses integer strings', () => {
      expect(normalizeConcurrency('4')).toBe(4);
      expect(normalizeConcurrency('16')).toBe(16);
    });

    it('parses numeric values', () => {
      expect(normalizeConcurrency(4)).toBe(4);
      expect(normalizeConcurrency(16)).toBe(16);
    });

    it('floors fractional values', () => {
      expect(normalizeConcurrency(4.9)).toBe(4);
      expect(normalizeConcurrency('4.9')).toBe(4);
    });

    it('clamps to MIN_CONCURRENCY for values below 1', () => {
      expect(normalizeConcurrency(0)).toBe(MIN_CONCURRENCY);
      expect(normalizeConcurrency(-1)).toBe(MIN_CONCURRENCY);
      expect(normalizeConcurrency('-5')).toBe(MIN_CONCURRENCY);
    });

    it('clamps to MAX_CONCURRENCY for values above 64', () => {
      expect(normalizeConcurrency(65)).toBe(MAX_CONCURRENCY);
      expect(normalizeConcurrency(1000)).toBe(MAX_CONCURRENCY);
      expect(normalizeConcurrency('999')).toBe(MAX_CONCURRENCY);
    });

    it('accepts boundary values exactly', () => {
      expect(normalizeConcurrency(1)).toBe(1);
      expect(normalizeConcurrency(64)).toBe(64);
    });
  });

  describe('constants', () => {
    it('DEFAULT_CONCURRENCY is 8', () => {
      expect(DEFAULT_CONCURRENCY).toBe(8);
    });

    it('MIN_CONCURRENCY is 1', () => {
      expect(MIN_CONCURRENCY).toBe(1);
    });

    it('MAX_CONCURRENCY is 64', () => {
      expect(MAX_CONCURRENCY).toBe(64);
    });
  });
});
