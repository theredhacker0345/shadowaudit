import { describe, it, expect } from 'vitest';
import {
  loadBaseline,
  computeCheck,
  makeBaseline,
  Baseline,
} from '../src/check';
import { ComparisonResult, Finding, Route } from '../src/types';

function route(
  method: string,
  path: string,
  file: string,
  line: number,
  hasAuth = false,
): Route {
  return { method, path, file, line, hasAuth };
}

function finding(
  method: string,
  path: string,
  file: string,
  line: number,
  severity: Finding['severity'],
  reason: string,
  hasAuth = false,
): Finding {
  return { route: route(method, path, file, line, hasAuth), severity, reason };
}

function result(findings: Finding[]): ComparisonResult {
  return {
    scannedRoutes: findings.map((f) => f.route),
    documentedRoutes: [],
    undocumentedRoutes: findings.map((f) => f.route),
    findings,
    stats: {
      total: findings.length,
      documented: 0,
      undocumented: findings.length,
      critical: 0,
      high: 0,
      info: 0,
    },
  };
}

const adminDelete = finding(
  'POST',
  '/api/admin/delete',
  'src/routes/admin.ts',
  10,
  'CRITICAL',
  'unauthenticated destructive endpoint',
);
const debugRoute = finding(
  'GET',
  '/api/internal/debug',
  'src/routes/debug.ts',
  4,
  'HIGH',
  'undocumented internal route',
);

describe('check engine', () => {
  it('baseline round-trips through JSON with the documented format', () => {
    const baseline = makeBaseline(result([adminDelete, debugRoute]));

    const loaded = loadBaseline(JSON.stringify(baseline));

    expect(loaded.version).toBe(1);
    expect(typeof loaded.generatedAt).toBe('string');
    expect(loaded.findings).toHaveLength(2);
    expect(Object.keys(loaded.findings[0]).sort()).toEqual(
      ['file', 'fingerprint', 'method', 'owasp', 'path', 'severity'],
    );
    expect(loaded.findings[0].fingerprint).toMatch(/^[0-9a-f]{12}$/);

    const check = computeCheck(result([adminDelete, debugRoute]), loaded);
    expect(check.passed).toBe(true);
    expect(check.newFindings).toEqual([]);
    expect(check.legacyCount).toBe(2);
  });

  it('flags a finding that is absent from the baseline as new', () => {
    const baseline = loadBaseline(
      JSON.stringify(makeBaseline(result([adminDelete]))),
    );
    const fresh = finding(
      'DELETE',
      '/api/users/:id/export',
      'src/routes/users.ts',
      55,
      'CRITICAL',
      'unauthenticated destructive endpoint',
    );

    const check = computeCheck(result([adminDelete, fresh]), baseline);

    expect(check.passed).toBe(false);
    expect(check.newFindings).toHaveLength(1);
    expect(check.newFindings[0].route.path).toBe('/api/users/:id/export');
    expect(check.legacyCount).toBe(1);
  });

  it('does not flag findings already covered by the baseline', () => {
    const baseline = loadBaseline(
      JSON.stringify(makeBaseline(result([adminDelete, debugRoute]))),
    );

    const check = computeCheck(result([adminDelete, debugRoute]), baseline);

    expect(check.newFindings).toEqual([]);
    expect(check.legacyCount).toBe(2);
    expect(check.passed).toBe(true);
  });

  it('keeps a baselined finding old when it moves to a different line', () => {
    const baseline = loadBaseline(
      JSON.stringify(makeBaseline(result([adminDelete]))),
    );
    const moved = finding(
      'POST',
      '/api/admin/delete',
      'src/routes/admin.ts',
      412,
      'CRITICAL',
      'unauthenticated destructive endpoint',
    );

    const check = computeCheck(result([moved]), baseline);

    expect(check.passed).toBe(true);
    expect(check.newFindings).toEqual([]);
    expect(check.legacyCount).toBe(1);
  });

  it('severity escalation re-surfaces as new', () => {
    const info = finding('GET', '/x', 'a.ts', 1, 'INFO', 'shadow route');
    const high = finding('GET', '/x', 'a.ts', 1, 'HIGH', 'shadow route');
    const baseline = makeBaseline(result([info]));

    const check = computeCheck(result([high]), baseline);

    expect(check.newFindings).toHaveLength(1);
    expect(check.passed).toBe(false);
  });

  it('rejects a malformed baseline with a clear error', () => {
    expect(() => loadBaseline('{nope')).toThrow(/not valid JSON/i);
    expect(() => loadBaseline('[]')).toThrow(/expected an object/i);
    expect(() =>
      loadBaseline('{"version":2,"generatedAt":"2026-01-01T00:00:00Z","findings":[]}'),
    ).toThrow(/version/i);
    expect(() =>
      loadBaseline('{"version":1,"generatedAt":"2026-01-01T00:00:00Z"}'),
    ).toThrow(/"findings" must be an array/i);
    expect(() =>
      loadBaseline('{"version":1,"generatedAt":"2026-01-01T00:00:00Z","findings":[{"method":"GET"}]}'),
    ).toThrow(/findings\[0\]\.fingerprint/i);
    expect(() =>
      loadBaseline('{"version":1,"generatedAt":"2026-01-01T00:00:00Z","findings":[{"fingerprint":"abc","method":"GET","path":"/x","file":"a.ts","severity":"MEDIUM","owasp":null}]}'),
    ).toThrow(/findings\[0\]\.severity/i);
  });
});
