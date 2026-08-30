import { describe, it, expect } from 'vitest';
import { generateABOM, calculateRiskScore, diffABOMs } from '../src/abom';
import { Route } from '../src/types';
import { execSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const BASE_OPTS = {
  framework: 'express',
  directory: './src',
  specFile: null as string | null,
  toolVersion: '1.4.0',
  documentedPaths: new Set<string>(),
};

const CLI = `node "${path.resolve(__dirname, '../dist/index.js')}"`;

function tmpFile(content: string): string {
  const f = path.join(os.tmpdir(), `abom-test-${Date.now()}-${Math.random().toString(36).slice(2)}.json`);
  fs.writeFileSync(f, content);
  return f;
}

describe('ABOM — BRUTAL QA Round 1 (v1.4.0)', () => {

  describe('Trailing Slash Normalization Edge Cases', () => {

    it('T1: GET / and GET "" both normalize to empty — dedup collision', () => {
      const routes: Route[] = [
        { method: 'GET', path: '/', file: 'root.js', line: 1, hasAuth: true },
        { method: 'GET', path: '', file: 'empty.js', line: 2, hasAuth: false },
      ];
      const manifest = generateABOM(routes, [], BASE_OPTS);
      expect(manifest.routes.length).toBe(1);
      expect(manifest.routes[0].file).toBe('root.js');
      expect(manifest.routes[0].hasAuth).toBe(true);
    });

    it('T2: GET /// and GET / normalize to the same empty string', () => {
      const routes: Route[] = [
        { method: 'GET', path: '///', file: 'a.js', line: 1, hasAuth: true },
        { method: 'GET', path: '/', file: 'b.js', line: 2, hasAuth: true },
      ];
      const manifest = generateABOM(routes, [], BASE_OPTS);
      expect(manifest.routes.length).toBe(1);
      expect(manifest.routes[0].file).toBe('a.js');
    });

    it('T3: internal // not collapsed — route falsely flagged undocumented (KNOWN LIMITATION)', () => {
      const route: Route = { method: 'GET', path: '/users//posts', file: 'r.js', line: 1, hasAuth: true };
      const manifest = generateABOM([route], [], {
        ...BASE_OPTS,
        documentedPaths: new Set(['/users/posts']),
      });
      expect(manifest.routes[0].documented).toBe(false);
    });

    it('T4: ABOMRoute.path keeps trailing slash even though dedup normalized it', () => {
      const route: Route = { method: 'GET', path: '/users/', file: 'r.js', line: 1, hasAuth: true };
      const manifest = generateABOM([route], [], {
        ...BASE_OPTS,
        documentedPaths: new Set(['/users']),
      });
      expect(manifest.routes[0].documented).toBe(true);
      expect(manifest.routes[0].path).toBe('/users/');
    });
  });

  describe('Deduplication Edge Cases', () => {

    it('T5: first-wins dedup now keeps the most secure route (FIXED — hasAuth:true wins)', () => {
      const routes: Route[] = [
        { method: 'GET', path: '/api/users', file: 'vuln.js', line: 1, hasAuth: false },
        { method: 'GET', path: '/api/users', file: 'real.js', line: 2, hasAuth: true },
      ];
      const manifest = generateABOM(routes, [], BASE_OPTS);
      expect(manifest.routes.length).toBe(1);
      expect(manifest.routes[0].hasAuth).toBe(true);
      expect(manifest.routes[0].file).toBe('real.js');
    });

    it('T6: lowercase "get" dedupes against "GET" but stores lowercase method', () => {
      const routes: Route[] = [
        { method: 'get', path: '/users', file: 'a.js', line: 1, hasAuth: true },
        { method: 'GET', path: '/users', file: 'b.js', line: 2, hasAuth: true },
      ];
      const manifest = generateABOM(routes, [], BASE_OPTS);
      expect(manifest.routes.length).toBe(1);
      expect(manifest.routes[0].method).toBe('get');
    });

    it('T7: /Users and /users are NOT deduped (case-sensitivity preserved)', () => {
      const routes: Route[] = [
        { method: 'GET', path: '/Users', file: 'a.js', line: 1, hasAuth: true },
        { method: 'GET', path: '/users', file: 'b.js', line: 2, hasAuth: true },
      ];
      const manifest = generateABOM(routes, [], BASE_OPTS);
      expect(manifest.routes.length).toBe(2);
    });

    it('T8: trailing-slash vs non-trailing dedup drops second route file:line', () => {
      const routes: Route[] = [
        { method: 'GET', path: '/users/', file: 'legacy.js', line: 99, hasAuth: true },
        { method: 'GET', path: '/users', file: 'current.js', line: 5, hasAuth: true },
      ];
      const manifest = generateABOM(routes, [], BASE_OPTS);
      expect(manifest.routes.length).toBe(1);
      expect(manifest.routes[0].file).toBe('legacy.js');
      expect(manifest.routes[0].line).toBe(99);
    });
  });

  describe('Moved Detection Edge Cases', () => {

    it('T9: moved fires when ONLY the line number changes (same file)', () => {
      const oldRoute: Route = { method: 'GET', path: '/api/users', file: 'r.js', line: 10, hasAuth: true };
      const newRoute: Route = { method: 'GET', path: '/api/users', file: 'r.js', line: 25, hasAuth: true };
      const oldM = generateABOM([oldRoute], [], BASE_OPTS);
      const newM = generateABOM([newRoute], [], BASE_OPTS);
      const diff = diffABOMs(oldM, newM);
      expect(diff.moved.length).toBe(1);
      expect(diff.moved[0].oldFile).toBe('r.js');
      expect(diff.moved[0].newFile).toBe('r.js');
      expect(diff.moved[0].oldLine).toBe(10);
      expect(diff.moved[0].newLine).toBe(25);
    });

    it('T10: moved AND authChanged fire independently — route in BOTH arrays', () => {
      const oldRoute: Route = { method: 'GET', path: '/api/users', file: 'old.js', line: 10, hasAuth: false };
      const newRoute: Route = { method: 'GET', path: '/api/users', file: 'new.js', line: 50, hasAuth: true };
      const oldM = generateABOM([oldRoute], [], BASE_OPTS);
      const newM = generateABOM([newRoute], [], BASE_OPTS);
      const diff = diffABOMs(oldM, newM);
      expect(diff.moved.length).toBe(1);
      expect(diff.authChanged.length).toBe(1);
    });

    it('T11: moved AND riskIncreased AND authChanged all fire for same route', () => {
      const oldRoute: Route = { method: 'GET', path: '/api/users', file: 'old.js', line: 10, hasAuth: true };
      const newRoute: Route = { method: 'GET', path: '/api/users', file: 'new.js', line: 50, hasAuth: false };
      const oldM = generateABOM([oldRoute], [], { ...BASE_OPTS, documentedPaths: new Set(['/api/users']) });
      const newM = generateABOM([newRoute], [], { ...BASE_OPTS, documentedPaths: new Set() });
      const diff = diffABOMs(oldM, newM);
      expect(diff.moved.length).toBe(1);
      expect(diff.riskIncreased.length).toBe(1);
      expect(diff.authChanged.length).toBe(1);
    });

    it('T12: diffABOMs normalizes paths — /users/ vs /users is NOT spurious add+remove (FIXED)', () => {
      const oldM = generateABOM(
        [{ method: 'GET', path: '/users/', file: 'r.js', line: 1, hasAuth: true }],
        [], BASE_OPTS,
      );
      const newM = generateABOM(
        [{ method: 'GET', path: '/users', file: 'r.js', line: 1, hasAuth: true }],
        [], BASE_OPTS,
      );
      const diff = diffABOMs(oldM, newM);
      expect(diff.added.length).toBe(0);
      expect(diff.removed.length).toBe(0);
      expect(diff.moved.length).toBe(0);
    });
  });

  describe('--abom-diff CLI Edge Cases', () => {

    it('T13: --abom-diff with routes:null → exit 2 (caught error)', () => {
      const goodFile = tmpFile(JSON.stringify(generateABOM([], [], BASE_OPTS)));
      const nullFile = tmpFile(JSON.stringify({ schema: 'abom-1.0', routes: null, stats: {} }));
      try {
        const result = execSync(`${CLI} --abom-diff ${nullFile},${goodFile}`, {
          encoding: 'utf-8',
          stdio: 'pipe',
          timeout: 10000,
        });
        expect(result).toContain('Failed to parse');
      } catch (e: any) {
        expect(e.status).toBe(2);
      }
      fs.unlinkSync(goodFile);
      fs.unlinkSync(nullFile);
    });

    it('T14: --abom-diff with two empty manifests → "No changes detected"', () => {
      const emptyManifest = JSON.stringify(generateABOM([], [], BASE_OPTS));
      const fileA = tmpFile(emptyManifest);
      const fileB = tmpFile(emptyManifest);
      try {
        const result = execSync(`${CLI} --abom-diff ${fileA},${fileB}`, {
          encoding: 'utf-8',
          stdio: 'pipe',
          timeout: 10000,
        });
        expect(result).toContain('No changes detected');
      } catch (e: any) {
        expect(e.stdout || e.stderr).toContain('No changes detected');
      }
      fs.unlinkSync(fileA);
      fs.unlinkSync(fileB);
    });

    it('T15: --abom-diff rejects 1 file and 3 files, accepts 2 files', () => {
      const f = tmpFile(JSON.stringify(generateABOM([], [], BASE_OPTS)));
      try {
        // 1 file → exit 2
        try {
          execSync(`${CLI} --abom-diff ${f}`, { encoding: 'utf-8', stdio: 'pipe', timeout: 10000 });
          expect(true).toBe(false);
        } catch (e: any) {
          expect(e.status).toBe(2);
        }

        // 3 files → exit 2
        try {
          execSync(`${CLI} --abom-diff ${f},${f},${f}`, { encoding: 'utf-8', stdio: 'pipe', timeout: 10000 });
          expect(true).toBe(false);
        } catch (e: any) {
          expect(e.status).toBe(2);
        }

        // 2 files (valid) → exit 0
        const result = execSync(`${CLI} --abom-diff ${f},${f}`, { encoding: 'utf-8', stdio: 'pipe', timeout: 10000 });
        expect(result).toContain('No changes detected');
      } finally {
        fs.unlinkSync(f);
      }
    });
  });
});
