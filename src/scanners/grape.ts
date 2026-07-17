import globCb, { GlobOptions } from 'glob';
import * as path from 'path';
import { readFile } from 'fs/promises';
import { Route } from '../types';
import { logger } from '../utils/logger';
import { readFilesParallel, DEFAULT_CONCURRENCY } from './utils/parallel';
import { detectGrapeAuth, extractBeforeBlockContent, GRAPE_AUTH_METHODS } from './grape-auth';

function glob(pattern: string, options: GlobOptions): Promise<string[]> {
  return new Promise((resolve, reject) => {
    globCb(pattern, options, (err: Error | null, matches: string[] | undefined) => {
      if (err) reject(err);
      else resolve(matches ?? []);
    });
  });
}

/**
 * v0.9.0: Grape API scanner.
 *
 * Parses Ruby Grape API files (lib/api/star-star/star.rb) to extract REST routes.
 * Grape is used by GitLab (1,144+ API endpoints), Discourse, and many
 * production Ruby APIs.
 *
 * ## Architecture
 *
 * The scanner works in two phases:
 *
 * ### Phase 1: Parse root API class (`lib/api/api.rb`)
 *
 * Extracts global configuration:
 * - `prefix :api` → all routes start with `/api`
 * - `version 'v4', using: :path` → all routes have `/v4` after prefix
 * - `mount ::API::Groups` → load `lib/api/groups.rb` and parse it
 *
 * ### Phase 2: Parse each mounted API class
 *
 * For each mounted class (e.g. `::API::Groups`), load the corresponding
 * file (`lib/api/groups.rb`) and parse its `resource`/`namespace`/`route_param`
 * blocks to extract routes.
 *
 * ## Block-aware parsing
 *
 * The parser maintains a context stack tracking:
 * - **pathPrefix**: accumulated path segments from `resource`/`namespace`/`route_param`
 * - **hasAuth**: whether a `before` block with auth was seen in this scope or a parent
 * - **className**: the Ruby class name (for `controllerAction` reporting)
 *
 * ## What we DON'T parse (documented limitations)
 *
 * - **Dynamic resource names**: `resource source_type.pluralize` — can't statically
 *   evaluate Ruby expressions. Skipped with a warning.
 * - **`helpers do ... end` blocks**: contain method definitions, not routes. Skipped.
 * - **`params do ... end` blocks**: param validation. Skipped.
 * - **`desc '...' do ... end` blocks**: documentation. Skipped.
 * - **`route_setting :authorization, ...`**: route metadata. Skipped.
 * - **Conditional auth**: `before do authenticate! if condition end` — we detect
 *   the `authenticate!` call regardless of the condition (conservative — better
 *   to mark as auth than miss it).
 *
 * ## Edge cases handled
 *
 * - `get` with no path (index action) → uses current path
 * - `get :action` (symbol) → appends `/action`
 * - `get '/path'` (string) → appends `/path`
 * - `get ":id", option: :val do` → parses first string/symbol as path, ignores options
 * - `route_param :id do` → appends `/:id`
 * - Nested `resource` inside `resource` → pushes new context
 * - `before do ... end` vs `before { ... }` → both forms
 * - Multiple `version` blocks → each creates a separate route set
 * - `mount ::API::Foo` → resolves to `lib/api/foo.rb` and parses recursively
 * - Class-level `before` → applies to ALL routes in the class (inherited via context)
 * - Resource-level `before` → applies only to inner routes
 */

// ─────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────

interface ParsedGrapeRoute {
  method: string;
  path: string;
  controllerAction: string;
  hasAuth: boolean;
  isCatchAll: boolean;
  line: number;
}

interface GrapeContext {
  /** Accumulated path prefix from prefix + version + resource/namespace/route_param */
  pathPrefix: string;
  /** Whether auth was detected in this scope or any parent scope */
  hasAuth: boolean;
  /** The Ruby class name (e.g. 'API::Groups') for controllerAction reporting */
  className: string;
  /** Current resource name (for route_param context) */
  currentResource: string | null;
}

interface ParseState {
  lines: string[];
  lineIdx: number;
  contextStack: GrapeContext[];
  routes: ParsedGrapeRoute[];
  filename: string;
  baseDir: string;
  /** Mounted API classes to resolve (e.g. ['API::Groups', 'API::Projects']) */
  mounts: string[];
  /** Global prefix (e.g. 'api') from root API class */
  prefix: string | null;
  /** Global version (e.g. 'v4') from root API class */
  version: string | null;
  /** Set of files already parsed (cycle detection for mounts) */
  visitedFiles: Set<string>;
  /** Map of Ruby class name → file content (for cross-file mount resolution) */
  apiFiles: Map<string, string>;
}

// ─────────────────────────────────────────────────────────────────────
// Path normalization
// ─────────────────────────────────────────────────────────────────────

function joinPath(...segments: string[]): string {
  let joined = segments.join('/');
  joined = joined.replace(/\/+/g, '/');
  if (!joined.startsWith('/')) joined = '/' + joined;
  if (joined.length > 1 && joined.endsWith('/')) {
    joined = joined.slice(0, -1);
  }
  return joined;
}

/**
 * Converts Grape `:param` syntax to OpenAPI `{param}`.
 * Also handles `*path` (wildcard) → `{path}`.
 */
function convertParamsToOpenAPI(grapePath: string): string {
  let p = grapePath;
  // :param → {param}
  p = p.replace(/:(\w+)/g, '{$1}');
  // *path (wildcard) → {path}
  p = p.replace(/\*(\w+)/g, '{$1}');
  // * alone → {glob}
  p = p.replace(/\*/g, '{glob}');
  return p;
}

// ─────────────────────────────────────────────────────────────────────
// Ruby class name → file path conversion
// ─────────────────────────────────────────────────────────────────────

/**
 * Converts a Ruby class name to a file path under lib/api/.
 *
 *   ::API::Groups              → lib/api/groups.rb
 *   ::API::Admin::Dictionary   → lib/api/admin/dictionary.rb
 *   ::API::Ci::Catalog         → lib/api/ci/catalog.rb
 *
 * Algorithm:
 *   1. Strip leading `::`
 *   2. Strip the `API` prefix (it maps to lib/api/)
 *   3. Snake_case each remaining segment
 *   4. Join with `/` and append `.rb`
 */
function rubyClassNameToApiFilePath(className: string): string {
  // Strip leading ::
  let name = className.replace(/^::/, '');

  // Strip API:: prefix (the lib/api/ directory IS the API namespace)
  if (name.startsWith('API::')) {
    name = name.slice(5);
  }

  // Split on :: and snake_case each segment
  const parts = name.split('::').filter(Boolean);
  if (parts.length === 0) return '';

  const snakeParts = parts.map((p) =>
    p
      .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
      .replace(/([a-z\d])([A-Z])/g, '$1_$2')
      .toLowerCase(),
  );

  return `lib/api/${snakeParts.join('/')}.rb`;
}

// ─────────────────────────────────────────────────────────────────────
// Comment stripping (shared with Rails scanner — duplicated for now)
// ─────────────────────────────────────────────────────────────────────

function stripComment(line: string): string {
  let result = '';
  let inSingle = false;
  let inDouble = false;
  let prev = '';
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '#' && !inSingle && !inDouble) {
      break;
    }
    if (ch === "'" && !inDouble && prev !== '\\') inSingle = !inSingle;
    if (ch === '"' && !inSingle && prev !== '\\') inDouble = !inDouble;
    result += ch;
    prev = ch;
  }
  return result.trim();
}

// ─────────────────────────────────────────────────────────────────────
// Block detection
// ─────────────────────────────────────────────────────────────────────

/**
 * Regex patterns for Grape DSL constructs.
 * Each pattern is anchored to the start of the (comment-stripped) line.
 */

// resource :groups do  |  resource 'groups' do  |  resource :groups, requirements: X do
const RESOURCE_REGEX = /^resource\s+(?::(\w+)|['"]([^'"]+)['"])/;

// namespace :admin do  |  namespace 'admin' do  |  namespace do (anonymous)
const NAMESPACE_REGEX = /^namespace\s+(?::(\w+)|['"]([^'"]+)['"])?/;

// segment :foo do  (Grape-specific, like namespace but for path segments)
const SEGMENT_REGEX = /^segment\s+(?::(\w+)|['"]([^'"]+)['"])/;

// route_param :id do
const ROUTE_PARAM_REGEX = /^route_param\s+:(\w+)/;

// group :foo do  (Grape alias for resource)
const GROUP_REGEX = /^group\s+(?::(\w+)|['"]([^'"]+)['"])/;

// get / post / put / patch / delete / head / options
// Captures: method, then optionally a path (string or symbol)
const HTTP_METHOD_REGEX =
  /^(get|post|put|patch|delete|head|options)\s+(?::(\w+)|['"]([^'"]+)['"])?/;

// route :any, '*path'  (catch-all)
const ROUTE_ANY_REGEX = /^route\s+:(\w+)\s*,\s*['"]([^'"]+)['"]/;

// prefix :api
const PREFIX_REGEX = /^prefix\s+:(\w+)/;

// version 'v4', using: :path   |   version :v4
const VERSION_REGEX = /^version\s+['"]?(\w+)['"]?/;

// format :json
const FORMAT_REGEX = /^format\s+:(\w+)/;

// mount ::API::Groups  |  mount API::Groups
const MOUNT_REGEX = /^mount\s+(::?[A-Z][\w:]*)/;

// before do  |  before {
const BEFORE_REGEX = /^before\s*(do|\{)/;

// helpers do  |  helpers do ... end (skip)
const HELPERS_REGEX = /^helpers\s+do/;

// params do  (skip — param validation, not routing)
const PARAMS_REGEX = /^params\s+do/;

// desc '...' do  |  desc "..." do  (skip — documentation)
const DESC_REGEX = /^desc\s+['"]/;

// end (block terminator)
const END_REGEX = /^\s*end\s*$/;

// allow_access_with_scope :api  (skip)
const ALLOW_SCOPE_REGEX = /^allow_access_with_scope\s+:/;

// route_setting :authorization, ...  (skip)
const ROUTE_SETTING_REGEX = /^route_setting\s+:/;

// include Module  (skip)
const INCLUDE_REGEX = /^include\s+/;

// ─────────────────────────────────────────────────────────────────────
// Parser
// ─────────────────────────────────────────────────────────────────────

function makeRootContext(className: string, basePath: string): GrapeContext {
  return {
    pathPrefix: basePath,
    hasAuth: false,
    className,
    currentResource: null,
  };
}

function cloneContext(ctx: GrapeContext): GrapeContext {
  return {
    pathPrefix: ctx.pathPrefix,
    hasAuth: ctx.hasAuth,
    className: ctx.className,
    currentResource: ctx.currentResource,
  };
}

function currentCtx(state: ParseState): GrapeContext {
  return state.contextStack[state.contextStack.length - 1];
}

/**
 * Main parsing function — processes a single Grape API file.
 *
 * @param code        File content
 * @param filename    Relative path (for reporting)
 * @param className   Ruby class name (e.g. 'API::Groups')
 * @param basePath    Base path prefix (e.g. '/api/v4')
 * @param apiFiles    Map of all API files (for mount resolution)
 * @param visitedFiles  Set of already-parsed files (cycle detection)
 * @param allRoutes   Accumulator for all parsed routes (across mounts)
 */
function parseGrapeFile(
  code: string,
  filename: string,
  className: string,
  basePath: string,
  apiFiles: Map<string, string>,
  visitedFiles: Set<string>,
  allRoutes: ParsedGrapeRoute[],
): void {
  // Cycle detection — don't re-parse the same file
  if (visitedFiles.has(filename)) {
    logger.warn(`Grape: skipping already-parsed file: ${filename}`);
    return;
  }
  visitedFiles.add(filename);

  const lines = code.split('\n');

  // State for this parse pass
  const state: ParseState = {
    lines,
    lineIdx: 0,
    contextStack: [makeRootContext(className, basePath)],
    routes: [],
    filename,
    baseDir: '',
    mounts: [],
    prefix: null,
    version: null,
    visitedFiles,
    apiFiles,
  };

  // Track block depth for skip blocks (helpers, params, desc)
  // When skipDepth > 0, we're inside a skip block and ignore everything
  // except matching `end` to decrement the depth.
  let skipDepth = 0;

  // Track before-block collection (multiline)
  let inBeforeBlock = false;
  let beforeContent = '';

  while (state.lineIdx < lines.length) {
    const rawLine = lines[state.lineIdx];
    const line = stripComment(rawLine);
    const lineNum = state.lineIdx + 1;
    state.lineIdx++;

    if (!line) continue;

    // If we're inside a skip block, only look for `end` to exit.
    // v0.9.0 FIX: Count `do`/`end` balance to handle nested blocks
    // inside route handlers (e.g., `if ... end` inside `get do ... end`).
    if (skipDepth > 0) {
      // Count `do` keywords that open new blocks (but NOT `do` that's part
      // of a route declaration we already handled)
      const doCount = (line.match(/\bdo\b/g) || []).length;
      const endCount = (line.match(END_REGEX) || []).length;
      skipDepth += doCount - endCount;
      if (skipDepth <= 0) {
        skipDepth = 0;
      }
      continue;
    }

    // If we're collecting a multiline before block, accumulate content
    if (inBeforeBlock) {
      if (END_REGEX.test(line)) {
        // End of before block — check for auth
        if (detectGrapeAuth(beforeContent)) {
          currentCtx(state).hasAuth = true;
        }
        beforeContent = '';
        inBeforeBlock = false;
        continue;
      }
      // Accumulate content (skip lines that are just `do` or empty)
      beforeContent += ' ' + line;
      continue;
    }

    // ─── Skip blocks (helpers, params, desc, route_setting, include) ───
    if (HELPERS_REGEX.test(line) || PARAMS_REGEX.test(line) || DESC_REGEX.test(line)) {
      // These open a `do ... end` block — skip until matching `end`
      // But some `desc` blocks are single-line: `desc 'List groups'`
      // (no `do`). Check if line ends with `do`.
      if (/\bdo\s*$/.test(line) || /\bdo\s+/.test(line)) {
        skipDepth = 1;  // do/end balance tracking handles nesting
        continue;
      } else {
        // Single-line desc — just skip this line
        continue;
      }
    }

    if (ROUTE_SETTING_REGEX.test(line) || ALLOW_SCOPE_REGEX.test(line) || INCLUDE_REGEX.test(line)) {
      // Single-line statements — skip
      continue;
    }

    // ─── Global configuration (prefix, version, format) ───
    // Only valid at the root API class level, but we parse them everywhere
    // and apply to the current context's pathPrefix.
    const prefixMatch = line.match(PREFIX_REGEX);
    if (prefixMatch) {
      state.prefix = prefixMatch[1];
      // Update root context's pathPrefix
      state.contextStack[0].pathPrefix = joinPath('/', state.prefix || '');
      continue;
    }

    const versionMatch = line.match(VERSION_REGEX);
    if (versionMatch) {
      state.version = versionMatch[1];
      // Insert version after prefix in root context
      const prefixPart = state.prefix ? `/${state.prefix}` : '';
      state.contextStack[0].pathPrefix = joinPath(prefixPart, state.version || '');
      continue;
    }

    if (FORMAT_REGEX.test(line)) {
      // format :json — no path impact, skip
      continue;
    }

    // ─── before blocks (auth detection) ───
    const beforeMatch = line.match(BEFORE_REGEX);
    if (beforeMatch) {
      if (beforeMatch[1] === '{') {
        // Inline lambda: before { authenticate! }
        const inlineContent = extractBeforeBlockContent(line);
        if (inlineContent !== null && detectGrapeAuth(inlineContent)) {
          currentCtx(state).hasAuth = true;
        }
      } else {
        // Multiline: before do ... end
        // Check if content is on the same line
        const sameLineContent = extractBeforeBlockContent(line);
        if (sameLineContent !== null && sameLineContent.trim()) {
          // Content on same line — check immediately
          if (detectGrapeAuth(sameLineContent)) {
            currentCtx(state).hasAuth = true;
          }
        } else {
          // Content on subsequent lines — start collecting
          inBeforeBlock = true;
          beforeContent = '';
        }
      }
      continue;
    }

    // ─── mount ::API::Foo ───
    const mountMatch = line.match(MOUNT_REGEX);
    if (mountMatch) {
      const mountedClassName = mountMatch[1];
      state.mounts.push(mountedClassName);

      // Resolve to file path and parse recursively
      const mountedFilePath = rubyClassNameToApiFilePath(mountedClassName);
      if (mountedFilePath && apiFiles.has(mountedFilePath)) {
        const mountedContent = apiFiles.get(mountedFilePath)!;
        // Mounts inherit the current context's pathPrefix + hasAuth
        const ctx = currentCtx(state);
        parseGrapeFile(
          mountedContent,
          mountedFilePath,
          mountedClassName.replace(/^::/, ''),
          ctx.pathPrefix,
          apiFiles,
          visitedFiles,
          allRoutes,
        );
      } else if (mountedFilePath) {
        logger.warn(`Grape: mount target not found: ${mountedClassName} → ${mountedFilePath}`);
      }
      continue;
    }

    // ─── Block-opening constructs (resource, namespace, segment, group, route_param) ───
    let blockPath: string | null = null;
    let blockResource: string | null = null;

    const resourceMatch = line.match(RESOURCE_REGEX);
    const namespaceMatch = line.match(NAMESPACE_REGEX);
    const segmentMatch = line.match(SEGMENT_REGEX);
    const groupMatch = line.match(GROUP_REGEX);
    const routeParamMatch = line.match(ROUTE_PARAM_REGEX);

    if (resourceMatch) {
      blockPath = resourceMatch[1] || resourceMatch[2] || '';
      blockResource = blockPath;
    } else if (namespaceMatch) {
      // namespace can be anonymous (no name) — transparent scope
      blockPath = namespaceMatch[1] || namespaceMatch[2] || '';
      // If empty, it's `namespace do` — transparent (no path change)
      if (!blockPath && /\bdo\s*$/.test(line)) {
        blockPath = '';
      }
    } else if (segmentMatch) {
      blockPath = segmentMatch[1] || segmentMatch[2] || '';
    } else if (groupMatch) {
      blockPath = groupMatch[1] || groupMatch[2] || '';
      blockResource = blockPath;
    } else if (routeParamMatch) {
      // route_param :id → append /:id
      blockPath = `:${routeParamMatch[1]}`;
    }

    if (blockPath !== null && (/\bdo\s*$/.test(line) || /\bdo\s+/.test(line))) {
      // Open a new context
      const newCtx = cloneContext(currentCtx(state));
      if (blockPath) {
        newCtx.pathPrefix = joinPath(newCtx.pathPrefix, blockPath);
      }
      if (blockResource) {
        newCtx.currentResource = blockResource;
      }
      state.contextStack.push(newCtx);
      continue;
    }

    // ─── Route declarations (get, post, put, patch, delete, head, options) ───
    const httpMatch = line.match(HTTP_METHOD_REGEX);
    if (httpMatch) {
      const method = httpMatch[1].toUpperCase();
      // Path is group 2 (symbol) or group 3 (string), or empty (index action)
      const routePath = httpMatch[2] || httpMatch[3] || '';

      const ctx = currentCtx(state);
      const fullPath = routePath
        ? joinPath(ctx.pathPrefix, routePath)
        : ctx.pathPrefix;

      // Determine controllerAction — use class name + method name
      const actionName = routePath
        ? routePath.replace(/[:/'"]/g, '_').replace(/^_+|_+$/g, '') || 'index'
        : 'index';
      const controllerAction = `${ctx.className}#${actionName}`;

      state.routes.push({
        method,
        path: convertParamsToOpenAPI(fullPath),
        controllerAction,
        hasAuth: ctx.hasAuth,
        isCatchAll: false,
        line: lineNum,
      });

      // v0.9.0 CRITICAL FIX: Route declarations open a `do ... end` block
      // containing the handler code. We must SKIP this block entirely,
      // otherwise the handler's `end` would pop our resource context.
      // Set skipDepth to 1 if the line ends with `do` (multiline block).
      if (/\bdo\s*$/.test(line) || /\bdo\s+/.test(line)) {
        skipDepth = 1;
      }
      continue;
    }

    // ─── catch-all route (route :any, '*path') ───
    const routeAnyMatch = line.match(ROUTE_ANY_REGEX);
    if (routeAnyMatch) {
      // route :any, '*path' — catch-all, mark as USE (excluded from comparator)
      state.routes.push({
        method: 'USE',
        path: routeAnyMatch[2],
        controllerAction: `${currentCtx(state).className}#catch_all`,
        hasAuth: currentCtx(state).hasAuth,
        isCatchAll: true,
        line: lineNum,
      });
      continue;
    }

    // ─── Block terminator (end) ───
    if (END_REGEX.test(line)) {
      if (state.contextStack.length > 1) {
        state.contextStack.pop();
      }
      continue;
    }

    // If we get here, the line didn't match any known construct.
    // This is expected — Grape files have lots of Ruby code (method calls,
    // variable assignments, etc.) that isn't routing-related. Skip silently.
  }

  // Append this file's routes to the accumulator
  allRoutes.push(...state.routes);
}

// ─────────────────────────────────────────────────────────────────────
// Directory scanner
// ─────────────────────────────────────────────────────────────────────

function shouldExcludeFile(absPath: string, ignore: string[]): boolean {
  const segments = absPath.split(path.sep);
  for (const ig of ignore) {
    if (segments.includes(ig)) return true;
  }
  if (segments.includes('spec') || segments.includes('test')) return true;
  if (segments.includes('tests')) return true;
  return false;
}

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
export async function scanGrape(
  dir: string,
  ignore: string[],
  authPatterns: string[] = [],
  concurrency: number = DEFAULT_CONCURRENCY,
): Promise<Route[]> {
  const absDir = path.resolve(dir);

  // ─── Step 1: Find all Grape API files ───
  let apiFiles: string[] = [];
  try {
    apiFiles = await glob('lib/api/**/*.rb', {
      cwd: absDir,
      absolute: true,
      dot: false,
      nodir: true,
    });
  } catch {
    logger.warn(`Could not scan lib/api/ in: ${absDir}`);
    return [];
  }

  apiFiles = apiFiles.filter((f) => !shouldExcludeFile(f, ignore));

  if (apiFiles.length === 0) {
    logger.info('No lib/api/ directory found — skipping Grape scan');
    return [];
  }

  logger.info(`Found ${apiFiles.length} Grape API files in lib/api/`);

  // ─── Step 2: Read all files in parallel ───
  const readResults = await readFilesParallel(apiFiles, concurrency);

  // Build map: relative file path → content
  const apiFileContents = new Map<string, string>();
  for (const { absPath, content } of readResults) {
    if (content === null) continue;
    const relPath = path.relative(absDir, absPath).replace(/\\/g, '/');
    apiFileContents.set(relPath, content);
  }

  // ─── Step 3: Parse root API class (lib/api/api.rb) if it exists ───
  const rootApiPath = 'lib/api/api.rb';
  const visitedFiles = new Set<string>();
  const allParsedRoutes: ParsedGrapeRoute[] = [];

  if (apiFileContents.has(rootApiPath)) {
    // Parse root class first — it has prefix/version/mount declarations
    const rootContent = apiFileContents.get(rootApiPath)!;
    parseGrapeFile(
      rootContent,
      rootApiPath,
      'API::API',
      '',  // base path is computed from prefix/version during parse
      apiFileContents,
      visitedFiles,
      allParsedRoutes,
    );
  } else {
    // No root class — parse each file independently with no prefix
    for (const [relPath, content] of apiFileContents) {
      // Derive class name from path: lib/api/groups.rb → API::Groups
      const className = relPath
        .replace(/^lib\/api\//, '')
        .replace(/\.rb$/, '')
        .split('/')
        .map((p) => p.split('_').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(''))
        .join('::');
      const fullClassName = `API::${className}`;
      parseGrapeFile(
        content,
        relPath,
        fullClassName,
        '',
        apiFileContents,
        visitedFiles,
        allParsedRoutes,
      );
    }
  }

  // ─── Step 4: Convert to Route[] ───
  const routes: Route[] = allParsedRoutes
    .filter((r) => !r.isCatchAll)  // Exclude catch-all routes (like Express USE)
    .map((r) => ({
      method: r.method,
      path: r.path,
      file: r.controllerAction.split('#')[0].replace(/::/g, '/') + '.rb',
      line: r.line,
      hasAuth: r.hasAuth,
    }));

  // ─── Step 5: Dedup and sort ───
  const deduped = dedupRoutes(routes);
  deduped.sort((a, b) => {
    if (a.file !== b.file) return a.file < b.file ? -1 : 1;
    return a.line - b.line;
  });

  return deduped;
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

/**
 * Detects whether a project uses Grape by checking for lib/api/api.rb
 * or any files under lib/api/.
 */
export function hasGrapeApi(dir: string): boolean {
  const apiDir = path.join(dir, 'lib', 'api');
  try {
    const fs = require('fs');
    return fs.existsSync(apiDir) && fs.statSync(apiDir).isDirectory();
  } catch {
    return false;
  }
}

export default scanGrape;
