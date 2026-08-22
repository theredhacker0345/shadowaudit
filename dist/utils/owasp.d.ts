/**
 * OWASP API Security Top 10 (2023) mapping.
 *
 * Maps shadowaudit findings to OWASP API1-API10 categories so users can
 * cite the relevant OWASP risk in their security reports.
 *
 * Source: https://owasp.org/API-Security/editions/2023/en/0x11-t10/
 *
 * The mapping is heuristic — based on the finding's severity + reason +
 * method. It's not a perfect science (one finding can touch multiple
 * OWASP categories), but we pick the single most-relevant one per finding.
 *
 * The mapping table is small enough to keep in memory — no server calls.
 */
export interface OwaspCategory {
    id: string;
    name: string;
    shortName: string;
    url: string;
    description: string;
}
export declare const OWASP_API_TOP_10: Record<string, OwaspCategory>;
/**
 * Heuristic mapping — given a finding's severity + reason + method + path,
 * pick the single most-relevant OWASP API Security Top 10 category.
 *
 * Mapping rules (in priority order):
 *   1. CRITICAL + no auth + destructive method (POST/PUT/PATCH/DELETE) → API5 (BFLA)
 *      Destructive routes without auth = exposed admin functions.
 *   2. CRITICAL + no auth + GET                          → API1 (BOLA)
 *      Unauthenticated GET to object-level routes = BOLA.
 *   3. HIGH + no auth + GET                              → API1 (BOLA)
 *      Data exposure via unauthenticated GET.
 *   4. HIGH + has auth + undocumented route              → API9 (Shadow APIs)
 *      Authenticated but undocumented = shadow API.
 *   5. INFO + anything                                    → API9 (Shadow APIs)
 *      Informational findings are mostly "undocumented route" warnings.
 *
 * @returns OWASP category object, or null if no mapping applies.
 */
export declare function mapFindingToOwasp(severity: 'CRITICAL' | 'HIGH' | 'INFO', reason: string, method: string, _path: string, hasAuth: boolean): OwaspCategory | null;
/**
 * Compute a 0-100 risk score from finding counts.
 *
 * Formula:
 *   Start at 100
 *   −15 per CRITICAL finding
 *   −7 per HIGH finding
 *   −1 per INFO finding (small impact — informational only)
 *   Cap at 0 (don't go negative)
 *
 * Risk bands:
 *   0-30   = CRITICAL RISK (red)
 *   31-60  = HIGH RISK (yellow)
 *   61-80  = MEDIUM RISK (blue)
 *   81-100 = LOW RISK (green)
 *
 * @returns { score, band, color } where color is a chalk-compatible name.
 */
export declare function computeRiskScore(stats: {
    critical: number;
    high: number;
    info: number;
}): {
    score: number;
    band: string;
    color: 'red' | 'yellow' | 'blue' | 'green';
};
//# sourceMappingURL=owasp.d.ts.map