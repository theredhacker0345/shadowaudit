"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.formatTable = formatTable;
const cli_table3_1 = __importDefault(require("cli-table3"));
const chalk_1 = __importDefault(require("chalk"));
const owasp_1 = require("../utils/owasp");
/**
 * Truncates a string to `maxLen` characters, appending '..' if shortened.
 * Keeps the table layout stable even with very long paths or file names.
 */
function truncate(value, maxLen) {
    if (value.length <= maxLen)
        return value;
    return value.slice(0, maxLen - 2) + '..';
}
const SEVERITY_RANK = {
    CRITICAL: 0,
    HIGH: 1,
    INFO: 2,
};
/**
 * Sort findings for terminal display:
 *   1. CRITICAL first, then HIGH, then INFO
 *   2. Within same severity: alphabetical by path
 *
 * Returns a new array — does not mutate the input.
 */
function sortFindings(findings) {
    return [...findings].sort((a, b) => {
        const rankDiff = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
        if (rankDiff !== 0)
            return rankDiff;
        if (a.route.path !== b.route.path) {
            return a.route.path < b.route.path ? -1 : 1;
        }
        return 0;
    });
}
function severityCell(severity) {
    switch (severity) {
        case 'CRITICAL':
            return chalk_1.default.red.bold('CRITICAL');
        case 'HIGH':
            return chalk_1.default.yellow.bold('HIGH');
        case 'INFO':
            return chalk_1.default.blue('INFO');
        default:
            return severity;
    }
}
function authCell(route) {
    // v1.7.0: 5 possible auth statuses, color-coded:
    //   [auth]            green   - route-level auth middleware detected
    //   [upstream-auth]   blue    - auth applied globally via app.use() before router
    //   [controller-auth] blue    - auth checked inside handler body
    //   [env-only]        yellow  - route only mounted in dev/test env
    //   [no auth]         red     - no auth detected at any level
    if (route.hasAuth)
        return chalk_1.default.green('[auth]');
    if (route.upstreamAuth)
        return chalk_1.default.blue('[upstream-auth]');
    if (route.controllerAuth)
        return chalk_1.default.blue('[controller-auth]');
    if (route.envOnly)
        return chalk_1.default.yellow('[env-only]');
    return chalk_1.default.red('[no auth]');
}
function owaspCell(finding) {
    const cat = (0, owasp_1.mapFindingToOwasp)(finding.severity, finding.reason, finding.route.method, finding.route.path, finding.route.hasAuth);
    if (!cat)
        return chalk_1.default.gray('—');
    return chalk_1.default.magenta(`${cat.id} (${cat.shortName})`);
}
function pad(str, width) {
    // Visible-length pad (chalk color codes are zero-width in the terminal
    // but cli-table3 measures string length, not visible length, so this
    // keeps the box drawing aligned).
    if (str.length >= width)
        return str;
    return str + ' '.repeat(width - str.length);
}
/**
 * Renders the full scan report to the terminal as a colored table + summary.
 *
 * Layout:
 *   1. Header banner
 *   2. (if no findings) green success message, return early
 *   3. Findings table (cli-table3) with severity / OWASP / method / path / file / line / auth
 *   4. Summary box with stats, severity counts, and risk score
 *   5. Recommendation line (red fail / yellow review)
 */
function formatTable(result, _config) {
    // SECTION 1 — Header
    console.log('╔══════════════════════════════════════════════╗');
    console.log('║           shadowaudit — Scan Report          ║');
    console.log('╚══════════════════════════════════════════════╝');
    // SECTION 2 — No findings → success message, early return
    if (result.findings.length === 0) {
        console.log(chalk_1.default.green('✓ No shadow API routes detected. All routes are documented in your OpenAPI spec.'));
        // Even with 0 findings, show the risk score (will be 100/LOW RISK)
        const risk = (0, owasp_1.computeRiskScore)(result.stats);
        console.log(chalk_1.default[risk.color].bold(`Risk Score: ${risk.score}/100 — ${risk.band}`));
        return;
    }
    // SECTION 3 — Findings table
    const table = new cli_table3_1.default({
        head: [
            'SEVERITY',
            'OWASP',
            'METHOD',
            'PATH',
            'FILE',
            'LINE',
            'AUTH',
        ],
        colWidths: [10, 16, 8, 26, 26, 6, 16],
        style: { head: ['white'] },
    });
    const sorted = sortFindings(result.findings);
    for (const finding of sorted) {
        table.push([
            severityCell(finding.severity),
            owaspCell(finding),
            chalk_1.default.cyan(finding.route.method),
            truncate(finding.route.path, 30),
            truncate(finding.route.file, 30),
            String(finding.route.line),
            authCell(finding.route),
        ]);
    }
    console.log(table.toString());
    // SECTION 4 — Summary box (now includes risk score)
    const { stats } = result;
    const risk = (0, owasp_1.computeRiskScore)(stats);
    const boxWidth = 43; // inner width of the summary box
    const line = (label, value) => {
        const content = `${label}${value}`;
        const padded = pad(content, boxWidth);
        return `│  ${padded}│`;
    };
    const divider = `│  ${'─'.repeat(boxWidth - 2)}  │`;
    console.log(`┌${'─'.repeat(boxWidth + 2)}┐`);
    console.log(line('SCAN SUMMARY', ''));
    console.log(line('Total routes scanned : ', stats.total));
    console.log(line('Documented           : ', stats.documented));
    console.log(line('Undocumented         : ', stats.undocumented));
    console.log(divider);
    console.log(line('🔴 CRITICAL          : ', stats.critical));
    console.log(line('🟡 HIGH              : ', stats.high));
    console.log(line('🔵 INFO              : ', stats.info));
    console.log(divider);
    console.log(line('Risk Score           : ', `${risk.score}/100`));
    console.log(line('Risk Band            : ', risk.band));
    console.log(`└${'─'.repeat(boxWidth + 2)}┘`);
    // SECTION 5 — Recommendation line
    if (stats.critical > 0) {
        console.log(chalk_1.default.red.bold(`⛔ Pipeline will FAIL — ${stats.critical} critical shadow route(s) detected`));
    }
    else if (stats.high > 0) {
        console.log(chalk_1.default.yellow(`⚠️  Review required — ${stats.high} undocumented route(s) with auth detected`));
    }
    // SECTION 6 — OWASP Top 10 reference footer
    // Show a brief OWASP category reference so users can look up the IDs.
    // Only show categories that appear in this scan's findings.
    const usedCategories = new Set();
    for (const f of result.findings) {
        const cat = (0, owasp_1.mapFindingToOwasp)(f.severity, f.reason, f.route.method, f.route.path, f.route.hasAuth);
        if (cat)
            usedCategories.add(cat.id);
    }
    if (usedCategories.size > 0) {
        console.log('');
        console.log(chalk_1.default.gray('── OWASP API Security Top 10 (2023) mappings in this scan ──'));
        for (const id of Array.from(usedCategories).sort()) {
            const cat = owasp_1.OWASP_API_TOP_10[id];
            if (cat) {
                console.log(chalk_1.default.magenta(`  ${cat.id}: ${cat.name} (${cat.shortName})`));
                console.log(chalk_1.default.gray(`       ${cat.description}`));
            }
        }
        console.log(chalk_1.default.gray('  Reference: https://owasp.org/API-Security/editions/2023/en/0x11-t10/'));
    }
}
exports.default = formatTable;
//# sourceMappingURL=table.js.map