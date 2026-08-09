import { Route } from '../types';
interface ParsedRoute {
    method: string;
    path: string;
    controllerAction: string;
    isRedirect: boolean;
    line: number;
}
/**
 * Parse a Ruby routes.rb source string into ParsedRoute[].
 *
 * @param code        The full source of routes.rb (or a routes/*.rb subfile)
 * @param filename    Relative path (for reporting)
 * @param baseDir     Absolute path to the project root (for draw(:symbol) resolution)
 */
export declare function parseRoutesFromRuby(code: string, filename: string, baseDir: string): ParsedRoute[];
/**
 * Scans a Rails project for route definitions.
 *
 * Looks for:
 *   - config/routes.rb (main routes file)
 *   - config/routes/(subfiles).rb (subfiles loaded via draw(:symbol))
 *
 * Then runs cross-file auth detection by reading app/controllers/<star>_controller.rb.
 *
 * @param dir            Project root directory
 * @param ignore         Directories to ignore
 * @param authPatterns   Additional auth patterns (user-configured)
 * @param concurrency    Parallel file read concurrency (default 8)
 */
export declare function scanRails(dir: string, ignore: string[], authPatterns: string[], concurrency?: number): Promise<Route[]>;
export default scanRails;
//# sourceMappingURL=rails.d.ts.map