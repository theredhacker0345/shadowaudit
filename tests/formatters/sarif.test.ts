import { describe, it, expect } from 'vitest';
import { formatSarif } from '../../src/formatters/sarif';
import { formatJson } from '../../src/formatters/json';
import { ComparisonResult, Finding, Route } from '../../src/types';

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

describe('formatSarif', () => {
  it('valid SARIF structure', () => {
    const result: ComparisonResult = {
      ...emptyResult(),
      findings: [
        finding(
          'CRITICAL',
          route('GET', '/api/debug/reset', 'routes.js', 21, false),
        ),
      ],
    };

    const parsed = JSON.parse(formatSarif(result));

    expect(parsed.version).toBe('2.1.0');
    expect(parsed.runs[0].tool.driver.name).toBe('shadowaudit');
    expect(parsed.runs[0].results.length).toBe(1);
    expect(parsed.runs[0].results[0].ruleId).toBe('SHADOW001');
    expect(parsed.runs[0].results[0].level).toBe('error');
  });

  it('HIGH finding maps to SHADOW002', () => {
    const result: ComparisonResult = {
      ...emptyResult(),
      findings: [
        finding(
          'HIGH',
          route('GET', '/admin', 'routes.js', 5, true),
        ),
      ],
    };

    const parsed = JSON.parse(formatSarif(result));

    expect(parsed.runs[0].results[0].ruleId).toBe('SHADOW002');
    expect(parsed.runs[0].results[0].level).toBe('warning');
  });

  it('location contains correct file and line', () => {
    const result: ComparisonResult = {
      ...emptyResult(),
      findings: [
        finding(
          'CRITICAL',
          route('GET', '/x', 'src/routes.ts', 42, false),
        ),
      ],
    };

    const parsed = JSON.parse(formatSarif(result));
    const loc = parsed.runs[0].results[0].locations[0].physicalLocation;

    expect(loc.artifactLocation.uri).toBe('src/routes.ts');
    expect(loc.region.startLine).toBe(42);
  });

  it('empty findings produces empty results array', () => {
    const result = emptyResult();

    const parsed = JSON.parse(formatSarif(result));

    expect(parsed.runs[0].results.length).toBe(0);
  });

  it('formatJson produces valid JSON', () => {
    const result: ComparisonResult = {
      ...emptyResult(),
      findings: [
        finding(
          'CRITICAL',
          route('GET', '/a', 'r.ts', 1, false),
        ),
        finding(
          'HIGH',
          route('POST', '/b', 'r.ts', 2, true),
        ),
      ],
      documentedRoutes: [
        { method: 'GET', path: '/health' },
      ],
    };

    const parsed = JSON.parse(formatJson(result));

    expect(parsed.scanMeta.tool).toBe('shadowaudit');
    expect(parsed.findings.length).toBe(2);
    expect(typeof parsed.findings[0].severity).toBe('string');
    expect(Array.isArray(parsed.documentedRoutes)).toBe(true);
  });
});
