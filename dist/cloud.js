"use strict";
/**
 * Cloud sync module — pushes scan results to the shadowaudit.dev dashboard.
 *
 * v1.1.0: Initial implementation.
 *
 * When the user passes --cloud, the scan results (findings, stats, metadata)
 * are uploaded to the shadowaudit.dev API. The user gets back a URL where
 * they can view their scan results in the hosted dashboard.
 *
 * This is the upgrade trigger that converts CLI downloads into SaaS revenue.
 * Even without --cloud, the CLI prints a one-line pointer to the dashboard
 * after every scan.
 *
 * Authentication: The user's API token is stored in ~/.shadowaudit-cloud-token
 * (set via `shadowaudit --cloud-login <token>`). If no token is found, the
 * upload is skipped with a helpful message.
 */
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.getCloudToken = getCloudToken;
exports.setCloudToken = setCloudToken;
exports.uploadScan = uploadScan;
exports.printUpgradeTrigger = printUpgradeTrigger;
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const os = __importStar(require("os"));
const logger_1 = require("./utils/logger");
// Configurable via SHADOWAUDIT_CLOUD_URL env var (for testing/local dev)
const CLOUD_API_URL = process.env.SHADOWAUDIT_CLOUD_URL
    ? `${process.env.SHADOWAUDIT_CLOUD_URL.replace(/\/$/, '')}/api/scan`
    : 'https://shadowaudit.dev/api/scan';
const CLOUD_DASHBOARD_URL = process.env.SHADOWAUDIT_CLOUD_URL
    ? process.env.SHADOWAUDIT_CLOUD_URL.replace(/\/$/, '')
    : 'https://shadowaudit.dev';
const TOKEN_FILE = path.join(os.homedir(), '.shadowaudit-cloud-token');
/**
 * Reads the stored cloud API token from ~/.shadowaudit-cloud-token.
 * Returns null if no token is found.
 */
function getCloudToken() {
    try {
        if (!fs.existsSync(TOKEN_FILE))
            return null;
        const token = fs.readFileSync(TOKEN_FILE, 'utf-8').trim();
        return token || null;
    }
    catch {
        return null;
    }
}
/**
 * Stores the cloud API token to ~/.shadowaudit-cloud-token.
 */
function setCloudToken(token) {
    fs.writeFileSync(TOKEN_FILE, token.trim(), { mode: 0o600 });
    logger_1.logger.success(`Cloud token saved to ${TOKEN_FILE}`);
}
/**
 * Uploads scan results to the shadowaudit.dev dashboard.
 *
 * Returns a CloudUploadResult with the URL of the scan on the dashboard,
 * or an error message if the upload failed.
 */
async function uploadScan(payload) {
    const token = getCloudToken();
    if (!token) {
        return {
            success: false,
            error: 'No cloud token found. Run: shadowaudit --cloud-login <token>',
        };
    }
    try {
        const response = await fetch(CLOUD_API_URL, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${token}`,
            },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(10000), // 10s timeout
        });
        if (!response.ok) {
            const body = await response.text();
            return {
                success: false,
                error: `API returned ${response.status}: ${body.slice(0, 200)}`,
            };
        }
        const data = await response.json();
        return {
            success: true,
            url: data.url || CLOUD_DASHBOARD_URL,
        };
    }
    catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return {
            success: false,
            error: msg,
        };
    }
}
/**
 * Prints the upgrade trigger line after a scan.
 *
 * This is the single most important monetization decision: every scan
 * output ends with a one-line pointer to the hosted dashboard. It's
 * non-intrusive (one line), contextual (appears after a scan), and
 * actionable (direct link).
 *
 * If --cloud was used and the upload succeeded, the URL points to the
 * specific scan. Otherwise, it points to the dashboard homepage.
 */
function printUpgradeTrigger(uploadResult) {
    if (uploadResult && uploadResult.success && uploadResult.url) {
        logger_1.logger.info(`→ View this scan on the dashboard: ${uploadResult.url}`);
    }
    else if (uploadResult && !uploadResult.success) {
        logger_1.logger.warn(`→ Cloud upload failed: ${uploadResult.error}`);
        logger_1.logger.info(`→ View trend history & share with your team: ${CLOUD_DASHBOARD_URL} (Pro)`);
    }
    else {
        logger_1.logger.info(`→ View trend history & share with your team: ${CLOUD_DASHBOARD_URL} (Pro)`);
    }
}
//# sourceMappingURL=cloud.js.map