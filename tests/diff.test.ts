import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, existsSync, readFileSync } from 'fs';
import { tmpdir } from 'os';
import * as path from 'path';
import { loadCache, saveCache, computeDiff, ensureGitignore, CACHE_FILENAME, CACHE_VERSION, DiffCache } from '../src/diff';
import { Finding, Route } from '../src/types';

function route(method: string, rpath: string, file: string, line: number, hasAuth: boolean): Route {
  return { method, path: rpath, file, line, hasAuth };
}

function finding(severity: Finding['severity'], r: Route, reason = 'test'): Finding {
  return { route: r, severity, reason };
}

describe('diff cache', () => {
  const tmpDirs: string[] = [];

  afterEach(() => {
    while (tmpDirs.length > 0) {
      const dir = tmpDirs.pop()!;
      try { rmSync(dir, { recursive: true, force: true }); } catch {}
    }
  });

  function makeTmpDir(): string {
    const dir = mkdtempSync(path.join(tmpdir(), 'shadowaudit-diff-'));
    tmpDirs.push(dir);
    return dir;
  }

  it('loadCache returns null for missing file', () => {
    const result = loadCache('/nonexistent/cache.json');
    expect(result).toBeNull();
  });

  it('loadCache returns null for corrupted JSON (no crash)', () => {
    const dir = makeTmpDir();
    const cacheFile = path.join(dir, 'cache.json');
    writeFileSync(cacheFile, '{invalid json}}}');

    const result = loadCache(cacheFile);
    expect(result).toBeNull();
    // Corrupted file should be deleted
    expect(existsSync(cacheFile)).toBe(false);
  });

  it('saveCache writes correct schema', () => {
    const dir = makeTmpDir();
    const cacheFile = path.join(dir, 'cache.json');
    const findings: Finding[] = [
      finding('CRITICAL', route('GET', '/api/test', 'routes.js', 21, false)),
    ];

    saveCache(cacheFile, findings, { dir: './src', spec: './openapi.json', framework: 'express' });

    const content = JSON.parse(readFileSync(cacheFile, 'utf-8'));
    expect(content.version).toBe(CACHE_VERSION);
    expect(content.timestamp).toBeDefined();
    expect(content.scanMeta.dir).toBe('./src');
    expect(content.findings).toHaveLength(1);
    expect(content.findings[0].method).toBe('GET');
    expect(content.findings[0].path).toBe('/api/test');
    expect(content.findings[0].severity).toBe('CRITICAL');
  });

  it('computeDiff correctly identifies new/resolved/unchanged', () => {
    const current = [
      finding('CRITICAL', route('GET', '/a', 'f.ts', 1, false)),  // unchanged
      finding('HIGH', route('POST', '/b', 'f.ts', 2, true)),      // new
    ];
    const cached = [
      finding('CRITICAL', route('GET', '/a', 'f.ts', 1, false)),  // unchanged
      finding('HIGH', route('DELETE', '/c', 'f.ts', 3, true)),    // resolved
    ];

    const result = computeDiff(current, cached);

    expect(result.newFindings).toHaveLength(1);
    expect(result.newFindings[0].route.path).toBe('/b');
    expect(result.resolvedFindings).toHaveLength(1);
    expect(result.resolvedFindings[0].route.path).toBe('/c');
    expect(result.unchangedFindings).toHaveLength(1);
    expect(result.unchangedFindings[0].route.path).toBe('/a');
  });

  it('computeDiff: severity change on same route = new finding', () => {
    const current = [
      finding('CRITICAL', route('GET', '/x', 'f.ts', 1, false)),  // severity changed
    ];
    const cached = [
      finding('HIGH', route('GET', '/x', 'f.ts', 1, true)),  // was HIGH
    ];

    const result = computeDiff(current, cached);

    expect(result.newFindings).toHaveLength(1);
    expect(result.unchangedFindings).toHaveLength(0);
  });

  it('first run behavior (no cache) — loadCache returns null', () => {
    const dir = makeTmpDir();
    const cacheFile = path.join(dir, CACHE_FILENAME);

    const cache = loadCache(cacheFile);
    expect(cache).toBeNull();

    // After saving, cache should exist
    saveCache(cacheFile, [], { dir: './src', spec: './spec.json', framework: 'express' });
    expect(existsSync(cacheFile)).toBe(true);
  });

  it('cache version mismatch — different version treated as no cache', () => {
    const dir = makeTmpDir();
    const cacheFile = path.join(dir, 'cache.json');

    // Write a cache with old version
    const oldCache: DiffCache = {
      version: '0.5.0',
      timestamp: '2026-01-01T00:00:00.000Z',
      scanMeta: { dir: './src', spec: './openapi.json', framework: 'express' },
      findings: [],
    };
    writeFileSync(cacheFile, JSON.stringify(oldCache));

    // loadCache should still return the cache (version check is in index.ts, not loadCache)
    const result = loadCache(cacheFile);
    expect(result).not.toBeNull();
    expect(result!.version).toBe('0.5.0');
    // The version check happens in the calling code (index.ts)
  });

  it('different scan target — cache loads but caller should detect mismatch', () => {
    const dir = makeTmpDir();
    const cacheFile = path.join(dir, 'cache.json');

    saveCache(cacheFile, [], { dir: './old-src', spec: './old.json', framework: 'express' });

    const cache = loadCache(cacheFile);
    expect(cache).not.toBeNull();
    expect(cache!.scanMeta.dir).toBe('./old-src');
    // The scan target comparison happens in the calling code (index.ts)
  });
});
