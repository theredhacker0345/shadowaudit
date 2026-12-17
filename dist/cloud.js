"use strict";
/**
 * Cloud sync module — pushes scan results to the shadowaudit dashboard.
 *
 * v1.1.0: Initial implementation.
 *
 * When the user passes --cloud, the scan results (findings, stats, metadata)
 * are uploaded to the dashboard API. The user gets back a URL where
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
exports.getDashboardUrl = getDashboardUrl;
exports.getCloudToken = getCloudToken;
exports.setCloudToken = setCloudToken;
exports.uploadScan = uploadScan;
exports.printUpgradeTrigger = printUpgradeTrigger;
exports.whoami = whoami;
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const os = __importStar(require("os"));
const logger_1 = require("./utils/logger");
// Configurable via SHADOWAUDIT_CLOUD_URL env var (for testing/local dev)
// v1.9.0: strip ALL trailing slashes (brutal-test agent 6-d bug B5 —
// a URL like http://host:4600// produced //api/whoami and a misleading 404).
const CLOUD_API_URL = process.env.SHADOWAUDIT_CLOUD_URL
    ? `${process.env.SHADOWAUDIT_CLOUD_URL.replace(/\/+$/, '')}/api/scan`
    : 'https://shadowaudit-dashboard.arifubaid0345.workers.dev/api/scan';
const CLOUD_DASHBOARD_URL = process.env.SHADOWAUDIT_CLOUD_URL
    ? process.env.SHADOWAUDIT_CLOUD_URL.replace(/\/+$/, '')
    : 'https://shadowaudit-dashboard.arifubaid0345.workers.dev';
const CLOUD_WHOAMI_URL = process.env.SHADOWAUDIT_CLOUD_URL
    ? `${process.env.SHADOWAUDIT_CLOUD_URL.replace(/\/+$/, '')}/api/whoami`
    : 'https://shadowaudit-dashboard.arifubaid0345.workers.dev/api/whoami';
const TOKEN_FILE = path.join(os.homedir(), '.shadowaudit-cloud-token');
/**
 * The dashboard base URL (for upgrade links, login pointers, etc).
 * v1.9.0: exported so index.ts can print consistent guidance.
 */
function getDashboardUrl() {
    return CLOUD_DASHBOARD_URL;
}
/**
 * Reads the stored cloud API token from ~/.shadowaudit-cloud-token.
 * Returns null if no token is found.
 *
 * v1.9.0: also returns null for corrupted token files (binary garbage,
 * non-printable bytes) instead of letting them leak into a fetch header
 * and produce cryptic undici errors. (Brutal-test agent 6-d bug B6.)
 */
function getCloudToken() {
    // Env override first: CI pipelines and locked-down machines can't rely on a
    // home-directory token file (Windows ACLs can make dotfiles EPERM).
    const envToken = (process.env.SHADOWAUDIT_TOKEN || '').trim();
    if (envToken) {
        return /^[\x21-\x7E]+$/.test(envToken) ? envToken : null;
    }
    try {
        if (!fs.existsSync(TOKEN_FILE))
            return null;
        const token = fs.readFileSync(TOKEN_FILE, 'utf-8').trim();
        if (!token)
            return null;
        // Sanity: API tokens are UUIDs (printable ASCII). If the file contains
        // non-printable bytes it is corrupted — treat as absent.
        if (!/^[\x21-\x7E]+$/.test(token))
            return null;
        return token;
    }
    catch (err) {
        const code = err?.code;
        if (code === 'EPERM' || code === 'EACCES') {
            logger_1.logger.warn(`Token file exists but is not readable (permission denied): ${TOKEN_FILE}`);
            logger_1.logger.warn('Fix its permissions or set the SHADOWAUDIT_TOKEN env var.');
        }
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
 * Uploads scan results to the shadowaudit dashboard.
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
            // v1.9.0: Friendlier message for the two most common failures:
            // 402 = free-tier account (cloud sync is a Pro feature)
            // 401/404 = token not recognized (reset or never existed)
            if (response.status === 402) {
                return {
                    success: false,
                    error: `Cloud sync is a Pro feature — your local scan still completed fine. Upgrade at ${CLOUD_DASHBOARD_URL}/pricing to sync scans to the dashboard.`,
                };
            }
            if (response.status === 404 || response.status === 401) {
                return {
                    success: false,
                    error: `Token not accepted (${response.status}). It may have been reset — sign in at ${CLOUD_DASHBOARD_URL} to get your current token, then run: shadowaudit --cloud-login <token>`,
                };
            }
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
/**
 * Checks the caller's cloud account status (v1.9.0).
 *
 * Backs `shadowaudit --status`: sends the saved token to /api/whoami and
 * returns tier ('free' | 'pro'), masked email, and sync counts. Never
 * throws — network and server errors come back as { ok: false }.
 */
async function whoami() {
    const token = getCloudToken();
    if (!token) {
        return {
            ok: false,
            status: 0,
            error: 'NO_TOKEN',
        };
    }
    try {
        const response = await fetch(CLOUD_WHOAMI_URL, {
            method: 'GET',
            headers: {
                'Authorization': `Bearer ${token}`,
                'x-shadowaudit-cli': '1',
            },
            signal: AbortSignal.timeout(10000), // 10s timeout
        });
        const data = (await response.json().catch(() => null));
        // v1.9.0: a 200 with malformed JSON previously fabricated a successful
        // FREE account (tier defaulted to 'free') — fail loudly instead.
        // (Brutal-test agent 6-d bug B3.)
        if (data === null || typeof data !== 'object') {
            return {
                ok: false,
                status: response.status,
                error: 'Dashboard returned a malformed response (invalid JSON).',
            };
        }
        if (!response.ok) {
            return {
                ok: false,
                status: response.status,
                error: typeof data.error === 'string' ? data.error : `HTTP ${response.status}`,
            };
        }
        return {
            ok: true,
            status: response.status,
            tier: data.tier === 'pro' ? 'pro' : 'free',
            email: typeof data.email === 'string' ? data.email : null,
            scansSynced: typeof data.scans_synced === 'number' ? data.scans_synced : 0,
            lastScanAt: typeof data.last_scan_at === 'string' ? data.last_scan_at : null,
        };
    }
    catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return {
            ok: false,
            status: 0,
            error: msg,
        };
    }
}
//# sourceMappingURL=cloud.js.map