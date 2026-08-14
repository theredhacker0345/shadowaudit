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
export interface SharePayload {
    framework: string;
    totalRoutes: number;
    undocumented: number;
    critical: number;
    high: number;
    findings: Array<{
        severity: string;
        method: string;
        path: string;
        file: string;
        line: number;
        hasAuth: boolean;
    }>;
    expiresIn: string;
}
export interface ShareResult {
    success: boolean;
    shareId?: string;
    url?: string;
    error?: string;
}
/**
 * Uploads scan results to the /api/share endpoint and returns a shareable URL.
 *
 * The endpoint requires the x-shadowaudit-cli: 1 header to bypass the
 * dashboard's bot-protection middleware (which blocks scripting tools on
 * API routes).
 */
export declare function createShareReport(payload: SharePayload): Promise<ShareResult>;
/**
 * Prints the share result to the terminal.
 */
export declare function printShareResult(result: ShareResult): void;
//# sourceMappingURL=share.d.ts.map