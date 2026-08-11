import { Route } from '../types';
/**
 * Scans a project for Grape API routes.
 *
 * Looks for:
 *   - lib/api/api.rb (root API class — has prefix/version/mount declarations)
 *   - lib/api/(subfiles).rb (mounted API classes)
 *
 * If lib/api/api.rb exists, it's parsed first to extract global prefix/version
 * and mount declarations. Each mounted class is then parsed with the correct
 * base path.
 *
 * If no api.rb exists but lib/api/*.rb files are present, each file is parsed
 * independently with no global prefix (rare case — standalone Grape apps).
 *
 * @param dir            Project root directory
 * @param ignore         Directories to ignore
 * @param authPatterns   Additional auth patterns (user-configured, for Rails compat)
 * @param concurrency    Parallel file read concurrency
 */
export declare function scanGrape(dir: string, ignore: string[], authPatterns?: string[], concurrency?: number): Promise<Route[]>;
/**
 * Detects whether a project uses Grape by checking for lib/api/api.rb
 * or any files under lib/api/.
 */
export declare function hasGrapeApi(dir: string): boolean;
export default scanGrape;
//# sourceMappingURL=grape.d.ts.map