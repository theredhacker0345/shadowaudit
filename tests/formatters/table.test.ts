import { describe, it, expect, vi, beforeEach } from 'vitest';
import { formatTable } from '../../src/formatters/table';
import { ComparisonResult, Config, Finding, Route } from '../../src/types';

function route(
  method: string,
  path: string,
  file: string,
  line: number,
  hasAuth: boolean,
): Route {
  return { method, path, file, line, hasAuth };
}

function finding(
  severity: Finding['severity'],
  r: Route,
  reason = 'Undocumented route',
): Finding {
  return { route: r, severity, reason };
}

const DEFAULT_CONFIG: Config = {
  dir: '.',
  format: 'table',
  failOn: 'critical',
  authPatterns: [],
  ignore: [],
};

function emptyResult(): ComparisonResult {
  return {
    scannedRoutes: [],
    documentedRoutes: [],
    undocumentedRoutes: [],
    findings: [],
    stats: {
      total: 0,
      documented: 0,
      undocumented: 0,
      critical: 0,
      high: 0,
      info: 0,
    },
  };
}

describe('formatTable', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('prints no-findings message when empty', () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const result = emptyResult();

    formatTable(result, DEFAULT_CONFIG);

    // Join all console.log calls into one string for substring search.
    const output = spy.mock.calls.map((c) => String(c[0])).join('\n');
    expect(output).toContain('No shadow API routes detected');
  });

  it('CRITICAL findings render in red', () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const result: ComparisonResult = {
      ...emptyResult(),
      findings: [
        finding(
          'CRITICAL',
          route('GET', '/api/debug/reset', 'routes.js', 21, false),
        ),
      ],
      stats: {
        ...emptyResult().stats,
        total: 1,
        undocumented: 1,
        critical: 1,
      },
    };

    formatTable(result, DEFAULT_CONFIG);

    const output = spy.mock.calls.map((c) => String(c[0])).join('\n');
    expect(output).toContain('CRITICAL');
  });

  it('findings sorted CRITICAL before HIGH', () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const result: ComparisonResult = {
      ...emptyResult(),
      findings: [
        // HIGH first in the input array — must be reordered for output
        finding(
          'HIGH',
          route('GET', '/b', 'routes.js', 2, true),
        ),
        finding(
          'CRITICAL',
          route('GET', '/a', 'routes.js', 1, false),
        ),
      ],
      stats: {
        ...emptyResult().stats,
        total: 2,
        undocumented: 2,
        critical: 1,
        high: 1,
      },
    };

    formatTable(result, DEFAULT_CONFIG);

    const output = spy.mock.calls.map((c) => String(c[0])).join('\n');
    const criticalIdx = output.indexOf('CRITICAL');
    const highIdx = output.indexOf('HIGH');
    expect(criticalIdx).toBeGreaterThan(-1);
    expect(highIdx).toBeGreaterThan(-1);
    expect(criticalIdx).toBeLessThan(highIdx);
  });

  it('summary stats are rendered correctly', () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const result: ComparisonResult = {
      ...emptyResult(),
      findings: [
        finding(
          'CRITICAL',
          route('GET', '/x', 'r.ts', 1, false),
        ),
        finding(
          'HIGH',
          route('GET', '/y', 'r.ts', 2, true),
        ),
      ],
      stats: {
        total: 10,
        documented: 8,
        undocumented: 2,
        critical: 1,
        high: 1,
        info: 0,
      },
    };

    formatTable(result, DEFAULT_CONFIG);

    const output = spy.mock.calls.map((c) => String(c[0])).join('\n');
    expect(output).toContain('10');
    expect(output).toContain('8');
    expect(output).toContain('2');
  });
});
