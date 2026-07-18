import { describe, it, expect } from 'vitest';
import { reverseCompareRoutes, scoreSpecCoverage, compareRoutes } from '../src/comparator';
import { Route, DocumentedRoute } from '../src/types';

/**
 * v1.0.0 tests for reverse mode (dead spec entries) + spec coverage scoring.
 */
describe('v1.0.0: Reverse mode — dead spec entries', () => {
  it('finds spec routes NOT in code (dead entries)', () => {
    const scanned: Route[] = [
      { method: 'GET', path: '/users', file: 'routes.js', line: 1, hasAuth: false },
      { method: 'POST', path: '/users', file: 'routes.js', line: 2, hasAuth: false },
    ];
    const documented: DocumentedRoute[] = [
      { method: 'GET', path: '/users' },
      { method: 'POST', path: '/users' },
      { method: 'DELETE', path: '/users/:id' },  // ← in spec but NOT in code
    ];

    const result = reverseCompareRoutes(scanned, documented);
    expect(result.stats.totalSpecRoutes).toBe(3);
    expect(result.stats.matchedInCode).toBe(2);
    expect(result.stats.deadEntries).toBe(1);
    expect(result.deadSpecEntries).toHaveLength(1);
    expect(result.deadSpecEntries[0].method).toBe('DELETE');
    expect(result.deadSpecEntries[0].path).toBe('/users/:id');
  });

  it('returns 0 dead entries when all spec routes exist in code', () => {
    const scanned: Route[] = [
      { method: 'GET', path: '/users', file: 'r.js', line: 1, hasAuth: false },
      { method: 'DELETE', path: '/users/:id', file: 'r.js', line: 2, hasAuth: false },
    ];
    const documented: DocumentedRoute[] = [
      { method: 'GET', path: '/users' },
      { method: 'DELETE', path: '/users/:id' },
    ];

    const result = reverseCompareRoutes(scanned, documented);
    expect(result.stats.deadEntries).toBe(0);
    expect(result.deadSpecEntries).toHaveLength(0);
  });

  it('handles empty spec (0 documented routes)', () => {
    const scanned: Route[] = [
      { method: 'GET', path: '/users', file: 'r.js', line: 1, hasAuth: false },
    ];
    const documented: DocumentedRoute[] = [];

    const result = reverseCompareRoutes(scanned, documented);
    expect(result.stats.totalSpecRoutes).toBe(0);
    expect(result.stats.deadEntries).toBe(0);
  });

  it('handles empty code (0 scanned routes)', () => {
    const scanned: Route[] = [];
    const documented: DocumentedRoute[] = [
      { method: 'GET', path: '/users' },
      { method: 'POST', path: '/users' },
    ];

    const result = reverseCompareRoutes(scanned, documented);
    expect(result.stats.totalSpecRoutes).toBe(2);
    expect(result.stats.deadEntries).toBe(2);
  });

  it('skips USE-method routes when matching', () => {
    const scanned: Route[] = [
      { method: 'GET', path: '/users', file: 'r.js', line: 1, hasAuth: false },
      { method: 'USE', path: '/api', file: 'r.js', line: 0, hasAuth: false },
    ];
    const documented: DocumentedRoute[] = [
      { method: 'GET', path: '/users' },
    ];

    const result = reverseCompareRoutes(scanned, documented);
    expect(result.stats.deadEntries).toBe(0);
  });

  it('detects typos in spec paths (path mismatch)', () => {
    const scanned: Route[] = [
      { method: 'GET', path: '/api/users', file: 'r.js', line: 1, hasAuth: false },
    ];
    const documented: DocumentedRoute[] = [
      { method: 'GET', path: '/api/users' },
      { method: 'GET', path: '/api/usrs' },  // ← typo
    ];

    const result = reverseCompareRoutes(scanned, documented);
    expect(result.stats.deadEntries).toBe(1);
    expect(result.deadSpecEntries[0].path).toBe('/api/usrs');
  });

  it('detects method mismatch (GET in spec, only POST in code)', () => {
    const scanned: Route[] = [
      { method: 'POST', path: '/users', file: 'r.js', line: 1, hasAuth: false },
    ];
    const documented: DocumentedRoute[] = [
      { method: 'GET', path: '/users' },    // ← wrong method
      { method: 'POST', path: '/users' },
    ];

    const result = reverseCompareRoutes(scanned, documented);
    expect(result.stats.deadEntries).toBe(1);
    expect(result.deadSpecEntries[0].method).toBe('GET');
  });
});

describe('v1.0.0: Spec coverage scoring', () => {
  it('scores a well-documented spec high', () => {
    const spec = {
      openapi: '3.0.3',
      paths: {
        '/users': {
          get: {
            description: 'List all users',
            parameters: [{ name: 'limit', in: 'query' }],
            responses: { '200': { schema: { type: 'array' } } },
            security: [{ bearerAuth: [] }],
          },
          post: {
            summary: 'Create a user',
            parameters: [{ name: 'body', in: 'body' }],
            responses: { '201': { schema: { type: 'object' } } },
            security: [{ bearerAuth: [] }],
          },
        },
      },
      components: { securitySchemes: { bearerAuth: { type: 'http' } } },
    };

    const coverage = scoreSpecCoverage(spec);
    expect(coverage.totalDocumented).toBe(2);
    expect(coverage.withDescription).toBe(2);
    expect(coverage.withParameters).toBe(2);
    expect(coverage.withResponses).toBe(2);
    expect(coverage.withSecurity).toBe(2);
    expect(coverage.score).toBe(100);
  });

  it('scores a poorly documented spec low', () => {
    const spec = {
      openapi: '3.0.3',
      paths: {
        '/users': {
          get: {},  // no description, no params, no responses, no security
        },
      },
    };

    const coverage = scoreSpecCoverage(spec);
    expect(coverage.totalDocumented).toBe(1);
    expect(coverage.withDescription).toBe(0);
    expect(coverage.withParameters).toBe(0);
    expect(coverage.withResponses).toBe(0);
    expect(coverage.withSecurity).toBe(0);
    expect(coverage.score).toBe(0);
  });

  it('scores a partially documented spec correctly', () => {
    const spec = {
      openapi: '3.0.3',
      paths: {
        '/users': {
          get: {
            summary: 'List users',
            responses: { '200': {} },
          },
          post: {
            description: 'Create user',
            parameters: [{ name: 'body', in: 'body' }],
            responses: { '201': { schema: {} } },
            security: [{ bearerAuth: [] }],
          },
        },
      },
      security: [{ bearerAuth: [] }],
    };

    const coverage = scoreSpecCoverage(spec);
    expect(coverage.totalDocumented).toBe(2);
    // GET: has summary (desc=yes), no params, has response, has global security
    // POST: has description (desc=yes), has params, has response, has security
    expect(coverage.withDescription).toBe(2);
    expect(coverage.withParameters).toBe(1);
    expect(coverage.withResponses).toBe(2);
    expect(coverage.withSecurity).toBe(2);
    // Score: desc 25 + params 12.5 + responses 25 + security 25 = 87.5 → 88
    expect(coverage.score).toBeGreaterThanOrEqual(85);
    expect(coverage.score).toBeLessThanOrEqual(90);
  });

  it('handles empty spec (no paths)', () => {
    const coverage = scoreSpecCoverage({ openapi: '3.0.3', paths: {} });
    expect(coverage.totalDocumented).toBe(0);
    expect(coverage.score).toBe(0);
  });

  it('handles missing paths entirely', () => {
    const coverage = scoreSpecCoverage({ openapi: '3.0.3' });
    expect(coverage.totalDocumented).toBe(0);
    expect(coverage.score).toBe(0);
  });

  it('handles null/undefined input', () => {
    expect(scoreSpecCoverage(null).score).toBe(0);
    expect(scoreSpecCoverage(undefined).score).toBe(0);
    expect(scoreSpecCoverage('not an object').score).toBe(0);
  });

  it('counts path-level description as fallback', () => {
    const spec = {
      paths: {
        '/users': {
          description: 'User endpoints',
          get: {
            responses: { '200': {} },
          },
        },
      },
    };

    const coverage = scoreSpecCoverage(spec);
    expect(coverage.withDescription).toBe(1);  // falls back to path-level
  });

  it('handles Swagger 2.0 format', () => {
    const spec = {
      swagger: '2.0',
      paths: {
        '/users': {
          get: {
            summary: 'List users',
            parameters: [{ name: 'limit', in: 'query' }],
            responses: { '200': { schema: { type: 'array' } } },
          },
        },
      },
    };

    const coverage = scoreSpecCoverage(spec);
    expect(coverage.totalDocumented).toBe(1);
    expect(coverage.withDescription).toBe(1);
    expect(coverage.withParameters).toBe(1);
    expect(coverage.withResponses).toBe(1);
  });
});
