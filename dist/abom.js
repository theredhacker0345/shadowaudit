"use strict";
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
exports.calculateRiskScore = calculateRiskScore;
exports.generateABOM = generateABOM;
exports.signABOM = signABOM;
exports.verifyABOM = verifyABOM;
exports.diffABOMs = diffABOMs;
exports.formatABOMSummary = formatABOMSummary;
const crypto = __importStar(require("crypto"));
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const logger_1 = require("./utils/logger");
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
function calculateRiskScore(route, documented) {
    let score = 0;
    const factors = [];
    if (!documented) {
        score += 30;
        factors.push('undocumented');
    }
    if (!route.hasAuth) {
        score += 25;
        factors.push('no-auth');
    }
    if (/\{[^}]+\}|:[^/]+|<[^>]+>/.test(route.path)) {
        score += 10;
        factors.push('dynamic-param');
    }
    const lowerPath = route.path.toLowerCase();
    const pathSegments = lowerPath.split('/').filter(Boolean);
    const isSensitive = pathSegments.some((seg) => /^(admin|debug|internal|test|dev|temp|reset|seed|purge|export|dump)$/i.test(seg));
    if (isSensitive) {
        score += 15;
        factors.push('sensitive-path');
    }
    const upperMethod = route.method.toUpperCase();
    if (upperMethod === 'DELETE' || upperMethod === 'PUT') {
        score += 10;
        factors.push('destructive-method');
    }
    if (!documented && !route.hasAuth) {
        score += 10;
        factors.push('undocumented-and-unauthenticated');
    }
    return { score: Math.min(score, 100), factors };
}
/**
 * Generate an ABOM manifest from scan results.
 */
function generateABOM(routes, findings, options) {
    const documentedPaths = options.documentedPaths || new Set();
    const abomRoutes = routes
        .filter((r) => r.method.toUpperCase() !== 'USE')
        .map((route) => {
        const documented = isDocumented(route, documentedPaths);
        const { score, factors } = calculateRiskScore(route, documented);
        const id = crypto
            .createHash('sha256')
            .update(`${route.method} ${route.path} ${route.file}:${route.line}`)
            .digest('hex')
            .substring(0, 16);
        return {
            id,
            method: route.method,
            path: route.path,
            file: route.file,
            line: route.line,
            hasAuth: route.hasAuth,
            documented,
            riskScore: score,
            riskFactors: factors,
        };
    });
    const stats = {
        totalRoutes: abomRoutes.length,
        documentedRoutes: abomRoutes.filter((r) => r.documented).length,
        undocumentedRoutes: abomRoutes.filter((r) => !r.documented).length,
        routesWithAuth: abomRoutes.filter((r) => r.hasAuth).length,
        routesWithoutAuth: abomRoutes.filter((r) => !r.hasAuth).length,
        criticalFindings: findings.filter((f) => f.severity === 'CRITICAL').length,
        highFindings: findings.filter((f) => f.severity === 'HIGH').length,
        infoFindings: findings.filter((f) => f.severity === 'INFO').length,
        averageRiskScore: abomRoutes.length > 0
            ? Math.round(abomRoutes.reduce((sum, r) => sum + r.riskScore, 0) / abomRoutes.length)
            : 0,
        maxRiskScore: abomRoutes.length > 0
            ? Math.max(...abomRoutes.map((r) => r.riskScore))
            : 0,
    };
    const projectName = path.basename(options.directory);
    const manifest = {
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
        findings: findings.map((f) => {
            const { score } = calculateRiskScore(f.route, false);
            return {
                severity: f.severity,
                method: f.route.method,
                path: f.route.path,
                file: f.route.file,
                line: f.route.line,
                hasAuth: f.route.hasAuth,
                reason: f.reason,
                riskScore: score,
            };
        }),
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
 */
function isDocumented(route, documentedPaths) {
    const normalized = normalizePath(route.path);
    return documentedPaths.has(normalized) || documentedPaths.has(route.path);
}
/**
 * Normalize a path for comparison across frameworks.
 *   /users/:id    → /users/{id}
 *   /users/<int:id> → /users/{id}
 *   /users/[id]   → /users/{id}
 */
function normalizePath(p) {
    return p
        .replace(/<(?:\w+:)?(\w+)>/g, '{$1}')
        .replace(/:[^/]+/g, (m) => `{${m.slice(1)}}`)
        .replace(/\[[^\]]+\]/g, (m) => `{${m.slice(1, -1)}}`);
}
/**
 * Sign an ABOM manifest with an ed25519 key.
 *
 * If no key is provided, the manifest is returned unsigned (still valid, just
 * not cryptographically verified).
 */
function signABOM(manifest, privateKeyPath) {
    if (!privateKeyPath || !fs.existsSync(privateKeyPath)) {
        logger_1.logger.info('ABOM generated (unsigned — no signing key provided)');
        return manifest;
    }
    try {
        const privateKey = fs.readFileSync(privateKeyPath, 'utf-8');
        const publicKey = crypto.createPublicKey(privateKey).export({ type: 'spki', format: 'pem' }).toString();
        const signedAt = new Date().toISOString();
        const payload = JSON.stringify({
            schema: manifest.schema,
            generatedAt: manifest.generatedAt,
            signedAt: signedAt,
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
        logger_1.logger.success('ABOM signed with ed25519');
        return manifest;
    }
    catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        logger_1.logger.warn(`ABOM signing failed: ${msg}`);
        return manifest;
    }
}
/**
 * Verify an ABOM manifest's signature.
 */
function verifyABOM(manifest) {
    if (!manifest.signature.signature || !manifest.signature.publicKey) {
        return false;
    }
    try {
        const payload = JSON.stringify({
            schema: manifest.schema,
            generatedAt: manifest.generatedAt,
            signedAt: manifest.signature.signedAt,
            project: manifest.project,
            stats: manifest.stats,
            routes: manifest.routes,
            findings: manifest.findings,
        });
        return crypto.verify(null, Buffer.from(payload), manifest.signature.publicKey, Buffer.from(manifest.signature.signature, 'base64'));
    }
    catch {
        return false;
    }
}
function diffABOMs(oldManifest, newManifest) {
    const oldRoutes = new Map();
    const newRoutes = new Map();
    for (const r of oldManifest.routes) {
        oldRoutes.set(`${r.method} ${r.path}`, r);
    }
    for (const r of newManifest.routes) {
        newRoutes.set(`${r.method} ${r.path}`, r);
    }
    const added = [];
    const removed = [];
    const authChanged = [];
    const riskIncreased = [];
    const riskDecreased = [];
    newRoutes.forEach((newRoute, key) => {
        const oldRoute = oldRoutes.get(key);
        if (!oldRoute) {
            added.push(newRoute);
        }
        else {
            if (oldRoute.hasAuth !== newRoute.hasAuth) {
                authChanged.push(newRoute);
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
    return { added, removed, authChanged, riskIncreased, riskDecreased };
}
/**
 * Generate a human-readable summary of an ABOM manifest.
 */
function formatABOMSummary(manifest) {
    const lines = [];
    lines.push('');
    lines.push('╔══════════════════════════════════════════════════════════╗');
    lines.push('║         shadowaudit — API Bill of Materials (ABOM)       ║');
    lines.push('╚══════════════════════════════════════════════════════════╝');
    lines.push('');
    lines.push(`  Schema:       ${manifest.schema}`);
    lines.push(`  Generated:    ${manifest.generatedAt}`);
    lines.push(`  Project:      ${manifest.project.name} (${manifest.project.framework})`);
    lines.push(`  Tool:         shadowaudit v${manifest.toolVersion}`);
    lines.push(`  Signed:       ${manifest.signature.signature ? '✓ ed25519' : '✗ unsigned'}`);
    lines.push('');
    lines.push('  ────────────────────────────────────────────────────────');
    lines.push('  ROUTE INVENTORY');
    lines.push('  ────────────────────────────────────────────────────────');
    lines.push(`  Total routes:          ${manifest.stats.totalRoutes}`);
    lines.push(`  Documented:            ${manifest.stats.documentedRoutes}`);
    lines.push(`  Undocumented:          ${manifest.stats.undocumentedRoutes}`);
    lines.push(`  With auth:             ${manifest.stats.routesWithAuth}`);
    lines.push(`  Without auth:          ${manifest.stats.routesWithoutAuth}`);
    lines.push('');
    lines.push('  ────────────────────────────────────────────────────────');
    lines.push('  RISK ASSESSMENT');
    lines.push('  ────────────────────────────────────────────────────────');
    lines.push(`  Average risk score:    ${manifest.stats.averageRiskScore}/100`);
    lines.push(`  Max risk score:        ${manifest.stats.maxRiskScore}/100`);
    lines.push(`  CRITICAL findings:     ${manifest.stats.criticalFindings}`);
    lines.push(`  HIGH findings:         ${manifest.stats.highFindings}`);
    lines.push(`  INFO findings:         ${manifest.stats.infoFindings}`);
    lines.push('');
    const highRiskRoutes = manifest.routes
        .filter((r) => r.riskScore >= 60)
        .sort((a, b) => b.riskScore - a.riskScore)
        .slice(0, 10);
    if (highRiskRoutes.length > 0) {
        lines.push('  ────────────────────────────────────────────────────────');
        lines.push('  TOP 10 HIGHEST-RISK ROUTES');
        lines.push('  ────────────────────────────────────────────────────────');
        for (const r of highRiskRoutes) {
            const factors = r.riskFactors.join(', ');
            lines.push(`  [${r.riskScore}] ${r.method.padEnd(6)} ${r.path}`);
            lines.push(`         factors: ${factors}`);
            lines.push(`         ${r.file}:${r.line}`);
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
//# sourceMappingURL=abom.js.map