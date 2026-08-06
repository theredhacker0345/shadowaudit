import { describe, it, expect } from 'vitest';
import { buildCommentBody } from '../../src/github/comment';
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

describe('buildCommentBody', () => {
  it('prints no-findings message when empty', () => {
    const result = emptyResult();

    const body = buildCommentBody(result);

    expect(body).toContain('No shadow API routes detected');
    expect(body).toContain('shadowaudit');
  });

  it('renders CRITICAL finding with correct icons and pipeline-fail warning', () => {
    const result: ComparisonResult = {
      ...emptyResult(),
      findings: [
        finding(
          'CRITICAL',
          route('GET', '/api/debug', 'routes.js', 21, false),
        ),
      ],
      stats: {
        total: 1,
        documented: 0,
        undocumented: 1,
        critical: 1,
        high: 0,
        info: 0,
      },
    };

    const body = buildCommentBody(result);

    expect(body).toContain('🔴 CRITICAL');
    expect(body).toContain('/api/debug');
    expect(body).toContain('❌');
    expect(body).toContain('Pipeline will fail');
  });

  it('renders HIGH finding with ✅ and NO pipeline-fail warning', () => {
    const result: ComparisonResult = {
      ...emptyResult(),
      findings: [
        finding('HIGH', route('POST', '/api/shadow', 'routes.js', 33, true)),
      ],
      stats: {
        total: 1,
        documented: 0,
        undocumented: 1,
        critical: 0,
        high: 1,
        info: 0,
      },
    };

    const body = buildCommentBody(result);

    expect(body).toContain('🟡 HIGH');
    expect(body).toContain('✅');
    expect(body).not.toContain('Pipeline will fail');
  });

  it('includes summary stats', () => {
    const result: ComparisonResult = {
      ...emptyResult(),
      findings: [
        finding('CRITICAL', route('GET', '/a', 'r.ts', 1, false)),
        finding('HIGH', route('POST', '/b', 'r.ts', 2, true)),
      ],
      stats: {
        total: 5,
        documented: 3,
        undocumented: 2,
        critical: 1,
        high: 1,
        info: 0,
      },
    };

    const body = buildCommentBody(result);

    expect(body).toContain('Total routes scanned: 5');
    expect(body).toContain('Documented: 3');
  });

  it('footer is always present', () => {
    const result = emptyResult();

    const body = buildCommentBody(result);

    expect(body).toContain('shadowaudit');
    expect(body).toContain('gitlab.com/theredhacker0345/shadowaudit');
  });
});
