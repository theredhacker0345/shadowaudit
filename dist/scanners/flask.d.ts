import { Route } from '../types';
/**
 * Parse a Python source string and return the Flask routes detected in it.
 *
 * v1.0.3: Added Blueprint url_prefix detection.
 * When a Blueprint is created with url_prefix='/api/v1', all routes
 * decorated with @bp_name.route() get that prefix prepended.
 *
 * Also detects app.register_blueprint(bp, url_prefix='/api/v2') form.
 */
export declare function parseRoutesFromFlask(code: string, filename: string, authPatterns: string[]): Promise<Route[]>;
/**
 * Recursively scan a directory for Flask route definitions.
 *
 * Detects @app.route('/path') and @bp.route('/path') decorators.
 * Supports methods=['GET', 'POST'] parameter for multi-method routes.
 * Converts Flask <param> syntax to {param}.
 */
export declare function scanFlask(dir: string, ignore: string[], authPatterns: string[], concurrency?: number): Promise<Route[]>;
export default scanFlask;
//# sourceMappingURL=flask.d.ts.map