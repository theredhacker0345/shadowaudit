"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.formatSarif = exports.formatJson = exports.formatTable = void 0;
exports.runFormatter = runFormatter;
const table_1 = require("./table");
const json_1 = require("./json");
const sarif_1 = require("./sarif");
/**
 * Dispatches to the appropriate formatter based on `config.format`.
 *
 *   - 'table' → colored terminal table + summary box (default)
 *   - 'json'  → indented JSON to stdout (for piping into jq / log aggregators)
 *   - 'sarif' → SARIF 2.1.0 JSON to stdout (for GitHub Code Scanning)
 *   - default → fall back to table
 *
 * Table writes directly to console.log (it builds a live colored table).
 * JSON and SARIF return strings, so we console.log them here to keep the
 * call site in main() uniform.
 */
function runFormatter(result, config, exitCode = 0) {
    switch (config.format) {
        case 'json':
            console.log((0, json_1.formatJson)(result, exitCode));
            break;
        case 'sarif':
            console.log((0, sarif_1.formatSarif)(result));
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
exports.default = runFormatter;
//# sourceMappingURL=index.js.map