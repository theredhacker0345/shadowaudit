"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.formatTable = formatTable;
const cli_table3_1 = __importDefault(require("cli-table3"));
const chalk_1 = __importDefault(require("chalk"));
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
function authCell(hasAuth) {
    return hasAuth ? chalk_1.default.green('YES') : chalk_1.default.red('NO');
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
 *   3. Findings table (cli-table3) with severity / method / path / file / line / auth
 *   4. Summary box with stats and severity counts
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
        return;
    }
    // SECTION 3 — Findings table
    const table = new cli_table3_1.default({
        head: [
            'SEVERITY',
            'METHOD',
            'PATH',
            'FILE',
            'LINE',
            'AUTH',
        ],
        colWidths: [10, 8, 35, 35, 6, 6],
        style: { head: ['white'] },
    });
    const sorted = sortFindings(result.findings);
    for (const finding of sorted) {
        table.push([
            severityCell(finding.severity),
            chalk_1.default.cyan(finding.route.method),
            truncate(finding.route.path, 35),
            truncate(finding.route.file, 35),
            String(finding.route.line),
            authCell(finding.route.hasAuth),
        ]);
    }
    console.log(table.toString());
    // SECTION 4 — Summary box
    const { stats } = result;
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
    console.log(`└${'─'.repeat(boxWidth + 2)}┘`);
    // SECTION 5 — Recommendation line
    if (stats.critical > 0) {
        console.log(chalk_1.default.red.bold(`⛔ Pipeline will FAIL — ${stats.critical} critical shadow route(s) detected`));
    }
    else if (stats.high > 0) {
        console.log(chalk_1.default.yellow(`⚠️  Review required — ${stats.high} undocumented route(s) with auth detected`));
    }
}
exports.default = formatTable;
//# sourceMappingURL=table.js.map