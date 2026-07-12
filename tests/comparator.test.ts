import { describe, it, expect } from 'vitest';
import {
  compareRoutes,
  extractSpecPrefixes,
} from '../src/comparator';
import { Route } from '../src/types';

function route(
  method: string,
  path: string,
  file: string,
  line: number,
  hasAuth: boolean,
): Route {
  return { method, path, file, line, hasAuth };
}

describe('compareRoutes', () => {
  it('detects basic undocumented route', () => {
    const scannedRoutes = [
      route('GET', '/api/users', 'routes.ts', 1, false),
      route('POST', '/api/test-endpoint', 'routes.ts', 2, false),
    ];
    const documentedRoutes = [{ method: 'GET', path: '/api/users' }];

    const result = compareRoutes(scannedRoutes, documentedRoutes);

    expect(result.undocumentedRoutes).toHaveLength(1);
    expect(result.undocumentedRoutes[0].method).toBe('POST');
    expect(result.undocumentedRoutes[0].path).toBe('/api/test-endpoint');
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0].severity).toBe('CRITICAL');
  });

  it('path normalization bridges Express/OpenAPI gap', () => {
    const scannedRoutes = [route('GET', '/users/:id', 'r.ts', 1, false)];
    const documentedRoutes = [{ method: 'GET', path: '/users/{id}' }];

    const result = compareRoutes(scannedRoutes, documentedRoutes);

    expect(result.undocumentedRoutes).toHaveLength(0);
    expect(result.findings).toHaveLength(0);
  });

  it('basePath prepending works', () => {
    const scannedRoutes = [route('GET', '/api/orders', 'r.ts', 1, false)];
    const documentedRoutes = [{ method: 'GET', path: '/orders' }];

    const result = compareRoutes(scannedRoutes, documentedRoutes, {
      specBasePath: '/api',
    });

    expect(result.undocumentedRoutes).toHaveLength(0);
  });

  it('severity is CRITICAL when hasAuth false', () => {
    const scannedRoutes = [route('GET', '/shadow', 'r.ts', 1, false)];
    // Provide a documented route so the comparison runs (empty spec → 0
    // findings per BUG 5 fix).
    const documentedRoutes = [{ method: 'GET', path: '/documented' }];

    const result = compareRoutes(scannedRoutes, documentedRoutes);

    expect(result.findings).toHaveLength(1);
    expect(result.findings[0].severity).toBe('CRITICAL');
  });

  it('severity is HIGH when hasAuth true', () => {
    const scannedRoutes = [route('GET', '/shadow', 'r.ts', 1, true)];
    // Provide a documented route so the comparison runs.
    const documentedRoutes = [{ method: 'GET', path: '/documented' }];

    const result = compareRoutes(scannedRoutes, documentedRoutes);

    expect(result.findings).toHaveLength(1);
    expect(result.findings[0].severity).toBe('HIGH');
  });

  it('USE method routes are skipped', () => {
    const scannedRoutes = [
      route('USE', '/api', 'r.ts', 1, false),
      route('GET', '/api/users', 'r.ts', 2, false),
    ];
    const documentedRoutes = [{ method: 'GET', path: '/api/users' }];

    const result = compareRoutes(scannedRoutes, documentedRoutes);

    expect(result.undocumentedRoutes).toHaveLength(0);
    // USE is skipped entirely — excluded from total so the invariant
    // total === documented + undocumented holds for the user-facing summary.
    expect(result.stats.total).toBe(1);
    expect(result.stats.documented).toBe(1);
    expect(result.stats.undocumented).toBe(0);
  });

  it('stats are calculated correctly', () => {
    const scannedRoutes = [
      route('GET', '/documented', 'r.ts', 1, false),
      route('POST', '/shadow1', 'r.ts', 2, false),
      route('PUT', '/shadow2', 'r.ts', 3, true),
    ];
    const documentedRoutes = [{ method: 'GET', path: '/documented' }];

    const result = compareRoutes(scannedRoutes, documentedRoutes);

    expect(result.stats).toEqual({
      total: 3,
      documented: 1,
      undocumented: 2,
      critical: 1,
      high: 1,
      info: 0,
    });
  });
});

describe('extractSpecPrefixes', () => {
  it('handles Swagger basePath', () => {
    const spec = {
      swagger: '2.0',
      basePath: '/api/v1',
      paths: {},
    };

    const prefixes = extractSpecPrefixes(spec);

    expect(prefixes).toEqual({ basePath: '/api/v1' });
  });

  it('handles OpenAPI servers', () => {
    const spec = {
      openapi: '3.0.0',
      servers: [{ url: 'https://api.example.com/v2' }],
      paths: {},
    };

    const prefixes = extractSpecPrefixes(spec);

    expect(prefixes).toEqual({ serverPrefix: '/v2' });
  });

  it('ignores root server path', () => {
    const spec = {
      openapi: '3.0.0',
      servers: [{ url: 'https://api.example.com' }],
      paths: {},
    };

    const prefixes = extractSpecPrefixes(spec);

    expect(prefixes).toEqual({});
  });

  // ─── v0.5.1: Regression test for BUG 4 ───────────────────────────────

  it('empty spec paths:{} flags all routes as undocumented (BUG 4)', () => {
    const scannedRoutes = [
      route('GET', '/users', 'r.ts', 1, false),
      route('POST', '/users', 'r.ts', 2, false),
    ];
    // Empty paths = 0 documented routes, but spec WAS provided (hasSpec=true)
    const documentedRoutes: DocumentedRoute[] = [];

    const result = compareRoutes(scannedRoutes, documentedRoutes, {}, true);

    expect(result.undocumentedRoutes).toHaveLength(2);
    expect(result.findings).toHaveLength(2);
    expect(result.stats.undocumented).toBe(2);
    expect(result.stats.critical).toBe(2);
  });

  it('no spec provided (hasSpec=false) returns 0 findings (BUG 4 safety net)', () => {
    const scannedRoutes = [
      route('GET', '/users', 'r.ts', 1, false),
    ];

    // hasSpec=false → safety net fires
    const result = compareRoutes(scannedRoutes, [], {}, false);

    expect(result.undocumentedRoutes).toHaveLength(0);
    expect(result.findings).toHaveLength(0);
  });
});
