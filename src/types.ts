export interface Route {
  method: string;        // GET, POST, PUT, DELETE, PATCH
  path: string;          // /api/users/:id
  file: string;          // relative file path
  line: number;          // line number in file
  hasAuth: boolean;      // whether auth middleware detected at route level
  // v1.7.0: Additional auth context layers (best-effort, all optional).
  // These reduce false positives by detecting auth enforced via patterns
  // the basic hasAuth check misses. When any of these are true, the route
  // is NOT counted as a CRITICAL/HIGH finding in the risk score.
  envOnly?: boolean;        // route only mounted in dev/test env (if-block env check)
  controllerAuth?: boolean;  // auth checked inside the handler function body
  upstreamAuth?: boolean;    // auth applied globally via app.use() before this router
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
  spec?: string;                    // path to openapi.json or swagger.yaml
  dir?: string;                     // directory to scan
  format?: 'table' | 'json' | 'sarif' | 'markdown';
  failOn?: 'critical' | 'high' | 'info';
  authPatterns?: string[];          // custom auth middleware names
  ignore?: string[];                // paths to ignore
}

export interface DocumentedRoute {
  method: string;   // uppercase: 'GET', 'POST', etc.
  path: string;     // exactly as written in spec: '/api/users/{id}'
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
  prefix: string;      // '/api/v1' — the mount prefix
  file: string;        // file where app.use() / include_router() is defined
  line: number;        // line number of the mount call
  target?: string;     // variable name or require path of the mounted router
                        // e.g. 'userRouter' or './routes/users'
}
