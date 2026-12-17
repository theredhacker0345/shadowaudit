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
/**
 * Reads the stored token from ~/.shadowaudit/token.
 * Falls back to ~/.shadowaudit-cloud-token (legacy) for backward compat.
 * Returns 'YOUR_TOKEN' if neither file exists.
 */
export declare function getStoredToken(): string;
/**
 * Saves the token to ~/.shadowaudit/token.
 * Called after a successful --cloud scan so the token persists for future
 * non-cloud scans' CTA blocks.
 */
export declare function saveToken(token: string): void;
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
export declare function printCloudCTA(token: string): void;
//# sourceMappingURL=cta.d.ts.map