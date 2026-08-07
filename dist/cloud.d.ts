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
export interface CloudScanPayload {
    timestamp: string;
    tool: string;
    version: string;
    framework: string;
    dir: string;
    spec: string | null;
    stats: {
        total: number;
        documented: number;
        undocumented: number;
        critical: number;
        high: number;
        info: number;
    };
    findings: Array<{
        severity: string;
        method: string;
        path: string;
        file: string;
        line: number;
        hasAuth: boolean;
        reason: string;
    }>;
    scannedRoutes: Array<{
        method: string;
        path: string;
        file: string;
        line: number;
        hasAuth: boolean;
    }>;
}
export interface CloudUploadResult {
    success: boolean;
    url?: string;
    error?: string;
}
/**
 * Reads the stored cloud API token from ~/.shadowaudit-cloud-token.
 * Returns null if no token is found.
 */
export declare function getCloudToken(): string | null;
/**
 * Stores the cloud API token to ~/.shadowaudit-cloud-token.
 */
export declare function setCloudToken(token: string): void;
/**
 * Uploads scan results to the shadowaudit.dev dashboard.
 *
 * Returns a CloudUploadResult with the URL of the scan on the dashboard,
 * or an error message if the upload failed.
 */
export declare function uploadScan(payload: CloudScanPayload): Promise<CloudUploadResult>;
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
export declare function printUpgradeTrigger(uploadResult?: CloudUploadResult): void;
//# sourceMappingURL=cloud.d.ts.map