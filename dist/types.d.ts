export interface Route {
    method: string;
    path: string;
    file: string;
    line: number;
    hasAuth: boolean;
    envOnly?: boolean;
    controllerAuth?: boolean;
    upstreamAuth?: boolean;
}
export interface Finding {
    route: Route;
    severity: 'CRITICAL' | 'HIGH' | 'INFO';
    reason: string;
}
export interface ScanResult {
    scannedFiles: number;
    totalRoutes: number;
    documentedRoutes: number;
    undocumentedRoutes: number;
    findings: Finding[];
    framework: string;
    scanDurationMs: number;
}
export interface Config {
    spec?: string;
    dir?: string;
    format?: 'table' | 'json' | 'sarif' | 'markdown';
    failOn?: 'critical' | 'high' | 'info';
    authPatterns?: string[];
    ignore?: string[];
}
export interface DocumentedRoute {
    method: string;
    path: string;
}
export interface ComparisonResult {
    scannedRoutes: Route[];
    documentedRoutes: DocumentedRoute[];
    undocumentedRoutes: Route[];
    findings: Finding[];
    stats: {
        total: number;
        documented: number;
        undocumented: number;
        critical: number;
        high: number;
        info: number;
    };
}
export interface MountPoint {
    prefix: string;
    file: string;
    line: number;
    target?: string;
}
//# sourceMappingURL=types.d.ts.map