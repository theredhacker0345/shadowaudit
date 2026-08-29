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
import { Route, Finding } from './types';
export interface ABOMRoute {
    id: string;
    method: string;
    path: string;
    file: string;
    line: number;
    hasAuth: boolean;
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
export declare function calculateRiskScore(route: Route, documented: boolean): {
    score: number;
    factors: string[];
};
/**
 * Generate an ABOM manifest from scan results.
 */
export declare function generateABOM(routes: Route[], findings: Finding[], options: {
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
}): ABOMManifest;
/**
 * Sign an ABOM manifest with an ed25519 key.
 *
 * If no key is provided, the manifest is returned unsigned (still valid, just
 * not cryptographically verified).
 */
export declare function signABOM(manifest: ABOMManifest, privateKeyPath?: string): ABOMManifest;
/**
 * Verify an ABOM manifest's signature.
 */
export declare function verifyABOM(manifest: ABOMManifest): boolean;
/**
 * Diff two ABOM manifests and return what changed.
 */
export interface ABOMDiff {
    added: ABOMRoute[];
    removed: ABOMRoute[];
    authChanged: ABOMRoute[];
    moved: Array<{
        route: ABOMRoute;
        oldFile: string;
        oldLine: number;
        newFile: string;
        newLine: number;
    }>;
    riskIncreased: Array<{
        route: ABOMRoute;
        oldScore: number;
        newScore: number;
    }>;
    riskDecreased: Array<{
        route: ABOMRoute;
        oldScore: number;
        newScore: number;
    }>;
}
export declare function diffABOMs(oldManifest: ABOMManifest, newManifest: ABOMManifest): ABOMDiff;
/**
 * Generate a human-readable summary of an ABOM manifest.
 */
export declare function formatABOMSummary(manifest: ABOMManifest): string;
//# sourceMappingURL=abom.d.ts.map