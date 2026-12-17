"use strict";
/**
 * Post-scan CTA (call-to-action) block + token storage utilities.
 *
 * After a scan completes:
 *   - If --cloud was NOT passed → print the dashboard URL + badge markdown
 *   - If --cloud WAS passed → save the token to ~/.shadowaudit/token so future
 *     scans (even without --cloud) can show the correct dashboard URL.
 *
 * The token is read from ~/.shadowaudit/token (written by --cloud-login or
 * by a previous --cloud run). If no token is found, we print 'YOUR_TOKEN'
 * as a placeholder so the user knows they need to set one up.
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
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.getStoredToken = getStoredToken;
exports.saveToken = saveToken;
exports.printCloudCTA = printCloudCTA;
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const os = __importStar(require("os"));
const chalk_1 = __importDefault(require("chalk"));
const TOKEN_DIR = path.join(os.homedir(), '.shadowaudit');
const TOKEN_FILE = path.join(TOKEN_DIR, 'token');
// Fallback: the old cloud token file (pre-v1.5.0). We read from this if the
// new token file doesn't exist yet, so existing users don't lose their token.
const LEGACY_TOKEN_FILE = path.join(os.homedir(), '.shadowaudit-cloud-token');
/**
 * Reads the stored token from ~/.shadowaudit/token.
 * Falls back to ~/.shadowaudit-cloud-token (legacy) for backward compat.
 * Returns 'YOUR_TOKEN' if neither file exists.
 */
function getStoredToken() {
    // Try new path first
    try {
        const token = fs.readFileSync(TOKEN_FILE, 'utf8').trim();
        if (token)
            return token;
    }
    catch {
        // File doesn't exist — try legacy
    }
    // Try legacy path
    try {
        const token = fs.readFileSync(LEGACY_TOKEN_FILE, 'utf8').trim();
        if (token)
            return token;
    }
    catch {
        // Neither exists
    }
    return 'YOUR_TOKEN';
}
/**
 * Saves the token to ~/.shadowaudit/token.
 * Called after a successful --cloud scan so the token persists for future
 * non-cloud scans' CTA blocks.
 */
function saveToken(token) {
    try {
        fs.mkdirSync(TOKEN_DIR, { recursive: true });
        fs.writeFileSync(TOKEN_FILE, token.trim(), { mode: 0o600 });
    }
    catch {
        // Non-fatal — the CTA will just show YOUR_TOKEN next time
    }
}
/**
 * Prints the cloud dashboard CTA block after a scan.
 * Only called when --cloud was NOT passed (the non-cloud path).
 *
 * Layout:
 *   ─────────────────────────────────────────────────────
 *     shadowaudit cloud dashboard
 *     View findings, download ABOM PDF, track history:
 *       → https://shadowaudit-dashboard.arifubaid0345.workers.dev/dashboard/<token>
 *
 *     Add this badge to your README:
 *       ![shadowaudit](https://shadowaudit-dashboard.arifubaid0345.workers.dev/badge/<token>)
 *
 *     Run with --cloud to sync results to your dashboard.
 *   ─────────────────────────────────────────────────────
 */
function printCloudCTA(token) {
    const gray = chalk_1.default.gray;
    const cyan = chalk_1.default.cyan;
    const yellow = chalk_1.default.yellow;
    const line = gray('─'.repeat(57));
    if (token === 'YOUR_TOKEN') {
        // No token stored — show setup instructions instead of a broken URL
        console.log('\n' + line);
        console.log(gray('  shadowaudit cloud dashboard'));
        console.log(gray('  View findings, download ABOM PDF, track history.'));
        console.log('');
        console.log(gray('  1. Visit') + ' ' + cyan('https://shadowaudit-dashboard.arifubaid0345.workers.dev') + ' ' + gray('to create an account'));
        console.log(gray('  2. After subscribing, run:') + ' ' + yellow('shadowaudit --cloud-login <your-token>'));
        console.log(gray('  3. Then run with') + ' ' + yellow('--cloud') + ' ' + gray('to sync scans to your dashboard'));
        console.log(line + '\n');
        return;
    }
    console.log('\n' + line);
    console.log(gray('  shadowaudit cloud dashboard'));
    console.log(gray('  View findings, download ABOM PDF, track history:'));
    console.log('  ' + cyan(`→ https://shadowaudit-dashboard.arifubaid0345.workers.dev/dashboard/${token}`));
    console.log('');
    console.log(gray('  Add this badge to your README:'));
    console.log('  ' + yellow(`![shadowaudit](https://shadowaudit-dashboard.arifubaid0345.workers.dev/badge/${token})`));
    console.log('');
    console.log(gray('  Run with --cloud to sync results to your dashboard.'));
    console.log(line + '\n');
}
//# sourceMappingURL=cta.js.map