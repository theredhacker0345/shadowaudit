import { ComparisonResult, Finding } from './types';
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
export declare function fingerprintFinding(finding: Finding): string;
export declare function makeBaseline(result: ComparisonResult): Baseline;
export declare function loadBaseline(jsonString: string): Baseline;
export declare function computeCheck(result: ComparisonResult, baseline: Baseline): CheckResult;
//# sourceMappingURL=check.d.ts.map