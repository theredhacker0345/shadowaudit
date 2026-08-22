"use strict";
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
Object.defineProperty(exports, "__esModule", { value: true });
exports.OWASP_API_TOP_10 = void 0;
exports.mapFindingToOwasp = mapFindingToOwasp;
exports.computeRiskScore = computeRiskScore;
exports.OWASP_API_TOP_10 = {
    API1: {
        id: 'API1',
        name: 'Broken Object Level Authorization',
        shortName: 'BOLA',
        url: 'https://owasp.org/API-Security/editions/2023/en/0x11-t10/',
        description: 'Unauthorized access to object-level resources by manipulating object IDs.',
    },
    API2: {
        id: 'API2',
        name: 'Broken Authentication',
        shortName: 'Broken Auth',
        url: 'https://owasp.org/API-Security/editions/2023/en/0x11-t10/',
        description: 'Authentication mechanisms are flawed or allow identity spoofing.',
    },
    API3: {
        id: 'API3',
        name: 'Broken Object Property Level Authorization',
        shortName: 'BOPLA',
        url: 'https://owasp.org/API-Security/editions/2023/en/0x11-t10/',
        description: 'Excessive data exposure or mass assignment via object properties.',
    },
    API4: {
        id: 'API4',
        name: 'Unrestricted Resource Consumption',
        shortName: 'Resource Exhaustion',
        url: 'https://owasp.org/API-Security/editions/2023/en/0x11-t10/',
        description: 'No rate limiting or resource caps, enabling DoS or cost-based attacks.',
    },
    API5: {
        id: 'API5',
        name: 'Broken Function Level Authorization',
        shortName: 'BFLA',
        url: 'https://owasp.org/API-Security/editions/2023/en/0x11-t10/',
        description: 'Administrative or privileged functions exposed without proper authz checks.',
    },
    API6: {
        id: 'API6',
        name: 'Unrestricted Access to Sensitive Business Flows',
        shortName: 'Business Flows',
        url: 'https://owasp.org/API-Security/editions/2023/en/0x11-t10/',
        description: 'Business-process flows exposed without risk-based protection.',
    },
    API7: {
        id: 'API7',
        name: 'Server Side Request Forgery',
        shortName: 'SSRF',
        url: 'https://owasp.org/API-Security/editions/2023/en/0x11-t10/',
        description: 'Server fetches remote resources without validating the user-supplied URL.',
    },
    API8: {
        id: 'API8',
        name: 'Security Misconfiguration',
        shortName: 'Misconfig',
        url: 'https://owasp.org/API-Security/editions/2023/en/0x11-t10/',
        description: 'Default configurations, verbose error messages, or insecure HTTP headers.',
    },
    API9: {
        id: 'API9',
        name: 'Improper Inventory Management',
        shortName: 'Shadow APIs',
        url: 'https://owasp.org/API-Security/editions/2023/en/0x11-t10/',
        description: 'Stale, undocumented, or exposed API versions and endpoints.',
    },
    API10: {
        id: 'API10',
        name: 'Unsafe Consumption of APIs',
        shortName: 'Unsafe Consumption',
        url: 'https://owasp.org/API-Security/editions/2023/en/0x11-t10/',
        description: 'Trusting third-party APIs without validating their data or behavior.',
    },
};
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
function mapFindingToOwasp(severity, reason, method, _path, hasAuth) {
    const m = method.toUpperCase();
    const isDestructive = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(m);
    // Rule 1: destructive + no auth = exposed admin functions (BFLA)
    if (severity === 'CRITICAL' && !hasAuth && isDestructive) {
        return exports.OWASP_API_TOP_10.API5;
    }
    // Rule 2: CRITICAL + GET + no auth = BOLA
    if (severity === 'CRITICAL' && !hasAuth && m === 'GET') {
        return exports.OWASP_API_TOP_10.API1;
    }
    // Rule 3: HIGH + no auth + GET = data exposure (BOLA)
    if (severity === 'HIGH' && !hasAuth && m === 'GET') {
        return exports.OWASP_API_TOP_10.API1;
    }
    // Rule 4: HIGH + has auth + undocumented = Shadow API
    if (severity === 'HIGH' && hasAuth) {
        return exports.OWASP_API_TOP_10.API9;
    }
    // Rule 5: INFO = Shadow API (undocumented but not necessarily vulnerable)
    if (severity === 'INFO') {
        return exports.OWASP_API_TOP_10.API9;
    }
    // Fallback: if nothing matches, default to API9 (Improper Inventory Management)
    // — most shadowaudit findings relate to undocumented/shadow APIs.
    if (reason.toLowerCase().includes('undocumented') || reason.toLowerCase().includes('shadow')) {
        return exports.OWASP_API_TOP_10.API9;
    }
    return null;
}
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
function computeRiskScore(stats) {
    let score = 100;
    score -= stats.critical * 15;
    score -= stats.high * 7;
    score -= stats.info * 1;
    if (score < 0)
        score = 0;
    let band;
    let color;
    if (score <= 30) {
        band = 'CRITICAL RISK';
        color = 'red';
    }
    else if (score <= 60) {
        band = 'HIGH RISK';
        color = 'yellow';
    }
    else if (score <= 80) {
        band = 'MEDIUM RISK';
        color = 'blue';
    }
    else {
        band = 'LOW RISK';
        color = 'green';
    }
    return { score, band, color };
}
//# sourceMappingURL=owasp.js.map