import { describe, it, expect } from 'vitest';
import { generateABOM, calculateRiskScore, diffABOMs, formatABOMSummary } from '../src/abom';
import { Route, Finding } from '../src/types';

const MOCK_ROUTES: Route[] = [
  { method: 'GET', path: '/api/users', file: 'routes.js', line: 10, hasAuth: true },
  { method: 'POST', path: '/api/users', file: 'routes.js', line: 15, hasAuth: true },
  { method: 'GET', path: '/api/users/:id', file: 'routes.js', line: 20, hasAuth: true },
  { method: 'GET', path: '/api/debug/reset', file: 'routes.js', line: 25, hasAuth: false },
  { method: 'DELETE', path: '/api/admin/purge', file: 'routes.js', line: 30, hasAuth: false },
  { method: 'GET', path: '/public/health', file: 'routes.js', line: 35, hasAuth: false },
];

const MOCK_FINDINGS: Finding[] = [
  {
    route: { method: 'GET', path: '/api/debug/reset', file: 'routes.js', line: 25, hasAuth: false },
    severity: 'CRITICAL',
    reason: 'Undocumented route with no authentication',
  },
  {
    route: { method: 'DELETE', path: '/api/admin/purge', file: 'routes.js', line: 30, hasAuth: false },
    severity: 'CRITICAL',
    reason: 'Undocumented route with no authentication',
  },
];

const DOCUMENTED_PATHS = new Set(['/api/users', '/api/users/{id}', '/public/health']);

describe('ABOM — API Bill of Materials', () => {

  describe('calculateRiskScore', () => {
    it('scores a documented, authenticated route low', () => {
      const route: Route = { method: 'GET', path: '/api/users', file: 'r.js', line: 1, hasAuth: true };
      const { score, factors } = calculateRiskScore(route, true);
      expect(score).toBe(0);
      expect(factors).toHaveLength(0);
    });

    it('scores an undocumented, unauthenticated route high', () => {
      const route: Route = { method: 'GET', path: '/api/debug/reset', file: 'r.js', line: 1, hasAuth: false };
      const { score, factors } = calculateRiskScore(route, false);
      expect(score).toBeGreaterThan(50);
      expect(factors).toContain('undocumented');
      expect(factors).toContain('no-auth');
      expect(factors).toContain('sensitive-path');
      expect(factors).toContain('undocumented-and-unauthenticated');
    });

    it('scores a DELETE route higher than GET', () => {
      const getRoute: Route = { method: 'GET', path: '/api/items', file: 'r.js', line: 1, hasAuth: false };
      const deleteRoute: Route = { method: 'DELETE', path: '/api/items', file: 'r.js', line: 1, hasAuth: false };
      const getScore = calculateRiskScore(getRoute, false).score;
      const deleteScore = calculateRiskScore(deleteRoute, false).score;
      expect(deleteScore).toBeGreaterThan(getScore);
      expect(deleteScore - getScore).toBe(10);
    });

    it('detects dynamic params (BOLA risk)', () => {
      const route: Route = { method: 'GET', path: '/api/users/:id', file: 'r.js', line: 1, hasAuth: true };
      const { factors } = calculateRiskScore(route, true);
      expect(factors).toContain('dynamic-param');
    });

    it('detects sensitive paths (admin, debug, internal)', () => {
      const admin: Route = { method: 'GET', path: '/admin/users', file: 'r.js', line: 1, hasAuth: true };
      const debug: Route = { method: 'GET', path: '/debug/heap', file: 'r.js', line: 1, hasAuth: true };
      const internal: Route = { method: 'GET', path: '/internal/config', file: 'r.js', line: 1, hasAuth: true };

      expect(calculateRiskScore(admin, true).factors).toContain('sensitive-path');
      expect(calculateRiskScore(debug, true).factors).toContain('sensitive-path');
      expect(calculateRiskScore(internal, true).factors).toContain('sensitive-path');
    });

    it('caps score at 100', () => {
      const route: Route = {
        method: 'DELETE',
        path: '/admin/debug/:id/reset',
        file: 'r.js',
        line: 1,
        hasAuth: false,
      };
      const { score } = calculateRiskScore(route, false);
      expect(score).toBeLessThanOrEqual(100);
    });
  });

  describe('generateABOM', () => {
    it('generates a valid ABOM manifest', () => {
      const manifest = generateABOM(MOCK_ROUTES, MOCK_FINDINGS, {
        framework: 'express',
        directory: './src',
        specFile: 'openapi.json',
        toolVersion: '1.2.0',
        documentedPaths: DOCUMENTED_PATHS,
      });

      expect(manifest.schema).toBe('abom-1.0');
      expect(manifest.tool).toBe('shadowaudit');
      expect(manifest.toolVersion).toBe('1.2.0');
      expect(manifest.project.framework).toBe('express');
      expect(manifest.project.name).toBe('src');
    });

    it('counts routes correctly', () => {
      const manifest = generateABOM(MOCK_ROUTES, MOCK_FINDINGS, {
        framework: 'express',
        directory: './src',
        specFile: 'openapi.json',
        toolVersion: '1.2.0',
        documentedPaths: DOCUMENTED_PATHS,
      });

      expect(manifest.stats.totalRoutes).toBe(6);
      expect(manifest.stats.documentedRoutes).toBe(4);
      expect(manifest.stats.undocumentedRoutes).toBe(2);
      expect(manifest.stats.routesWithAuth).toBe(3);
      expect(manifest.stats.routesWithoutAuth).toBe(3);
    });

    it('includes risk scores for each route', () => {
      const manifest = generateABOM(MOCK_ROUTES, MOCK_FINDINGS, {
        framework: 'express',
        directory: './src',
        specFile: 'openapi.json',
        toolVersion: '1.2.0',
        documentedPaths: DOCUMENTED_PATHS,
      });

      for (const route of manifest.routes) {
        expect(route.riskScore).toBeGreaterThanOrEqual(0);
        expect(route.riskScore).toBeLessThanOrEqual(100);
        expect(route.riskFactors).toBeDefined();
        expect(Array.isArray(route.riskFactors)).toBe(true);
      }
    });

    it('generates unique IDs for routes', () => {
      const manifest = generateABOM(MOCK_ROUTES, MOCK_FINDINGS, {
        framework: 'express',
        directory: './src',
        specFile: 'openapi.json',
        toolVersion: '1.2.0',
        documentedPaths: DOCUMENTED_PATHS,
      });

      const ids = manifest.routes.map((r) => r.id);
      const uniqueIds = new Set(ids);
      expect(uniqueIds.size).toBe(ids.length);
    });

    it('marks routes as documented/undocumented correctly', () => {
      const manifest = generateABOM(MOCK_ROUTES, MOCK_FINDINGS, {
        framework: 'express',
        directory: './src',
        specFile: 'openapi.json',
        toolVersion: '1.2.0',
        documentedPaths: DOCUMENTED_PATHS,
      });

      const usersRoute = manifest.routes.find((r) => r.path === '/api/users' && r.method === 'GET');
      const debugRoute = manifest.routes.find((r) => r.path === '/api/debug/reset');

      expect(usersRoute?.documented).toBe(true);
      expect(debugRoute?.documented).toBe(false);
    });

    it('calculates average and max risk scores', () => {
      const manifest = generateABOM(MOCK_ROUTES, MOCK_FINDINGS, {
        framework: 'express',
        directory: './src',
        specFile: 'openapi.json',
        toolVersion: '1.2.0',
        documentedPaths: DOCUMENTED_PATHS,
      });

      expect(manifest.stats.averageRiskScore).toBeGreaterThan(0);
      expect(manifest.stats.maxRiskScore).toBeGreaterThanOrEqual(manifest.stats.averageRiskScore);
    });

    it('includes findings with risk scores', () => {
      const manifest = generateABOM(MOCK_ROUTES, MOCK_FINDINGS, {
        framework: 'express',
        directory: './src',
        specFile: 'openapi.json',
        toolVersion: '1.2.0',
        documentedPaths: DOCUMENTED_PATHS,
      });

      expect(manifest.findings).toHaveLength(2);
      for (const f of manifest.findings) {
        expect(f.riskScore).toBeGreaterThan(0);
      }
    });

    it('has unsigned signature by default', () => {
      const manifest = generateABOM(MOCK_ROUTES, MOCK_FINDINGS, {
        framework: 'express',
        directory: './src',
        specFile: 'openapi.json',
        toolVersion: '1.2.0',
        documentedPaths: DOCUMENTED_PATHS,
      });

      expect(manifest.signature.algorithm).toBeNull();
      expect(manifest.signature.signature).toBeNull();
    });
  });

  describe('diffABOMs', () => {
    it('detects added routes', () => {
      const oldManifest = generateABOM(MOCK_ROUTES.slice(0, 5), [], {
        framework: 'express',
        directory: './src',
        specFile: null,
        toolVersion: '1.2.0',
        documentedPaths: new Set(),
      });

      const newManifest = generateABOM(MOCK_ROUTES, [], {
        framework: 'express',
        directory: './src',
        specFile: null,
        toolVersion: '1.2.0',
        documentedPaths: new Set(),
      });

      const diff = diffABOMs(oldManifest, newManifest);
      expect(diff.added).toHaveLength(1);
      expect(diff.added[0].path).toBe('/public/health');
    });

    it('detects removed routes', () => {
      const oldManifest = generateABOM(MOCK_ROUTES, [], {
        framework: 'express',
        directory: './src',
        specFile: null,
        toolVersion: '1.2.0',
        documentedPaths: new Set(),
      });

      const newManifest = generateABOM(MOCK_ROUTES.slice(0, 5), [], {
        framework: 'express',
        directory: './src',
        specFile: null,
        toolVersion: '1.2.0',
        documentedPaths: new Set(),
      });

      const diff = diffABOMs(oldManifest, newManifest);
      expect(diff.removed).toHaveLength(1);
      expect(diff.removed[0].path).toBe('/public/health');
    });

    it('detects auth changes', () => {
      const oldRoutes = MOCK_ROUTES.map((r) => ({ ...r }));
      const newRoutes = MOCK_ROUTES.map((r) => ({ ...r }));
      newRoutes[0].hasAuth = !newRoutes[0].hasAuth;

      const oldManifest = generateABOM(oldRoutes, [], {
        framework: 'express',
        directory: './src',
        specFile: null,
        toolVersion: '1.2.0',
        documentedPaths: new Set(),
      });

      const newManifest = generateABOM(newRoutes, [], {
        framework: 'express',
        directory: './src',
        specFile: null,
        toolVersion: '1.2.0',
        documentedPaths: new Set(),
      });

      const diff = diffABOMs(oldManifest, newManifest);
      expect(diff.authChanged.length).toBeGreaterThan(0);
    });

    it('detects risk score changes', () => {
      const oldRoutes: Route[] = [
        { method: 'GET', path: '/api/items', file: 'r.js', line: 1, hasAuth: true },
      ];
      const newRoutes: Route[] = [
        { method: 'GET', path: '/api/items', file: 'r.js', line: 1, hasAuth: false },
      ];

      const oldManifest = generateABOM(oldRoutes, [], {
        framework: 'express',
        directory: './src',
        specFile: null,
        toolVersion: '1.2.0',
        documentedPaths: new Set(),
      });

      const newManifest = generateABOM(newRoutes, [], {
        framework: 'express',
        directory: './src',
        specFile: null,
        toolVersion: '1.2.0',
        documentedPaths: new Set(),
      });

      const diff = diffABOMs(oldManifest, newManifest);
      expect(diff.riskIncreased.length).toBeGreaterThan(0);
      expect(diff.riskDecreased.length).toBe(0);
    });
  });

  describe('formatABOMSummary', () => {
    it('generates a readable summary', () => {
      const manifest = generateABOM(MOCK_ROUTES, MOCK_FINDINGS, {
        framework: 'express',
        directory: './src',
        specFile: 'openapi.json',
        toolVersion: '1.2.0',
        documentedPaths: DOCUMENTED_PATHS,
      });

      const summary = formatABOMSummary(manifest);

      expect(summary).toContain('API Bill of Materials');
      expect(summary).toContain('abom-1.0');
      expect(summary).toContain('ROUTE INVENTORY');
      expect(summary).toContain('RISK ASSESSMENT');
      expect(summary).toContain('Total routes:');
      expect(summary).toContain('Average risk score:');
    });

    it('includes high-risk routes in summary', () => {
      const manifest = generateABOM(MOCK_ROUTES, MOCK_FINDINGS, {
        framework: 'express',
        directory: './src',
        specFile: 'openapi.json',
        toolVersion: '1.2.0',
        documentedPaths: DOCUMENTED_PATHS,
      });

      const summary = formatABOMSummary(manifest);

      expect(summary).toContain('HIGHEST-RISK ROUTES');
      expect(summary).toContain('/api/debug/reset');
      expect(summary).toContain('/api/admin/purge');
    });
  });
});
