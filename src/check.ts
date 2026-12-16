import { createHash } from 'node:crypto';
import { ComparisonResult, Finding } from './types';
import { mapFindingToOwasp } from './utils/owasp';

/**
 * CI gate engine for `shadowaudit check`.
 *
 * The gate fails only on NEW findings: findings whose fingerprint is absent
 * from the checked-in baseline. Pre-existing findings stay green so the gate
 * can be adopted on a legacy codebase without fixing all historical debt
 * first. Everything here is pure and JSON-serializable; file I/O and CLI
 * wiring live in the caller.
 */

export interface BaselineEntry {
  fingerprint: string;
  method: string;
  path: string;
  file: string;
  severity: Finding['severity'];
  owasp: string | null;
}

export interface Baseline {
  version: 1;
  generatedAt: string;
  findings: BaselineEntry[];
}

export interface CheckResult {
  newFindings: Finding[];
  legacyCount: number;
  passed: boolean;
}

// The fingerprint deliberately excludes the line number: an edit that shifts a
// route down its file must not turn a baselined finding into a "new" one, or
// the gate would fail on unrelated refactors. method + path + file + owasp +
// severity identify the finding; severity is in the hash so an INFO finding
// that escalates to HIGH re-surfaces as new instead of staying accepted.
function findingParts(finding: Finding): { method: string; path: string; file: string; owasp: string | null; severity: Finding['severity'] } {
  const category = mapFindingToOwasp(
    finding.severity,
    finding.reason,
    finding.route.method,
    finding.route.path,
    finding.route.hasAuth,
  );
  return {
    method: finding.route.method.toUpperCase(),
    path: finding.route.path,
    file: finding.route.file,
    owasp: category ? category.id : null,
    severity: finding.severity,
  };
}

function fingerprintOf(method: string, path: string, file: string, owasp: string | null, severity: Finding['severity']): string {
  // Hashing the JSON array keeps the input unambiguous without a separator a
  // path could collide with.
  return createHash('sha256')
    .update(JSON.stringify([method, path, file, owasp, severity]))
    .digest('hex')
    .slice(0, 12);
}

export function fingerprintFinding(finding: Finding): string {
  const parts = findingParts(finding);
  return fingerprintOf(parts.method, parts.path, parts.file, parts.owasp, parts.severity);
}

export function makeBaseline(result: ComparisonResult): Baseline {
  return {
    version: 1,
    generatedAt: new Date().toISOString(),
    findings: result.findings.map((finding) => {
      const parts = findingParts(finding);
      return {
        fingerprint: fingerprintOf(parts.method, parts.path, parts.file, parts.owasp, parts.severity),
        method: parts.method,
        path: parts.path,
        file: parts.file,
        severity: finding.severity,
        owasp: parts.owasp,
      };
    }),
  };
}

const SEVERITIES: Finding['severity'][] = ['CRITICAL', 'HIGH', 'INFO'];

export function loadBaseline(jsonString: string): Baseline {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonString);
  } catch (err) {
    throw new Error(`Invalid shadowaudit baseline: not valid JSON (${(err as Error).message})`);
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('Invalid shadowaudit baseline: expected an object with version, generatedAt and findings');
  }
  const { version, generatedAt, findings } = parsed as Record<string, unknown>;
  if (version !== 1) {
    throw new Error(`Invalid shadowaudit baseline: unsupported version ${String(version)} (expected 1)`);
  }
  if (typeof generatedAt !== 'string' || generatedAt.length === 0) {
    throw new Error('Invalid shadowaudit baseline: "generatedAt" must be a non-empty string');
  }
  if (!Array.isArray(findings)) {
    throw new Error('Invalid shadowaudit baseline: "findings" must be an array');
  }
  for (let i = 0; i < findings.length; i++) {
    const entry = findings[i];
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      throw new Error(`Invalid shadowaudit baseline: findings[${i}] must be an object`);
    }
    const e = entry as Record<string, unknown>;
    if (typeof e.fingerprint !== 'string' || e.fingerprint.length === 0) {
      throw new Error(`Invalid shadowaudit baseline: findings[${i}].fingerprint must be a non-empty string`);
    }
    for (const field of ['method', 'path', 'file'] as const) {
      if (typeof e[field] !== 'string' || (e[field] as string).length === 0) {
        throw new Error(`Invalid shadowaudit baseline: findings[${i}].${field} must be a non-empty string`);
      }
    }
    if (!SEVERITIES.includes(e.severity as Finding['severity'])) {
      throw new Error(`Invalid shadowaudit baseline: findings[${i}].severity must be one of CRITICAL, HIGH, INFO`);
    }
    if (e.owasp !== null && typeof e.owasp !== 'string') {
      throw new Error(`Invalid shadowaudit baseline: findings[${i}].owasp must be a string or null`);
    }
  }
  return parsed as Baseline;
}

export function computeCheck(result: ComparisonResult, baseline: Baseline): CheckResult {
  const known = new Set(baseline.findings.map((entry) => entry.fingerprint));
  const newFindings = result.findings.filter((finding) => !known.has(fingerprintFinding(finding)));
  return {
    newFindings,
    legacyCount: result.findings.length - newFindings.length,
    passed: newFindings.length === 0,
  };
}

