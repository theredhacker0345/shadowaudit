import { DocumentedRoute } from '../types';
export interface ParsedSpec {
    openapi?: string;
    swagger?: string;
    basePath?: string;
    servers?: Array<{
        url?: string;
    }>;
    paths?: Record<string, Record<string, unknown> | undefined>;
    [key: string]: unknown;
}
/**
 * Normalizes a route path for cross-format comparison.
 *
 * 1. Converts OpenAPI `{param}` syntax to Express `:param` syntax.
 *      '/api/users/{id}'        → '/api/users/:id'
 *      '/api/{v}/items/{id}'    → '/api/:v/items/:id'
 * 2. Lowercases the entire path so '/API/Users' and '/api/users' compare equal.
 * 3. Strips a trailing slash (unless the path is just '/').
 *
 * Exported now even though only the delta comparator (Prompt 5) consumes it —
 * keeps path-normalization logic in one place and makes it unit-testable.
 */
export declare function normalizePath(routePath: string): string;
/**
 * Parses an OpenAPI 3.x or Swagger 2.0 spec file and returns the list of
 * documented routes in the same shape the express scanner emits, so the two
 * can be diffed by the delta comparator.
 *
 * The function is total — it never throws. On any failure (missing file,
 * unsupported extension, malformed content, unrecognized version) it logs a
 * warning and returns an empty array.
 */
export declare function parseSpec(specPath: string): Promise<DocumentedRoute[]>;
/**
 * Reads and parses a spec file (steps A+B of parseSpec) but returns the raw
 * parsed object instead of extracting routes. Used by the comparator to
 * extract Swagger `basePath` and OpenAPI 3.x `servers[0].url` prefixes that
 * are not part of the `paths` object.
 *
 * Returns null if the file is missing, has an unsupported extension, fails
 * to parse, or is not a valid top-level object. Never throws.
 */
export declare function parseSpecRaw(specPath: string): Promise<ParsedSpec | null>;
export default parseSpec;
//# sourceMappingURL=spec.d.ts.map