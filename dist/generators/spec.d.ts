import { Route, DocumentedRoute } from '../types';
/**
 * Generates an OpenAPI 3.0.3 spec from scanned routes.
 *
 * This is useful when you don't have an existing spec — shadowaudit can
 * generate a stub spec from your code, which you can then review and
 * fill in with response schemas, descriptions, etc.
 *
 * Routes are grouped by path, with each HTTP method becoming an operation
 * under that path. All operations are empty (no schema, no description) —
 * the user fills those in.
 *
 * @param routes The scanned routes to generate a spec from
 * @param title  The API title for the info section
 * @param version The API version (defaults to '1.0.0')
 * @returns A JSON string containing the OpenAPI 3.0.3 spec
 */
export declare function generateSpec(routes: Route[], title?: string, version?: string): string;
/**
 * Converts a generated spec into DocumentedRoute[] for comparison.
 * This lets you run shadowaudit's delta comparator against the generated spec.
 */
export declare function specToDocumentedRoutes(specJson: string): DocumentedRoute[];
export default generateSpec;
//# sourceMappingURL=spec.d.ts.map