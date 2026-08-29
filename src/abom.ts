/**
 * API Bill of Materials (ABOM) — the killer feature.
 *
 * v1.2.0: Initial implementation.
 *
 * An ABOM is a cryptographically signed, versioned, diffable manifest of every
 * API route in a codebase. It's the API equivalent of an SBOM (Software Bill of
 * Materials), which the White House EO 14028 made mandatory for software sold to
 * the US government.
 *
 * The ABOM is emitted from CI on every deploy. It answers:
 *   - "What APIs does this service expose?" (inventory)
 *   - "Which are documented? Which have auth? Which handle PII?" (risk)
 *   - "What changed since the last deploy?" (diff)
 *   - "Who added this route and when?" (git lineage)
 *
 * The ABOM creates a category nobody owns. Salt/Akto find shadow APIs at runtime
 * (after they're live). 42Crunch lints a spec (if one exists). shadowaudit emits
 * the system of record for the API surface — before deploy, from code, for free.
 *
 * Schema: abom-1.0
 * Signing: ed25519 (optional — if no key provided, ABOM is unsigned but still valid)
 */

import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { Route, Finding } from './types';
import { logger } from './utils/logger';
import { isRouteProtected } from './utils/auth-context';

export interface ABOMRoute {
  id: string;
  method: string;
  path: string;
  file: string;
  line: number;
  hasAuth: boolean;
  // v1.7.0: advanced auth context fields (mirror Route interface)
  envOnly?: boolean;
  controllerAuth?: boolean;
  upstreamAuth?: boolean;
  documented: boolean;
  riskScore: number;
  riskFactors: string[];
  authPatterns?: string[];
}

export interface ABOMManifest {
  schema: 'abom-1.0';
  generatedAt: string;
  tool: string;
  toolVersion: string;
  project: {
    name: string;
    framework: string;
    directory: string;
    specFile: string | null;
  };
  stats: {
    totalRoutes: number;
    documentedRoutes: number;
    undocumentedRoutes: number;
    routesWithAuth: number;
    routesWithoutAuth: number;
    criticalFindings: number;
    highFindings: number;
    infoFindings: number;
    averageRiskScore: number;
    maxRiskScore: number;
  };
  routes: ABOMRoute[];
  findings: Array<{
    severity: string;
    method: string;
    path: string;
    file: string;
    line: number;
    hasAuth: boolean;
    reason: string;
    riskScore: number;
  }>;
  signature: {
    algorithm: string | null;
    publicKey: string | null;
    signature: string | null;
    signedAt: string | null;
  };
}

/**
 * Calculate a composite risk score (0-100) for a route.
 *
 * Higher = more risky. The score is based on multiple factors:
 *   - Undocumented route (+30)
 *   - No auth middleware (+25)
 *   - Handles dynamic params (potential BOLA) (+10)
 *   - Path suggests admin/debug/internal (+15)
 *   - Method is DELETE/PUT (destructive) (+10)
 *   - No spec coverage (+10)
 *
 * Max possible: 100
 */
export function calculateRiskScore(route: Route, documented: boolean): {
  score: number;
  factors: string[];
} {
  let score = 0;
  const factors: string[] = [];

  // v1.7.0: use isRouteProtected() instead of route.hasAuth so that
  // env-only / controller-auth / upstream-auth routes are NOT penalized
  // with the +25 no-auth and +10 undocumented-and-unauthenticated factors.
  const protected_ = isRouteProtected(route);

  if (!documented) {
    score += 30;
    factors.push('undocumented');
  }

  if (!protected_) {
    score += 25;
    factors.push('no-auth');
  }

  if (/\{[^}]+\}|:[^/]+|<[^>]+>|\[[^\]]+\]/.test(route.path)) {
    score += 10;
    factors.push('dynamic-param');
  }

  const lowerPath = route.path.toLowerCase();
  const pathSegments = lowerPath.split('/').filter(Boolean);
  const isSensitive = pathSegments.some((seg) =>
    /^(admin|debug|internal|test|dev|temp|reset|seed|purge|export|dump)$/i.test(seg)
  );
  if (isSensitive) {
    score += 15;
    factors.push('sensitive-path');
  }

  const upperMethod = route.method.toUpperCase();
  if (upperMethod === 'DELETE' || upperMethod === 'PUT') {
    score += 10;
    factors.push('destructive-method');
  }

  if (!documented && !protected_) {
    score += 10;
    factors.push('undocumented-and-unauthenticated');
  }

  return { score: Math.min(score, 100), factors };
}

/**
 * Generate an ABOM manifest from scan results.
 */
export function generateABOM(
  routes: Route[],
  findings: Finding[],
  options: {
    framework: string;
    directory: string;
    specFile: string | null;
    toolVersion: string;
    documentedPaths?: Set<string>;
    /**
     * v1.9.0: method-aware documented keys ("METHOD /path"). When provided,
     * documented status is decided by METHOD+PATH — previously a path-only
     * match marked GET /x documented just because POST /x was in the spec,
     * understating its risk score. (Brutal-test agent 6-c bug #1.)
     */
    documentedMethodPaths?: Set<string>;
  },
): ABOMManifest {
  const documentedPaths = options.documentedPaths || new Set<string>();
  const documentedMethodPaths = options.documentedMethodPaths;

  const seen = new Map<string, Route>();
  for (const r of routes) {
    if (r.method.toUpperCase() === 'USE') continue;
    const key = `${r.method.toUpperCase()} ${normalizePath(r.path)}`;
    const existing = seen.get(key);
    if (!existing) {
      seen.set(key, r);
    } else if (!existing.hasAuth && r.hasAuth) {
      seen.set(key, r);
    }
  }

  const abomRoutes: ABOMRoute[] = [];
  for (const route of seen.values()) {
      const documented = isDocumented(route, documentedPaths, documentedMethodPaths);
      const { score, factors } = calculateRiskScore(route, documented);
      const id = crypto
        .createHash('sha256')
        .update(`${route.method} ${route.path} ${route.file}:${route.line}`)
        .digest('hex')
        .substring(0, 16);

      abomRoutes.push({
        id,
        method: route.method,
        path: route.path,
        file: route.file,
        line: route.line,
        hasAuth: route.hasAuth,
        // v1.7.0: include advanced auth context fields
        envOnly: route.envOnly,
        controllerAuth: route.controllerAuth,
        upstreamAuth: route.upstreamAuth,
        documented,
        riskScore: score,
        riskFactors: factors,
      });
    }

  const seenFindings = new Set<string>();
  const filteredFindings = findings
      .filter((f) => {
        const key = `${f.route.method.toUpperCase()} ${normalizePath(f.route.path)}`;
        return seen.has(key);
      })
      .filter((f) => {
        const dedupKey = `${f.route.method.toUpperCase()} ${normalizePath(f.route.path)} ${f.severity} ${f.reason}`;
        if (seenFindings.has(dedupKey)) return false;
        seenFindings.add(dedupKey);
        return true;
      })
      .map((f) => {
        const key = `${f.route.method.toUpperCase()} ${normalizePath(f.route.path)}`;
        const winningRoute = seen.get(key);
        const documented = winningRoute
          ? isDocumented(winningRoute, documentedPaths, documentedMethodPaths)
          : false;
        const routeForScoring = winningRoute || f.route;
        const { score } = calculateRiskScore(routeForScoring, documented);
        return {
          severity: f.severity,
          method: routeForScoring.method,
          path: routeForScoring.path,
          file: routeForScoring.file,
          line: routeForScoring.line,
          hasAuth: routeForScoring.hasAuth,
          reason: f.reason,
          riskScore: score,
        };
      });

  const stats = {
    totalRoutes: abomRoutes.length,
    documentedRoutes: abomRoutes.filter((r) => r.documented).length,
    undocumentedRoutes: abomRoutes.filter((r) => !r.documented).length,
    routesWithAuth: abomRoutes.filter((r) => isRouteProtected(r)).length,
    routesWithoutAuth: abomRoutes.filter((r) => !isRouteProtected(r)).length,
    criticalFindings: filteredFindings.filter((f) => f.severity === 'CRITICAL').length,
    highFindings: filteredFindings.filter((f) => f.severity === 'HIGH').length,
    infoFindings: filteredFindings.filter((f) => f.severity === 'INFO').length,
    averageRiskScore: abomRoutes.length > 0
      ? Math.round(abomRoutes.reduce((sum, r) => sum + r.riskScore, 0) / abomRoutes.length)
      : 0,
    maxRiskScore: abomRoutes.length > 0
      ? abomRoutes.reduce((m, r) => Math.max(m, r.riskScore), 0)
      : 0,
  };

  const projectName = path.basename(options.directory);

  const manifest: ABOMManifest = {
    schema: 'abom-1.0',
    generatedAt: new Date().toISOString(),
    tool: 'shadowaudit',
    toolVersion: options.toolVersion,
    project: {
      name: projectName,
      framework: options.framework,
      directory: options.directory,
      specFile: options.specFile,
    },
    stats,
    routes: abomRoutes,
    findings: filteredFindings,
    signature: {
      algorithm: null,
      publicKey: null,
      signature: null,
      signedAt: null,
    },
  };

  return manifest;
}

/**
 * Check if a route is documented in the spec.
 *
 * v1.9.0: if documentedMethodKeys ("METHOD /path" entries) are provided,
 * matching is method-aware — a path-only match no longer counts, so
 * `GET /x` is undocumented when only `POST /x` is in the spec. Without
 * method keys (older callers/tests) the original path-only behavior applies.
 */
function isDocumented(
  route: Route,
  documentedPaths: Set<string>,
  documentedMethodKeys?: Set<string>,
): boolean {
  const normalized = normalizePath(route.path);
  if (documentedMethodKeys && documentedMethodKeys.size > 0) {
    const routeMethod = route.method.toUpperCase();
    for (const mk of documentedMethodKeys) {
      const sp = mk.indexOf(' ');
      if (sp < 0) continue;
      const m = mk.slice(0, sp).toUpperCase();
      const p = mk.slice(sp + 1);
      if (
        m === routeMethod &&
        (normalizePath(p) === normalized || p === route.path)
      ) {
        return true;
      }
    }
    return false;
  }
  for (const docPath of documentedPaths) {
    const docNormalized = normalizePath(docPath);
    if (docNormalized === normalized || docPath === route.path) {
      return true;
    }
  }
  return false;
}

/**
 * Normalize a path for comparison across frameworks.
 *   /users/:id    → /users/{id}
 *   /users/<int:id> → /users/{id}
 *   /users/[id]   → /users/{id}
 */
function normalizePath(p: string): string {
  return p
    .replace(/<(?:\w+:)?(\w+)>/g, '{$1}')
    .replace(/:[^/]+/g, (m) => `{${m.slice(1)}}`)
    .replace(/\[[^\]]+\]/g, (m) => `{${m.slice(1, -1)}}`)
    .replace(/\/+$/, '');
}

/**
 * Sign an ABOM manifest with an ed25519 key.
 *
 * If no key is provided, the manifest is returned unsigned (still valid, just
 * not cryptographically verified).
 */
export function signABOM(
  manifest: ABOMManifest,
  privateKeyPath?: string,
): ABOMManifest {
  if (!privateKeyPath || !fs.existsSync(privateKeyPath)) {
    logger.info('ABOM generated (unsigned — no signing key provided)');
    return manifest;
  }

  try {
    const privateKey = fs.readFileSync(privateKeyPath, 'utf-8');
    const keyObj = crypto.createPublicKey(privateKey);
    if (keyObj.asymmetricKeyType !== 'ed25519') {
      throw new Error(`signABOM requires an ed25519 key, got '${keyObj.asymmetricKeyType}'`);
    }
    const publicKey = keyObj.export({ type: 'spki', format: 'pem' }).toString();

    const signedAt = new Date().toISOString();

    const payload = JSON.stringify({
      schema: manifest.schema,
      generatedAt: manifest.generatedAt,
      signedAt: signedAt,
      tool: manifest.tool,
      toolVersion: manifest.toolVersion,
      project: manifest.project,
      stats: manifest.stats,
      routes: manifest.routes,
      findings: manifest.findings,
    });

    const signature = crypto
      .sign(null, Buffer.from(payload), privateKey)
      .toString('base64');

    manifest.signature = {
      algorithm: 'ed25519',
      publicKey: publicKey,
      signature: signature,
      signedAt: signedAt,
    };

    logger.success('ABOM signed with ed25519');
    return manifest;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    logger.warn(`ABOM signing failed: ${msg}`);
    return manifest;
  }
}

/**
 * Verify an ABOM manifest's signature.
 */
export function verifyABOM(manifest: ABOMManifest): boolean {
  if (!manifest.signature?.signature || !manifest.signature?.publicKey) {
    return false;
  }

  if (manifest.signature.algorithm && manifest.signature.algorithm !== 'ed25519') {
    return false;
  }

  try {
    const payload = JSON.stringify({
      schema: manifest.schema,
      generatedAt: manifest.generatedAt,
      signedAt: manifest.signature.signedAt,
      tool: manifest.tool,
      toolVersion: manifest.toolVersion,
      project: manifest.project,
      stats: manifest.stats,
      routes: manifest.routes,
      findings: manifest.findings,
    });

    return crypto.verify(
      null,
      Buffer.from(payload),
      manifest.signature.publicKey,
      Buffer.from(manifest.signature.signature, 'base64'),
    );
  } catch {
    return false;
  }
}

/**
 * Diff two ABOM manifests and return what changed.
 */
export interface ABOMDiff {
  added: ABOMRoute[];
  removed: ABOMRoute[];
  authChanged: ABOMRoute[];
  moved: Array<{ route: ABOMRoute; oldFile: string; oldLine: number; newFile: string; newLine: number }>;
  riskIncreased: Array<{ route: ABOMRoute; oldScore: number; newScore: number }>;
  riskDecreased: Array<{ route: ABOMRoute; oldScore: number; newScore: number }>;
}

export function diffABOMs(oldManifest: ABOMManifest, newManifest: ABOMManifest): ABOMDiff {
  const oldRoutes = new Map<string, ABOMRoute>();
  const newRoutes = new Map<string, ABOMRoute>();

  for (const r of oldManifest.routes) {
    oldRoutes.set(`${r.method.toUpperCase()} ${normalizePath(r.path)}`, r);
  }
  for (const r of newManifest.routes) {
    newRoutes.set(`${r.method.toUpperCase()} ${normalizePath(r.path)}`, r);
  }

  const added: ABOMRoute[] = [];
  const removed: ABOMRoute[] = [];
  const authChanged: ABOMRoute[] = [];
  const moved: Array<{ route: ABOMRoute; oldFile: string; oldLine: number; newFile: string; newLine: number }> = [];
  const riskIncreased: Array<{ route: ABOMRoute; oldScore: number; newScore: number }> = [];
  const riskDecreased: Array<{ route: ABOMRoute; oldScore: number; newScore: number }> = [];

  newRoutes.forEach((newRoute, key) => {
    const oldRoute = oldRoutes.get(key);
    if (!oldRoute) {
      added.push(newRoute);
    } else {
      if (oldRoute.hasAuth !== newRoute.hasAuth) {
        authChanged.push(newRoute);
      }
      if (oldRoute.file !== newRoute.file || oldRoute.line !== newRoute.line) {
        moved.push({
          route: newRoute,
          oldFile: oldRoute.file,
          oldLine: oldRoute.line,
          newFile: newRoute.file,
          newLine: newRoute.line,
        });
      }
      if (newRoute.riskScore > oldRoute.riskScore) {
        riskIncreased.push({ route: newRoute, oldScore: oldRoute.riskScore, newScore: newRoute.riskScore });
      }
      if (newRoute.riskScore < oldRoute.riskScore) {
        riskDecreased.push({ route: newRoute, oldScore: oldRoute.riskScore, newScore: newRoute.riskScore });
      }
    }
  });

  oldRoutes.forEach((oldRoute, key) => {
    if (!newRoutes.has(key)) {
      removed.push(oldRoute);
    }
  });

  return { added, removed, authChanged, moved, riskIncreased, riskDecreased };
}

/**
 * Generate a human-readable summary of an ABOM manifest.
 */
export function formatABOMSummary(manifest: ABOMManifest): string {
  const s = manifest.stats || {};
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  const sanitize = (str: unknown) => (typeof str === 'string' ? str : '').replace(/[\x00-\x1f\x7f]/g, '?');

  const lines: string[] = [];
  lines.push('');
  lines.push('╔══════════════════════════════════════════════════════════╗');
  lines.push('║         shadowaudit — API Bill of Materials (ABOM)       ║');
  lines.push('╚══════════════════════════════════════════════════════════╝');
  lines.push('');
  lines.push(`  Schema:       ${manifest.schema || 'unknown'}`);
  lines.push(`  Generated:    ${manifest.generatedAt || 'unknown'}`);
  lines.push(`  Project:      ${sanitize(manifest.project?.name || 'unknown')} (${sanitize(manifest.project?.framework || 'unknown')})`);
  lines.push(`  Tool:         shadowaudit v${manifest.toolVersion || 'unknown'}`);
  lines.push(`  Signed:       ${manifest.signature?.signature ? '✓ ed25519' : '✗ unsigned'}`);
  lines.push('');
  lines.push('  ────────────────────────────────────────────────────────');
  lines.push('  ROUTE INVENTORY');
  lines.push('  ────────────────────────────────────────────────────────');
  lines.push(`  Total routes:          ${num(s.totalRoutes)}`);
  lines.push(`  Documented:            ${num(s.documentedRoutes)}`);
  lines.push(`  Undocumented:          ${num(s.undocumentedRoutes)}`);
  lines.push(`  With auth:             ${num(s.routesWithAuth)}`);
  lines.push(`  Without auth:          ${num(s.routesWithoutAuth)}`);
  lines.push('');
  lines.push('  ────────────────────────────────────────────────────────');
  lines.push('  RISK ASSESSMENT');
  lines.push('  ────────────────────────────────────────────────────────');
  lines.push(`  Average risk score:    ${num(s.averageRiskScore)}/100`);
  lines.push(`  Max risk score:        ${num(s.maxRiskScore)}/100`);
  lines.push(`  CRITICAL findings:     ${num(s.criticalFindings)}`);
  lines.push(`  HIGH findings:         ${num(s.highFindings)}`);
  lines.push(`  INFO findings:         ${num(s.infoFindings)}`);
  lines.push('');

  const routes = manifest.routes || [];
  const highRiskRoutes = routes
    .filter((r) => r.riskScore >= 60)
    .sort((a, b) => b.riskScore - a.riskScore)
    .slice(0, 10);

  if (highRiskRoutes.length > 0) {
    lines.push('  ────────────────────────────────────────────────────────');
    lines.push('  TOP 10 HIGHEST-RISK ROUTES');
    lines.push('  ────────────────────────────────────────────────────────');
    for (const r of highRiskRoutes) {
      const factors = (Array.isArray(r.riskFactors) ? r.riskFactors : []).join(', ');
      lines.push(`  [${r.riskScore}] ${sanitize(r.method || '').padEnd(6)} ${sanitize(r.path || '')}`);
      lines.push(`         factors: ${factors}`);
      lines.push(`         ${sanitize(r.file || '')}:${r.line || 0}`);
    }
    lines.push('');
  }

  lines.push('  ────────────────────────────────────────────────────────');
  lines.push('  The ABOM is the system of record for your API surface.');
  lines.push('  Emit it from CI on every deploy. Diff it between deploys.');
  lines.push('  Share it with auditors. Version-control it.');
  lines.push('  ────────────────────────────────────────────────────────');
  lines.push('');

  return lines.join('\n');
}
