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

import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { logger } from './utils/logger';

// Configurable via SHADOWAUDIT_CLOUD_URL env var (for testing/local dev)
const CLOUD_API_URL = process.env.SHADOWAUDIT_CLOUD_URL
  ? `${process.env.SHADOWAUDIT_CLOUD_URL.replace(/\/$/, '')}/api/scan`
  : 'https://shadowaudit.dev/api/scan';
const CLOUD_DASHBOARD_URL = process.env.SHADOWAUDIT_CLOUD_URL
  ? process.env.SHADOWAUDIT_CLOUD_URL.replace(/\/$/, '')
  : 'https://shadowaudit.dev';
const TOKEN_FILE = path.join(os.homedir(), '.shadowaudit-cloud-token');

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
export function getCloudToken(): string | null {
  try {
    if (!fs.existsSync(TOKEN_FILE)) return null;
    const token = fs.readFileSync(TOKEN_FILE, 'utf-8').trim();
    return token || null;
  } catch {
    return null;
  }
}

/**
 * Stores the cloud API token to ~/.shadowaudit-cloud-token.
 */
export function setCloudToken(token: string): void {
  fs.writeFileSync(TOKEN_FILE, token.trim(), { mode: 0o600 });
  logger.success(`Cloud token saved to ${TOKEN_FILE}`);
}

/**
 * Uploads scan results to the shadowaudit.dev dashboard.
 *
 * Returns a CloudUploadResult with the URL of the scan on the dashboard,
 * or an error message if the upload failed.
 */
export async function uploadScan(
  payload: CloudScanPayload,
): Promise<CloudUploadResult> {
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

    const data = await response.json() as { url?: string };
    return {
      success: true,
      url: data.url || CLOUD_DASHBOARD_URL,
    };
  } catch (err) {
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
export function printUpgradeTrigger(uploadResult?: CloudUploadResult): void {
  if (uploadResult && uploadResult.success && uploadResult.url) {
    logger.info(`→ View this scan on the dashboard: ${uploadResult.url}`);
  } else if (uploadResult && !uploadResult.success) {
    logger.warn(`→ Cloud upload failed: ${uploadResult.error}`);
    logger.info(`→ View trend history & share with your team: ${CLOUD_DASHBOARD_URL} (Pro)`);
  } else {
    logger.info(`→ View trend history & share with your team: ${CLOUD_DASHBOARD_URL} (Pro)`);
  }
}
