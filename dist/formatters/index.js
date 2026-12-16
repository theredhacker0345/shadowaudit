"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.formatHtmlReport = exports.formatMarkdown = exports.formatSarif = exports.formatJson = exports.formatTable = void 0;
exports.runFormatter = runFormatter;
const table_1 = require("./table");
const json_1 = require("./json");
const sarif_1 = require("./sarif");
const markdown_1 = require("./markdown");
/**
 * Dispatches to the appropriate formatter based on `config.format`.
 *
 *   - 'table'    → colored terminal table + summary box (default)
 *   - 'json'     → indented JSON to stdout (for piping into jq / log aggregators)
 *   - 'sarif'    → SARIF 2.1.0 JSON to stdout (for GitHub Code Scanning)
 *   - 'markdown' → GitHub-flavored markdown table (for PR comments) [v1.0.0+]
 *   - default    → fall back to table
 *
 * Table writes directly to console.log (it builds a live colored table).
 * JSON, SARIF, and Markdown return strings, so we console.log them here
 * to keep the call site in main() uniform.
 */
function runFormatter(result, config, exitCode = 0) {
    switch (config.format) {
        case 'json':
            console.log((0, json_1.formatJson)(result, exitCode));
            break;
        case 'sarif':
            console.log((0, sarif_1.formatSarif)(result));
            break;
        case 'markdown':
            console.log((0, markdown_1.formatMarkdown)(result, exitCode));
            break;
        case 'table':
        default:
            (0, table_1.formatTable)(result, config);
            break;
    }
}
var table_2 = require("./table");
Object.defineProperty(exports, "formatTable", { enumerable: true, get: function () { return table_2.formatTable; } });
var json_2 = require("./json");
Object.defineProperty(exports, "formatJson", { enumerable: true, get: function () { return json_2.formatJson; } });
var sarif_2 = require("./sarif");
Object.defineProperty(exports, "formatSarif", { enumerable: true, get: function () { return sarif_2.formatSarif; } });
var markdown_2 = require("./markdown");
Object.defineProperty(exports, "formatMarkdown", { enumerable: true, get: function () { return markdown_2.formatMarkdown; } });
var html_1 = require("./html");
Object.defineProperty(exports, "formatHtmlReport", { enumerable: true, get: function () { return html_1.formatHtmlReport; } });
exports.default = runFormatter;
//# sourceMappingURL=index.js.map