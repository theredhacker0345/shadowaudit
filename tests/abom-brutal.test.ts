import { describe, it, expect } from 'vitest';
import { generateABOM, calculateRiskScore, diffABOMs, signABOM, verifyABOM } from '../src/abom';
import { Route, Finding } from '../src/types';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const MOCK_ROUTES: Route[] = [
  { method: 'GET', path: '/api/users', file: 'routes.js', line: 10, hasAuth: true },
  { method: 'POST', path: '/api/users', file: 'routes.js', line: 15, hasAuth: true },
  { method: 'GET', path: '/api/users/:id', file: 'routes.js', line: 20, hasAuth: true },
  { method: 'GET', path: '/api/debug/reset', file: 'routes.js', line: 25, hasAuth: false },
  { method: 'DELETE', path: '/api/admin/purge', file: 'routes.js', line: 30, hasAuth: false },
  { method: 'GET', path: '/public/health', file: 'routes.js', line: 35, hasAuth: false },
];

const BASE_OPTS = {
  framework: 'express',
  directory: './src',
  specFile: null as string | null,
  toolVersion: '1.2.0',
  documentedPaths: new Set<string>(),
};

function genKey(type: 'ed25519' | 'rsa' = 'ed25519'): string {
  const { privateKey } = crypto.generateKeyPairSync(type, type === 'rsa' ? { modulusLength: 2048 } : {});
  const keyPath = path.join(os.tmpdir(), `abom-test-${Date.now()}-${Math.random().toString(36).slice(2)}.pem`);
  fs.writeFileSync(keyPath, privateKey.export({ type: 'pkcs8', format: 'pem' }));
  return keyPath;
}

describe('ABOM — BRUTAL adversarial tests', () => {

  describe('Risk Score Edge Cases', () => {

    it('W2: substring false positives on benign paths (FIXED — now uses word boundaries)', () => {
      const benignPaths = ['/latest', '/devices', '/templates', '/contest', '/attempt', '/preset', '/deviation', '/attestation'];
      for (const p of benignPaths) {
        const route: Route = { method: 'GET', path: p, file: 'r.js', line: 1, hasAuth: true };
        const { factors } = calculateRiskScore(route, true);
        expect(factors).not.toContain('sensitive-path');
      }
    });

    it('W3: exact maximum score is exactly 100', () => {
      const route: Route = {
        method: 'DELETE',
        path: '/admin/debug/:id/reset',
        file: 'r.js', line: 1, hasAuth: false,
      };
      const { score, factors } = calculateRiskScore(route, false);
      expect(score).toBe(100);
      expect(factors).toHaveLength(6);
      expect(factors).toContain('undocumented');
      expect(factors).toContain('no-auth');
      expect(factors).toContain('dynamic-param');
      expect(factors).toContain('sensitive-path');
      expect(factors).toContain('destructive-method');
      expect(factors).toContain('undocumented-and-unauthenticated');
    });

    it('W4: lowercase method "delete" DOES trigger destructive-method (FIXED — now case-insensitive)', () => {
      const lower: Route = { method: 'delete', path: '/api/items', file: 'r.js', line: 1, hasAuth: false };
      const upper: Route = { method: 'DELETE', path: '/api/items', file: 'r.js', line: 1, hasAuth: false };
      const lowerResult = calculateRiskScore(lower, false);
      const upperResult = calculateRiskScore(upper, false);
      expect(lowerResult.score).toBe(upperResult.score);
      expect(lowerResult.factors).toContain('destructive-method');
    });

    it('W5: empty path produces valid score without crashing', () => {
      const route: Route = { method: 'GET', path: '', file: 'r.js', line: 1, hasAuth: false };
      const { score, factors } = calculateRiskScore(route, false);
      expect(score).toBe(65);
      expect(factors).toContain('undocumented');
      expect(factors).toContain('no-auth');
      expect(factors).not.toContain('dynamic-param');
      expect(factors).not.toContain('sensitive-path');
    });

    it('W6: bare delimiters (:/, {}, <>) do NOT trigger dynamic-param', () => {
      const edgePaths = ['/users/:/posts', '/users/{}/posts', '/users/<>/posts'];
      for (const p of edgePaths) {
        const route: Route = { method: 'GET', path: p, file: 'r.js', line: 1, hasAuth: true };
        const { score, factors } = calculateRiskScore(route, true);
        expect(factors).not.toContain('dynamic-param');
        expect(score).toBe(0);
      }
    });

    it('W7: very long path (10000 segments) scored without timeout', () => {
      const longPath = '/' + 'a/'.repeat(10000);
      const route: Route = { method: 'GET', path: longPath, file: 'r.js', line: 1, hasAuth: true };
      const start = Date.now();
      const { score } = calculateRiskScore(route, true);
      const elapsed = Date.now() - start;
      expect(score).toBe(0);
      expect(elapsed).toBeLessThan(500);
    });
  });

  describe('Path Normalization Edge Cases', () => {

    it('W8: <int:id> normalizes to {id} correctly (FIXED — reordered regex)', () => {
      const route: Route = { method: 'GET', path: '/users/<int:id>', file: 'r.js', line: 1, hasAuth: true };
      const manifest = generateABOM([route], [], {
        ...BASE_OPTS,
        documentedPaths: new Set(['/users/{id}']),
      });
      expect(manifest.routes[0].documented).toBe(true);
    });

    it('W9: trailing slash now matches non-slash spec path (FIXED)', () => {
      const route: Route = { method: 'GET', path: '/users/', file: 'r.js', line: 1, hasAuth: true };
      const manifest = generateABOM([route], [], {
        ...BASE_OPTS,
        documentedPaths: new Set(['/users']),
      });
      expect(manifest.routes[0].documented).toBe(true);
    });

    it('W10: nested params /:a/:b/:c all normalize correctly', () => {
      const route: Route = {
        method: 'GET',
        path: '/users/:userId/posts/:postId/comments/:commentId',
        file: 'r.js', line: 1, hasAuth: true,
      };
      const manifest = generateABOM([route], [], {
        ...BASE_OPTS,
        documentedPaths: new Set(['/users/{userId}/posts/{postId}/comments/{commentId}']),
      });
      expect(manifest.routes[0].documented).toBe(true);
      expect(manifest.routes[0].riskFactors).not.toContain('undocumented');
    });
  });

  describe('ABOM Generation Edge Cases', () => {

    it('W11: empty routes array produces valid manifest (no NaN, no -Infinity)', () => {
      const manifest = generateABOM([], [], BASE_OPTS);
      expect(manifest.stats.totalRoutes).toBe(0);
      expect(manifest.stats.averageRiskScore).toBe(0);
      expect(manifest.stats.maxRiskScore).toBe(0);
      expect(manifest.routes.length).toBe(0);
      expect(manifest.findings.length).toBe(0);
      expect(manifest.schema).toBe('abom-1.0');
    });

    it('W12: duplicate routes are now deduplicated (FIXED)', () => {
      const dup: Route = { method: 'GET', path: '/api/users', file: 'r.js', line: 10, hasAuth: true };
      const manifest = generateABOM([dup, { ...dup }], [], BASE_OPTS);
      expect(manifest.routes.length).toBe(1);
      expect(manifest.stats.totalRoutes).toBe(1);
    });

    it('W13: lowercase "use" method IS filtered (FIXED — now case-insensitive)', () => {
      const routes: Route[] = [
        { method: 'USE', path: '/api/mw1', file: 'r.js', line: 1, hasAuth: true },
        { method: 'use', path: '/api/mw2', file: 'r.js', line: 2, hasAuth: true },
      ];
      const manifest = generateABOM(routes, [], BASE_OPTS);
      expect(manifest.routes.length).toBe(0);
    });

    it('W14: findings now use correct documented status (FIXED — no longer hardcoded false)', () => {
      const route: Route = { method: 'GET', path: '/api/users', file: 'r.js', line: 1, hasAuth: true };
      const finding: Finding = { route, severity: 'INFO', reason: 'monitoring' };
      const manifest = generateABOM([route], [finding], {
        ...BASE_OPTS,
        documentedPaths: new Set(['/api/users']),
      });
      expect(manifest.routes[0].documented).toBe(true);
      expect(manifest.routes[0].riskScore).toBe(0);
      expect(manifest.findings[0].riskScore).toBe(0);
    });
  });

  describe('ABOM Diff Edge Cases', () => {

    it('W15: file path/line changes ARE now detected by diff (FIXED — moved tracking)', () => {
      const oldRoute: Route = { method: 'GET', path: '/api/users', file: 'old.js', line: 10, hasAuth: true };
      const newRoute: Route = { method: 'GET', path: '/api/users', file: 'new.js', line: 50, hasAuth: true };
      const oldM = generateABOM([oldRoute], [], BASE_OPTS);
      const newM = generateABOM([newRoute], [], BASE_OPTS);
      const diff = diffABOMs(oldM, newM);
      expect(diff.added.length).toBe(0);
      expect(diff.removed.length).toBe(0);
      expect(diff.moved.length).toBe(1);
      expect(diff.moved[0].oldFile).toBe('old.js');
      expect(diff.moved[0].newFile).toBe('new.js');
      expect(diff.moved[0].oldLine).toBe(10);
      expect(diff.moved[0].newLine).toBe(50);
    });

    it('W16: duplicate routes deduplicated before diff (FIXED)', () => {
      const oldRoutes: Route[] = [
        { method: 'GET', path: '/api/users', file: 'r.js', line: 10, hasAuth: true },
        { method: 'GET', path: '/api/users', file: 'r.js', line: 20, hasAuth: false },
      ];
      const newRoutes: Route[] = [
        { method: 'GET', path: '/api/users', file: 'r.js', line: 10, hasAuth: true },
      ];
      const oldM = generateABOM(oldRoutes, [], BASE_OPTS);
      const newM = generateABOM(newRoutes, [], BASE_OPTS);
      const diff = diffABOMs(oldM, newM);
      expect(diff.authChanged.length).toBe(0);
    });

    it('W17: identical manifests produce completely empty diff', () => {
      const manifest = generateABOM(MOCK_ROUTES, [], {
        ...BASE_OPTS,
        documentedPaths: new Set(['/api/users']),
      });
      const diff = diffABOMs(manifest, manifest);
      expect(diff.added.length).toBe(0);
      expect(diff.removed.length).toBe(0);
      expect(diff.authChanged.length).toBe(0);
      expect(diff.riskIncreased.length).toBe(0);
      expect(diff.riskDecreased.length).toBe(0);
    });
  });

  describe('Signing Edge Cases', () => {

    it('W18: sign with RSA key — either fails silently or signs with RSA algorithm', () => {
      const rsaKeyPath = genKey('rsa');
      const manifest = generateABOM(MOCK_ROUTES, [], BASE_OPTS);
      const signed = signABOM(manifest, rsaKeyPath);
      // RSA with null algorithm may succeed or fail depending on Node version
      // The key requirement: if it signs, verification works; if it fails, manifest is unsigned
      if (signed.signature.signature) {
        const verified = verifyABOM(signed);
        expect(verified).toBe(true);
      } else {
        expect(signed.signature.algorithm).toBeNull();
        expect(signed.signature.signature).toBeNull();
      }
      fs.unlinkSync(rsaKeyPath);
    });

    it('W19: tampered route path fails signature verification', () => {
      const keyPath = genKey('ed25519');
      let manifest = generateABOM(MOCK_ROUTES, [], BASE_OPTS);
      manifest = signABOM(manifest, keyPath);
      const verifiedBefore = verifyABOM(manifest);
      expect(verifiedBefore).toBe(true);
      manifest.routes[0].path = '/api/ADMIN-EVIL';
      const verifiedAfter = verifyABOM(manifest);
      expect(verifiedAfter).toBe(false);
      fs.unlinkSync(keyPath);
    });

    it('W20: tampered signedAt fails verification (FIXED — signedAt now in payload)', () => {
      const keyPath = genKey('ed25519');
      let manifest = generateABOM(MOCK_ROUTES, [], BASE_OPTS);
      manifest = signABOM(manifest, keyPath);
      const originalSignedAt = manifest.signature.signedAt;
      manifest.signature.signedAt = new Date('2019-01-01T00:00:00Z').toISOString();
      const verified = verifyABOM(manifest);
      expect(verified).toBe(false);
      expect(manifest.signature.signedAt).not.toBe(originalSignedAt);
      fs.unlinkSync(keyPath);
    });
  });
});
