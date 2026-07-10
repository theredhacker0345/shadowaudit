import { readFile } from 'fs/promises';
import globCb, { GlobOptions } from 'glob';
import * as path from 'path';
import { parse } from '@babel/parser';
import _traverse from '@babel/traverse';
import type { NodePath } from '@babel/traverse';
import type { CallExpression, File, Node } from '@babel/types';
import { Route } from '../types';
import { logger } from '../utils/logger';
import { detectAuthInRoute } from './auth';

// @babel/traverse ships with __esModule:true and exports.default = traverse,
// so `import traverse from '@babel/traverse'` resolves correctly under
// esModuleInterop. We keep the defensive unwrap in case the bundle shape
// changes in a future patch release.
const traverse: typeof _traverse =
  ((_traverse as unknown) as { default?: typeof _traverse }).default ?? _traverse;

// glob v8 exposes a callback-style API; promisify it manually so we get a
// clean Promise<string[]> without depending on @types/glob.
function glob(pattern: string, options: GlobOptions): Promise<string[]> {
  return new Promise((resolve, reject) => {
    globCb(
      pattern,
      options,
      (err: Error | null, matches: string[] | undefined) => {
        if (err) reject(err);
        else resolve(matches ?? []);
      },
    );
  });
}

const HTTP_METHODS = new Set<string>([
  'get',
  'post',
  'put',
  'delete',
  'patch',
  'all',
  'use',
]);

const CHAIN_METHODS = new Set<string>([
  'get',
  'post',
  'put',
  'delete',
  'patch',
  'all',
]);

interface MemberWithIdentProp {
  property: { name: string };
  computed: boolean;
  object: Node | null;
}

interface StringLitNode {
  type: 'StringLiteral';
  value: string;
}

function isMemberCall(node: Node | undefined | null): node is CallExpression & {
  callee: MemberWithIdentProp;
} {
  if (!node || node.type !== 'CallExpression') return false;
  const callee = node.callee as Node | undefined;
  if (!callee || callee.type !== 'MemberExpression') return false;
  const prop = (callee as unknown as { property: Node | null }).property;
  if (!prop || prop.type !== 'Identifier') return false;
  const computed = (callee as unknown as { computed: boolean }).computed;
  return !computed && HTTP_METHODS.has(prop.name);
}

function isRouteCall(node: Node | undefined | null): node is CallExpression & {
  callee: MemberWithIdentProp;
  arguments: [{ value: string }?, ...unknown[]];
} {
  if (!node || node.type !== 'CallExpression') return false;
  const callee = node.callee as Node | undefined;
  if (!callee || callee.type !== 'MemberExpression') return false;
  const prop = (callee as unknown as { property: Node | null }).property;
  if (!prop || prop.type !== 'Identifier' || prop.name !== 'route') return false;
  const computed = (callee as unknown as { computed: boolean }).computed;
  if (computed) return false;
  const firstArg = node.arguments[0] as Node | undefined;
  if (!firstArg || firstArg.type !== 'StringLiteral') return false;
  return true;
}

/**
 * Walks the callee.object chain (the chain of method calls that the current
 * method is invoked on) looking for the `.route('/path')` CallExpression that
 * anchors the chain. Returns the path string if found, null otherwise.
 *
 * For `router.route('/orders').get(handler).post(handler)`:
 *   - starting at `.post(handler)`, callee.object = `.get(handler)` CallExpression
 *   - that is a CallExpression but not a route call → keep walking
 *   - its callee.object = `.route('/orders')` CallExpression → route call! return '/orders'
 */
function findRoutePathInChain(node: CallExpression): string | null {
  let current: Node | null = node;
  while (current && current.type === 'CallExpression') {
    const callee = (current as CallExpression).callee as Node | undefined;
    if (!callee || callee.type !== 'MemberExpression') return null;

    const obj = (callee as unknown as { object: Node | null }).object;
    if (!obj) return null;

    if (obj.type === 'CallExpression') {
      if (isRouteCall(obj)) {
        const routeArg = obj.arguments[0] as unknown as StringLitNode | undefined;
        return routeArg ? routeArg.value : null;
      }
      // Another chained method call — keep walking inward.
      current = obj;
    } else {
      return null;
    }
  }
  return null;
}

function extractRoutes(
  ast: File,
  filename: string,
  fileContent: string,
  authPatterns: string[],
): Route[] {
  const routes: Route[] = [];

  traverse(ast, {
    CallExpression(p: NodePath<CallExpression>) {
      const node = p.node;
      if (!isMemberCall(node)) return;

      const methodName = node.callee.property.name;
      const firstArg = node.arguments[0] as Node | undefined;
      const line: number = node.loc?.start.line ?? 0;

      // PATTERN 1+2 — direct method call with StringLiteral path:
      //   app.get('/path', handler)
      //   router.post('/path', handler)
      if (firstArg && firstArg.type === 'StringLiteral') {
        const routePath = (firstArg as unknown as StringLitNode).value;
        routes.push({
          method: methodName.toUpperCase(),
          path: routePath,
          file: filename,
          line,
          hasAuth: detectAuthInRoute(fileContent, line, routePath, authPatterns),
        });
        return;
      }

      // PATTERN 3+4 — chained method on a `.route('/path')` anchor:
      //   router.route('/path').get(handler).post(handler)
      //   app.route('/path').delete(handler)
      if (CHAIN_METHODS.has(methodName)) {
        const routePath = findRoutePathInChain(node);
        if (routePath !== null) {
          routes.push({
            method: methodName.toUpperCase(),
            path: routePath,
            file: filename,
            line,
            hasAuth: detectAuthInRoute(fileContent, line, routePath, authPatterns),
          });
        }
      }
    },
  });

  return routes;
}

function dedupRoutes(routes: Route[]): Route[] {
  const seen = new Set<string>();
  const result: Route[] = [];
  for (const r of routes) {
    const key = `${r.method}|${r.path}|${r.file}`;
    if (!seen.has(key)) {
      seen.add(key);
      result.push(r);
    }
  }
  return result;
}

function shouldExcludeFile(absPath: string, ignore: string[]): boolean {
  const segments = absPath.split(path.sep);

  // Exclude any path that contains a segment from the ignore array.
  for (const ig of ignore) {
    if (segments.includes(ig)) return true;
  }

  // Exclude files inside __tests__ directories.
  if (segments.includes('__tests__')) return true;

  // Exclude test/spec files.
  const basename = path.basename(absPath);
  if (
    basename.endsWith('.test.ts') ||
    basename.endsWith('.spec.ts') ||
    basename.endsWith('.test.js') ||
    basename.endsWith('.spec.js')
  ) {
    return true;
  }

  return false;
}

/**
 * Parse a single source string and return the routes detected in it.
 *
 * Performs steps B (AST parsing) and C (route detection) only — no file
 * discovery, no deduplication, no sorting. Exposed for unit testing so AST
 * behavior can be verified without writing fixtures to disk.
 *
 * `code` is also fed to `detectAuthInRoute` as the `fileContent` argument
 * so auth detection can scan the surrounding scope of each route.
 */
export async function parseRoutesFromCode(
  code: string,
  filename: string,
  authPatterns: string[] = [],
): Promise<Route[]> {
  let ast: File;
  try {
    ast = parse(code, {
      sourceType: 'module',
      errorRecovery: true,
      plugins: [
        'typescript',
        'jsx',
        'decorators-legacy',
        'classProperties',
        'optionalChaining',
        'nullishCoalescingOperator',
      ],
    });
  } catch {
    logger.warn(`Could not parse: ${filename}`);
    return [];
  }

  return extractRoutes(ast, filename, code, authPatterns);
}

/**
 * Recursively scan a directory for Express.js route definitions.
 *
 * Pipeline:
 *   A. Discover all .js / .ts files (excluding ignore segments, test files,
 *      spec files, and __tests__ directories).
 *   B. Parse each file with @babel/parser (errorRecovery enabled so one bad
 *      file doesn't crash the scan).
 *   C. Walk each AST with @babel/traverse, extracting route definitions.
 *      For each route, run `detectAuthInRoute` against the file content +
 *      `authPatterns` to set `route.hasAuth`.
 *   D. Deduplicate by (method, path, file) — keep first occurrence.
 *   E. Sort by file (alphabetical) then line (ascending).
 */
export async function scanExpress(
  dir: string,
  ignore: string[],
  authPatterns: string[] = [],
): Promise<Route[]> {
  const absDir = path.resolve(dir);
  const allRoutes: Route[] = [];

  let allFiles: string[];
  try {
    allFiles = await glob('**/*.{js,ts}', {
      cwd: absDir,
      absolute: true,
      dot: false,
      nodir: true,
    });
  } catch {
    logger.warn(`Could not scan directory: ${absDir}`);
    return [];
  }

  for (const absPath of allFiles) {
    if (shouldExcludeFile(absPath, ignore)) continue;

    let content: string;
    try {
      content = await readFile(absPath, 'utf-8');
    } catch {
      logger.warn(`Could not read: ${absPath}`);
      continue;
    }

    const relPath = path.relative(absDir, absPath);
    const routes = await parseRoutesFromCode(content, relPath, authPatterns);
    allRoutes.push(...routes);
  }

  const deduped = dedupRoutes(allRoutes);

  deduped.sort((a, b) => {
    if (a.file !== b.file) return a.file < b.file ? -1 : 1;
    return a.line - b.line;
  });

  return deduped;
}

export default scanExpress;
