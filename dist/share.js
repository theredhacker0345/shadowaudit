"use strict";
/**
 * Share module — creates a shareable read-only report link.
 *
 * v1.5.0: When --share is passed, the scan results are uploaded to the
 * shadowaudit dashboard's /api/share endpoint. The server returns a
 * short shareId (8 hex chars) that can be appended to /share/<id> to
 * view the report in a browser — no login required, expires in 7 days.
 *
 * This is the "viral" feature: users share their scan results with
 * teammates, who then discover shadowaudit and install the CLI.
 */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.createShareReport = createShareReport;
exports.printShareResult = printShareResult;
const logger_1 = require("./utils/logger");
const chalk_1 = __importDefault(require("chalk"));
const SHARE_API_URL = process.env.SHADOWAUDIT_SHARE_URL
    ? `${process.env.SHADOWAUDIT_SHARE_URL.replace(/\/$/, '')}/api/share`
    : 'https://shadowaudit-dashboard.arifubaid0345.workers.dev/api/share';
const SHARE_BASE_URL = process.env.SHADOWAUDIT_SHARE_URL
    ? process.env.SHADOWAUDIT_SHARE_URL.replace(/\/$/, '')
    : 'https://shadowaudit-dashboard.arifubaid0345.workers.dev';
/**
 * Uploads scan results to the /api/share endpoint and returns a shareable URL.
 *
 * The endpoint requires the x-shadowaudit-cli: 1 header to bypass the
 * dashboard's bot-protection middleware (which blocks scripting tools on
 * API routes).
 */
async function createShareReport(payload) {
    try {
        const response = await fetch(SHARE_API_URL, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-shadowaudit-cli': '1',
            },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(10000),
        });
        if (!response.ok) {
            const body = await response.text();
            return {
                success: false,
                error: `API returned ${response.status}: ${body.slice(0, 200)}`,
            };
        }
        const data = await response.json();
        if (!data.shareId) {
            return { success: false, error: 'No shareId in response' };
        }
        return {
            success: true,
            shareId: data.shareId,
            url: `${SHARE_BASE_URL}/share/${data.shareId}`,
        };
    }
    catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return { success: false, error: msg };
    }
}
/**
 * Prints the share result to the terminal.
 */
function printShareResult(result) {
    if (result.success && result.url) {
        console.log(chalk_1.default.green(`  ✓ Shareable report created (expires in 7 days):`));
        console.log(chalk_1.default.cyan(`  → ${result.url}`));
    }
    else {
        console.log(chalk_1.default.red(`  ✗ Share failed — run without --share to continue`));
        if (result.error) {
            logger_1.logger.info(`Share error: ${result.error}`);
        }
    }
}
//# sourceMappingURL=share.js.map