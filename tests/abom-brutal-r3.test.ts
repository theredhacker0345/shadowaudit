import { describe, it, expect } from 'vitest';
import { generateABOM, calculateRiskScore, diffABOMs, formatABOMSummary } from '../src/abom';
import { Route, Finding } from '../src/types';

const BASE_OPTS = {
  framework: 'express',
  directory: './src',
  specFile: null as string | null,
  toolVersion: '1.4.0',
  documentedPaths: new Set<string>(),
};

describe('ABOM — BRUTAL QA Round 3 (v1.4.0)', () => {

  it('R3-A: maxRiskScore handles huge manifests without RangeError (FIXED)', () => {
    const SIZE = 100000;
    const routes: Route[] = [];
    for (let i = 0; i < SIZE; i++) {
      routes.push({
        method: 'GET',
        path: `/r${i}`,
        file: 'r.js',
        line: i,
        hasAuth: false,
      });
    }
    const manifest = generateABOM(routes, [], BASE_OPTS);
    expect(manifest.stats.totalRoutes).toBe(SIZE);
    expect(manifest.stats.maxRiskScore).toBeGreaterThanOrEqual(0);
  });

  it('R3-B: stats.criticalFindings consistent with filtered findings (FIXED)', () => {
    const useRoute: Route = {
      method: 'USE', path: '/mw', file: 'm.js', line: 1, hasAuth: false,
    };
    const finding: Finding = {
      route: useRoute, severity: 'CRITICAL', reason: 'no auth on middleware',
    };
    const m = generateABOM([useRoute], [finding], BASE_OPTS);
    expect(m.routes.length).toBe(0);
    expect(m.findings.length).toBe(0);
    expect(m.stats.criticalFindings).toBe(0);
  });

  it('R3-C: calculateRiskScore detects [id] bracket syntax (FIXED)', () => {
    const bracket: Route = {
      method: 'DELETE', path: '/admin/[id]', file: 'r.js', line: 1, hasAuth: false,
    };
    const colon: Route = {
      method: 'DELETE', path: '/admin/:id', file: 'r.js', line: 1, hasAuth: false,
    };
    const sBracket = calculateRiskScore(bracket, false);
    const sColon = calculateRiskScore(colon, false);
    expect(sBracket.factors).toContain('dynamic-param');
    expect(sColon.factors).toContain('dynamic-param');
    expect(sBracket.score).toBe(sColon.score);
  });

  it('R3-D: formatABOMSummary handles malformed stats without undefined (FIXED)', () => {
    const malformed: any = {
      schema: 'abom-1.0',
      generatedAt: '2024-01-01T00:00:00.000Z',
      tool: 'shadowaudit',
      toolVersion: '1.0.0',
      project: { name: 'p', framework: 'f', directory: '.', specFile: null },
      stats: {},
      routes: [],
      findings: [],
      signature: { algorithm: null, publicKey: null, signature: null, signedAt: null },
    };
    const summary = formatABOMSummary(malformed);
    const undefLines = summary.split('\n').filter((l) => l.includes('undefined'));
    expect(undefLines.length).toBe(0);
    expect(summary).toContain('Total routes:          0');
  });

  it('R3-E: formatABOMSummary sanitizes control chars in paths (FIXED)', () => {
    const evilRoute: Route = {
      method: 'GET',
      path: '/evil\nINJECTED_LINE',
      file: 'r.js',
      line: 1,
      hasAuth: false,
    };
    const m = generateABOM([evilRoute], [], BASE_OPTS);
    const summary = formatABOMSummary(m);
    const lines = summary.split('\n');
    const injectedLine = lines.find((l) => l.trim() === 'INJECTED_LINE');
    expect(injectedLine).toBeUndefined();
    const evilLine = lines.find((l) => l.includes('/evil'));
    expect(evilLine).toBeDefined();
  });
});
