"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.formatSarif = formatSarif;
// Read version dynamically from package.json so SARIF output stays in sync
// with the published version. resolveJsonModule is enabled in tsconfig.json.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const package_json_1 = require("../../package.json");
const TOOL_VERSION = package_json_1.version;
/**
 * SARIF rule IDs and their default severity levels.
 *
 *   SHADOW001 → UndocumentedUnauthenticatedRoute (error)   — CRITICAL
 *   SHADOW002 → UndocumentedAuthenticatedRoute   (warning) — HIGH
 *   SHADOW002 → UndocumentedAuthenticatedRoute   (note)    — INFO
 *
 * INFO shares SHADOW002 with HIGH because both are "authenticated but
 * undocumented" — the level (warning vs note) carries the severity.
 */
const RULE_CRITICAL = {
    id: 'SHADOW001',
    name: 'UndocumentedUnauthenticatedRoute',
    shortDescription: {
        text: 'Undocumented route with no authentication',
    },
    fullDescription: {
        text: 'This route exists in your source code but is not documented in your OpenAPI spec, and no authentication middleware was detected. This means the endpoint may be publicly accessible without authentication — a critical security risk.',
    },
    help: {
        text: 'Fix by one of the following:\n1. Add this route to your OpenAPI spec if it is an intentional endpoint\n2. Add authentication middleware (e.g. authMiddleware, jwt.verify, passport.authenticate) to the route\n3. Remove the route entirely if it is a leftover test or debug endpoint\n\nLearn more: https://gitlab.com/theredhacker0345/shadowaudit',
    },
    helpUri: 'https://gitlab.com/theredhacker0345/shadowaudit',
    defaultConfiguration: { level: 'error' },
};
const RULE_AUTHED = {
    id: 'SHADOW002',
    name: 'UndocumentedAuthenticatedRoute',
    shortDescription: {
        text: 'Undocumented route with authentication present',
    },
    fullDescription: {
        text: 'This route exists in your source code but is not documented in your OpenAPI spec. Authentication middleware IS present, so the endpoint is gated — but it is still undocumented and should be added to the spec.',
    },
    help: {
        text: 'Fix by adding this route to your OpenAPI spec so it is properly documented. The route has authentication middleware applied, so the security risk is lower — but undocumented routes are still a compliance and visibility issue.\n\nLearn more: https://gitlab.com/theredhacker0345/shadowaudit',
    },
    helpUri: 'https://gitlab.com/theredhacker0345/shadowaudit',
    defaultConfiguration: { level: 'warning' },
};
/**
 * Maps a Finding's severity to its SARIF ruleId + level.
 *
 *   CRITICAL → { ruleId: 'SHADOW001', level: 'error' }
 *   HIGH     → { ruleId: 'SHADOW002', level: 'warning' }
 *   INFO     → { ruleId: 'SHADOW002', level: 'note' }
 */
function severityToRule(severity) {
    switch (severity) {
        case 'CRITICAL':
            return { ruleId: 'SHADOW001', level: 'error' };
        case 'HIGH':
            return { ruleId: 'SHADOW002', level: 'warning' };
        case 'INFO':
            return { ruleId: 'SHADOW002', level: 'note' };
        default:
            return { ruleId: 'SHADOW002', level: 'note' };
    }
}
function findingToResult(finding) {
    const { ruleId, level } = severityToRule(finding.severity);
    return {
        ruleId,
        level,
        message: {
            text: finding.reason,
        },
        locations: [
            {
                physicalLocation: {
                    artifactLocation: {
                        uri: finding.route.file,
                        uriBaseId: '%SRCROOT%',
                    },
                    region: {
                        startLine: finding.route.line,
                    },
                },
            },
        ],
    };
}
/**
 * Builds a SARIF 2.1.0 report string for `--format sarif`.
 *
 * SARIF (Static Analysis Results Interchange Format) is the standard format
 * consumed by GitHub Code Scanning, Azure DevOps, and other CI security
 * dashboards. The output is a single JSON document with a fixed shape:
 *
 *   - $schema: schemastore URL
 *   - version: "2.1.0"
 *   - runs: [{
 *       tool: { driver: { name, version, informationUri, rules[] } },
 *       results: [{ ruleId, level, message, locations[] }]
 *     }]
 *
 * Indented with 2 spaces for readability.
 */
function formatSarif(result) {
    const sarif = {
        $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
        version: '2.1.0',
        runs: [
            {
                tool: {
                    driver: {
                        name: 'shadowaudit',
                        version: TOOL_VERSION,
                        informationUri: 'https://gitlab.com/theredhacker0345/shadowaudit',
                        rules: [RULE_CRITICAL, RULE_AUTHED],
                    },
                },
                results: result.findings.map(findingToResult),
            },
        ],
    };
    return JSON.stringify(sarif, null, 2);
}
exports.default = formatSarif;
//# sourceMappingURL=sarif.js.map