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

import { logger } from './utils/logger';
import chalk from 'chalk';

const SHARE_API_URL = process.env.SHADOWAUDIT_SHARE_URL
  ? `${process.env.SHADOWAUDIT_SHARE_URL.replace(/\/$/, '')}/api/share`
  : 'https://shadowaudit-dashboard.arifubaid0345.workers.dev/api/share';
const SHARE_BASE_URL = process.env.SHADOWAUDIT_SHARE_URL
  ? process.env.SHADOWAUDIT_SHARE_URL.replace(/\/$/, '')
  : 'https://shadowaudit-dashboard.arifubaid0345.workers.dev';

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
export async function createShareReport(payload: SharePayload): Promise<ShareResult> {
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

    const data = await response.json() as { shareId?: string };
    if (!data.shareId) {
      return { success: false, error: 'No shareId in response' };
    }

    return {
      success: true,
      shareId: data.shareId,
      url: `${SHARE_BASE_URL}/share/${data.shareId}`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { success: false, error: msg };
  }
}

/**
 * Prints the share result to the terminal.
 */
export function printShareResult(result: ShareResult): void {
  if (result.success && result.url) {
    console.log(chalk.green(`  ✓ Shareable report created (expires in 7 days):`));
    console.log(chalk.cyan(`  → ${result.url}`));
  } else {
    console.log(chalk.red(`  ✗ Share failed — run without --share to continue`));
    if (result.error) {
      logger.info(`Share error: ${result.error}`);
    }
  }
}
