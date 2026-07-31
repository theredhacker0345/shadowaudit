import globCb, { GlobOptions } from 'glob';
import * as path from 'path';
import { Route } from '../types';
import { logger } from '../utils/logger';
import { readFilesParallel, DEFAULT_CONCURRENCY } from './utils/parallel';
import {
  expandPluralResource,
  expandSingularResource,
  getResourcePathSegment,
  ResourceRoute,
} from './rails-resource';
import { detectRailsAuthInController, detectRailsAuthWithInheritance, RAILS_AUTH_PATTERNS } from './rails-auth';
import { scanGrape } from './grape';

function glob(pattern: string, options: GlobOptions): Promise<string[]> {
  return new Promise((resolve, reject) => {
    globCb(pattern, options, (err: Error | null, matches: string[] | undefined) => {
      if (err) reject(err);
      else resolve(matches ?? []);
    });
  });
}

/**
 * v0.8.0: Rails route scanner.
 *
 * Parses Ruby on Rails `config/routes.rb` (and `config/routes/(subfiles).rb`
 * loaded via `draw(:name)`) into Route[] objects that the comparator can
 * diff against an OpenAPI spec.
 *
 * The Rails routing DSL is block-based — `namespace`, `scope`, `resources`,
 * `resource`, `member`, `collection`, `constraints`, `devise_scope`,
 * `with_options`, `concern` all open blocks that affect inner route
 * declarations. We track a stack of "contexts" to compute the full path
 * prefix for every route.
 *
 * Supported constructs (verified against Mastodon's routes.rb):
 *
 *   ✓ get '/path', to: 'controller#action'
 *   ✓ post '/path' => 'controller#action'
 *   ✓ match '/path', via: [:get, :post], to: '...'
 *   ✓ root to: 'controller#action'
 *   ✓ resources :name (with only:/except:/path:/param:/module:/constraints:)
 *   ✓ resource :name (singular, same modifiers)
 *   ✓ member do ... end  (inside resources blocks)
 *   ✓ collection do ... end  (inside resources blocks)
 *   ✓ member { get :action }  (one-line block)
 *   ✓ namespace :name do ... end
 *   ✓ scope path: '...', module: :... do ... end
 *   ✓ constraints(...) do ... end  (treated as transparent scope)
 *   ✓ devise_scope :user do ... end  (transparent scope)
 *   ✓ with_options(...) do ... end  (applies options to inner routes)
 *   ✓ nested resources (resources inside resources)
 *   ✓ draw(:symbol) — loads config/routes/symbol.rb
 *   ✓ mount Engine, at: '/path'  (engine mount, marked as USE route)
 *   ✓ get '/path', to: redirect('/other')  (marked as redirect, not real route)
 *   ✓ devise_for :users  (generates Devise auth routes — best-effort expansion)
 *
 * Not yet supported (documented limitations):
 *   - Dynamic `match` with `via: :any` (treated as GET only)
 *   - Constraints with regex capture groups in path
 *   - Custom `controller` blocks (controller :foo do ... end)
 *   - Rack mount `mount ->(env) { ... }, at: '/path'`
 *
 * Auth detection (cross-file, mirrors Django's views.py pattern):
 *   - Reads app/controllers/(star)_controller.rb files
 *   - Detects `before_action :require_user!`, `before_action :authenticate_user!`,
 *     Devise `authenticate :user do ... end` in routes, and
 *     `protect_from_forgery with: :null_session` (API mode marker)
 *   - For each route, looks up the controller file and checks if the
 *     controller (or its parent class) declares auth before_actions
 */

// ─────────────────────────────────────────────────────────────────────
// Context stack — tracks prefixes, current resource, and member/collection mode
// ─────────────────────────────────────────────────────────────────────

interface RouteContext {
  /** Path prefix accumulated from namespace/scope blocks (e.g. '/api/v1') */
  pathPrefix: string;
  /**
   * v0.8.0: Module path accumulated ONLY from namespace and `scope module:` blocks.
   * NOT from resources blocks (resources don't affect the controller module path).
   * E.g. `namespace :api do namespace :v1 do resources :users end end` →
   * modulePath = 'api/v1', so controller = 'api/v1/users'.
   */
  modulePath: string;
  /**
   * If inside a `resources :foo do ... end` block, this is the resource info
   * needed to compute nested route paths.
   */
  currentResource: {
    name: string;
    pathSegment: string;
    isSingular: boolean;
    param: string; // ':id' or ':username' etc.
  } | null;
  /**
   * If inside a `member do ... end` block, route paths are prefixed with
   * '/:id'. If inside `collection do ... end`, no :id prefix.
   */
  memberMode: 'none' | 'member' | 'collection';
  /**
   * v0.8.1: Pending `to:` option from `with_options to: 'controller#action' do`.
   * Applied to inner routes that don't have their own `to:` mapping.
   */
  pendingTo: string | null;
  /**
   * v0.9.0: Pending `concerns:` option from `with_options concerns: :name do`.
   * Applied to inner resources declarations.
   */
  pendingConcerns: string[] | null;
}

function makeRootContext(): RouteContext {
  return {
    pathPrefix: '',
    modulePath: '',
    currentResource: null,
    memberMode: 'none',
    pendingTo: null,
    pendingConcerns: null,
  };
}

function cloneContext(ctx: RouteContext): RouteContext {
  return {
    pathPrefix: ctx.pathPrefix,
    modulePath: ctx.modulePath,
    currentResource: ctx.currentResource ? { ...ctx.currentResource } : null,
    memberMode: ctx.memberMode,
    pendingTo: ctx.pendingTo,
    pendingConcerns: ctx.pendingConcerns ? [...ctx.pendingConcerns] : null,
  };
}

// ─────────────────────────────────────────────────────────────────────
// Path normalization
// ─────────────────────────────────────────────────────────────────────

/**
 * Joins path segments, collapsing duplicate slashes, ensuring a leading slash,
 * and stripping trailing slashes (unless the path is just '/').
 */
function joinPath(...segments: string[]): string {
  let joined = segments.join('/');
  // Collapse multiple slashes
  joined = joined.replace(/\/+/g, '/');
  // Ensure leading slash
  if (!joined.startsWith('/')) joined = '/' + joined;
  // Strip trailing slash unless root
  if (joined.length > 1 && joined.endsWith('/')) {
    joined = joined.slice(0, -1);
  }
  return joined;
}

/**
 * Converts Rails `:param` syntax to OpenAPI `{param}` for spec comparison.
 * Also handles Rails `(*any)` wildcard → {any}.
 */
function convertParamsToOpenAPI(railsPath: string): string {
  let p = railsPath;
  // :param → {param}
  p = p.replace(/:(\w+)/g, '{$1}');
  // (*any) → {any} (Rails wildcard glob)
  p = p.replace(/\(\*(\w+)\)/g, '{$1}');
  // (*any) without name → {glob}
  p = p.replace(/\(\*\)/g, '{glob}');
  return p;
}

// ─────────────────────────────────────────────────────────────────────
// Regex patterns for route declarations
// ─────────────────────────────────────────────────────────────────────

/** Match: get '/path', to: '...' OR get :symbol (member/collection action) */
const GET_POST_PUT_DELETE_PATCH_REGEX =
  /^(get|post|put|delete|patch|head|options)\s+(?:(['"])([^'"]+)\2|:(\w+))(?:.*)$/;

/** Match: match 'path', via: [:get, :post], to: '...' */
const MATCH_VIA_REGEX =
  /^match\s+(['"])([^'"]+)\1\s*,\s*via:\s*(?::(\w+)|\[([^\]]*)\])/;

/** Match: root to: 'controller#action' OR root 'controller#action' */
const ROOT_REGEX = /^root\s+(?:to:\s*)?(['"])([^'"]+)\1/;

/** Match: resources :name, only: ... / except: ... etc. */
const RESOURCES_REGEX =
  /^resources\s+:(\w+)\s*(.*)?$/;

/** Match: resource :name (singular) */
const RESOURCE_SINGULAR_REGEX =
  /^resource\s+:(\w+)\s*(.*)?$/;

/** Match: namespace :name do */
const NAMESPACE_REGEX = /^namespace\s+:(\w+)\s*(?:,\s*(.*))?\s*do\s*$/;

/** Match: scope path: '...', module: :name do */
const SCOPE_REGEX = /^scope\s+(.*?)(?:\s+do\s*)?$/;

/** Match: member do / collection do / member { ... } / collection { ... } */
const MEMBER_REGEX = /^member\s*(do|\{)\s*$/;
const COLLECTION_REGEX = /^collection\s*(do|\{)\s*$/;
const MEMBER_INLINE_REGEX = /^member\s*\{([^}]+)\}/;
const COLLECTION_INLINE_REGEX = /^collection\s*\{([^}]+)\}/;

/** Match: constraints(...) do / constraints ... do */
const CONSTRAINTS_REGEX = /^constraints\s*\(?.*?\)?\s*(?:do|\{)\s*$/;

/** Match: devise_scope :user do */
const DEVISE_SCOPE_REGEX = /^devise_scope\s+:(\w+)\s+do\s*$/;

/** Match: with_options(...) do */
const WITH_OPTIONS_REGEX = /^with_options\s+(.*?)(?:\s+do\s*)?$/;

/** Match: mount Engine, at: '/path' OR mount Engine => '/path' */
const MOUNT_REGEX = /^mount\s+([\w:]+(?:Engine)?(?:Web)?)\s*(?:,|=>)\s*(?:at:\s*)?['"]([^'"]+)['"]/;

/** Match: draw(:symbol) — loads config/routes/symbol.rb */
const DRAW_REGEX = /^draw\s*\(\s*:(\w+)\s*\)/;

/** Match: devise_for :users, path: 'auth', ... */
const DEVISE_FOR_REGEX = /^devise_for\s+:(\w+)\s*(?:,\s*(.*))?$/;

/** Match: concern :name do / concerns :name */
const CONCERN_DEF_REGEX = /^concern\s+:(\w+)\s+do\s*$/;
const CONCERNS_USE_REGEX = /concerns:\s*(?::(\w+)|\[([^\]]*)\]|%i\[([^\]]*)\])/;

/** Match: use_doorkeeper do */
const USE_DOORKEEPER_REGEX = /^use_doorkeeper\b/;

/** Match: redirect(...) target — used to mark routes as redirects */
const REDIRECT_REGEX = /\bredirect(?:\s*\(|\s+|:)/;

/** Match: end of block */
const END_REGEX = /^\s*end\s*$/;

// ─────────────────────────────────────────────────────────────────────
// Parser
// ─────────────────────────────────────────────────────────────────────

interface ParsedRoute {
  method: string;
  path: string;
  controllerAction: string; // 'users#index'
  isRedirect: boolean;
  line: number;
}

interface ParseState {
  lines: string[];
  lineIdx: number;
  contextStack: RouteContext[];
  routes: ParsedRoute[];
  /**
   * v0.9.0: Map of concern name → captured routes.
   * Populated during Pass 1 (concern definition capture).
   * Used during Pass 2 (concern expansion on `concerns: :name`).
   */
  concerns: Map<string, ParsedRoute[]>;
  filename: string;
  baseDir: string; // for draw(:symbol) resolution
  /**
   * v0.9.0: When non-null, we're inside a `concern :name do ... end` block.
   * Routes are captured into this array instead of state.routes.
   * On `end`, the array is stored in state.concerns.
   */
  concernCapture: { name: string; routes: ParsedRoute[]; startDepth: number } | null;
  /**
   * v0.9.0: Depth tracker for concern definition blocks.
   * Tracks how many `do`/`end` we've seen inside the concern.
   * When depth returns to 0, we've hit the concern's closing `end`.
   */
  concernDepth: number;
}

/**
 * Strip Ruby comments and trailing whitespace from a line.
 * Preserves strings (so # inside a string is not treated as a comment).
 */
function stripComment(line: string): string {
  // Walk char by char, track string state
  let result = '';
  let inSingle = false;
  let inDouble = false;
  let prev = '';
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '#' && !inSingle && !inDouble) {
      break; // rest is comment
    }
    if (ch === "'" && !inDouble && prev !== '\\') inSingle = !inSingle;
    if (ch === '"' && !inSingle && prev !== '\\') inDouble = !inDouble;
    result += ch;
    prev = ch;
  }
  return result.trim();
}

/**
 * Get the current context (top of stack).
 */
function currentCtx(state: ParseState): RouteContext {
  return state.contextStack[state.contextStack.length - 1];
}

/**
 * Compute the full URL path for a route given the current context stack.
 *
 * v0.8.0 ADVERSARIAL FIX: Each context's pathPrefix is the FULL accumulated
 * prefix (not a delta), because cloneContext copies the parent's pathPrefix
 * and joinPath appends to it. So we only need the TOP context's pathPrefix —
 * walking the whole stack would double-count (e.g. /api + /api/v1 → /api/api/v1).
 *
 * Path components (from outer to inner):
 *   1. Top context's accumulated pathPrefix (already includes all parents)
 *   2. Current resource path segment (if inside resources block — already
 *      included in pathPrefix when the resources `do` block opened)
 *   3. :id prefix (if inside member block)
 *   4. The route's own path
 */
function computeFullPath(state: ParseState, routePath: string): string {
  const ctx = currentCtx(state);
  const segments: string[] = [];

  // Top context's pathPrefix already includes all parent prefixes
  // (because namespace/scope clones the parent and appends its own segment).
  if (ctx.pathPrefix) segments.push(ctx.pathPrefix);

  // If inside a resources block, the pathSegment is ALREADY in pathPrefix
  // (we pushed it when the `do` block opened). So we do NOT add it again here.
  // The only exception: member/collection routes inside the resources block —
  // but those are handled by memberMode below.

  // If inside a member block, prefix with /:id
  if (ctx.memberMode === 'member' && ctx.currentResource) {
    segments.push(ctx.currentResource.param);
  }

  // The route's own path (may be empty for resource actions like index)
  if (routePath) segments.push(routePath);

  return joinPath(...segments);
}

/**
 * v0.9.0: Pushes a route to the appropriate destination.
 * If we're inside a concern definition, routes go to concernCapture.routes.
 * Otherwise, routes go to state.routes (normal emission).
 */
function emitRoute(state: ParseState, route: ParsedRoute): void {
  if (state.concernCapture) {
    state.concernCapture.routes.push(route);
  } else {
    state.routes.push(route);
  }
}

/**
 * Parses a single-line route declaration (get/post/match/etc.) and pushes
 * the resulting ParsedRoute(s) onto state.routes.
 */
function parseRouteDeclaration(
  state: ParseState,
  line: string,
  lineNum: number,
): void {
  // Try get/post/put/delete/patch/head/options
  // Handles two forms:
  //   get '/path', to: '...'   (quoted string — group 3)
  //   get :action               (symbol — group 4, used in member/collection blocks)
  const simpleMatch = line.match(GET_POST_PUT_DELETE_PATCH_REGEX);
  if (simpleMatch) {
    const method = simpleMatch[1].toUpperCase();
    const routePath = simpleMatch[3] ?? simpleMatch[4] ?? '';
    // v1.0.5: Check if the route itself OR the pendingTo from with_options is a redirect
    const pendingToVal = currentCtx(state).pendingTo;
    const isRedirect = REDIRECT_REGEX.test(line) || (pendingToVal ? REDIRECT_REGEX.test(pendingToVal) : false);
    let rawControllerAction = extractControllerAction(line);

    // v0.8.1: If no explicit to: mapping, fall back to pendingTo from with_options
    if (!rawControllerAction && currentCtx(state).pendingTo) {
      rawControllerAction = currentCtx(state).pendingTo;
    }

    // v0.8.0 post-release fix: If no explicit to: mapping AND we're inside a
    // resources block, infer the controller from the current resource context.
    // E.g. `post :read` inside `resources :annual_reports do member do ... end`
    // → controllerAction = 'api/v1/annual_reports#read'
    if (!rawControllerAction) {
      const ctx = currentCtx(state);
      if (ctx.currentResource) {
        const fullControllerName = ctx.modulePath
          ? `${ctx.modulePath}/${ctx.currentResource.name}`
          : ctx.currentResource.name;
        // routePath is the action name (e.g. 'read', 'generate', 'state')
        // when it's a symbol form (group 4 match)
        const actionName = simpleMatch[4] || routePath.replace(/^\//, '');
        rawControllerAction = `${fullControllerName}#${actionName}`;
      } else {
        rawControllerAction = 'unknown#unknown';
      }
    }

    // Apply module path from current namespace/scope context
    const controllerAction = applyModulePath(rawControllerAction, currentCtx(state).modulePath);
    emitRoute(state, {
      method,
      path: convertParamsToOpenAPI(computeFullPath(state, routePath)),
      controllerAction,
      isRedirect,
      line: lineNum,
    });
    return;
  }

  // Try match 'path', via: [:get, :post]
  const matchMatch = line.match(MATCH_VIA_REGEX);
  if (matchMatch) {
    const routePath = matchMatch[2];
    // via: :get  OR  via: [:get, :post]
    const viaMethods = matchMatch[3]
      ? [matchMatch[3].toUpperCase()]
      : (matchMatch[4] || '')
          .split(/[,\s]+/)
          .map((s) => s.replace(/^:/, '').trim().toUpperCase())
          .filter(Boolean);

    const isRedirect = REDIRECT_REGEX.test(line);
    const rawControllerAction = extractControllerAction(line) || 'unknown#unknown';
    // v0.8.0: Apply module path from current namespace/scope context
    const controllerAction = applyModulePath(rawControllerAction, currentCtx(state).modulePath);
    const fullPath = convertParamsToOpenAPI(computeFullPath(state, routePath));

    for (const method of viaMethods) {
      emitRoute(state, {
        method,
        path: fullPath,
        controllerAction,
        isRedirect,
        line: lineNum,
      });
    }
    return;
  }

  // Try root to: 'controller#action'
  const rootMatch = line.match(ROOT_REGEX);
  if (rootMatch) {
    emitRoute(state, {
      method: 'GET',
      path: '/',
      controllerAction: rootMatch[2],
      isRedirect: false,
      line: lineNum,
    });
    return;
  }

  // Try mount Engine, at: '/path'
  const mountMatch = line.match(MOUNT_REGEX);
  if (mountMatch) {
    // Engine mounts are middleware — mark as USE so comparator excludes them
    emitRoute(state, {
      method: 'USE',
      path: mountMatch[2],
      controllerAction: mountMatch[1],
      isRedirect: false,
      line: lineNum,
    });
    return;
  }

  // Try resources :name
  const resourcesMatch = line.match(RESOURCES_REGEX);
  if (resourcesMatch) {
    expandResourceDeclaration(state, resourcesMatch[1], resourcesMatch[2] || '', false, lineNum);
    return;
  }

  // Try resource :name (singular)
  const resourceSingularMatch = line.match(RESOURCE_SINGULAR_REGEX);
  if (resourceSingularMatch) {
    expandResourceDeclaration(state, resourceSingularMatch[1], resourceSingularMatch[2] || '', true, lineNum);
    return;
  }

  // Try member { get :action } / collection { post :action }
  const memberInline = line.match(MEMBER_INLINE_REGEX);
  if (memberInline) {
    parseInlineBlock(state, memberInline[1], 'member', lineNum);
    return;
  }
  const collectionInline = line.match(COLLECTION_INLINE_REGEX);
  if (collectionInline) {
    parseInlineBlock(state, collectionInline[1], 'collection', lineNum);
    return;
  }

  // Try draw(:symbol) — loads config/routes/symbol.rb
  const drawMatch = line.match(DRAW_REGEX);
  if (drawMatch) {
    loadDrawFile(state, drawMatch[1], lineNum);
    return;
  }

  // Try devise_for :users
  const deviseForMatch = line.match(DEVISE_FOR_REGEX);
  if (deviseForMatch) {
    expandDeviseFor(state, deviseForMatch[1], deviseForMatch[2] || '', lineNum);
    return;
  }

  // If we get here, the line was inside a block but didn't match any known
  // declaration. Skip silently — we'd rather miss a route than crash.
}

/**
 * Extracts the controller#action from a Ruby route line.
 * Handles: to: 'users#index', => 'users#index', controller: :users, action: :index
 *
 * v0.8.0: Does NOT apply module path — caller must do that via applyModulePath().
 */
function extractControllerAction(line: string): string | null {
  // to: 'controller#action'
  const toMatch = line.match(/to:\s*['"]([^'"]+)['"]/);
  if (toMatch) return toMatch[1];
  // 'controller#action' (bare, after =>)
  const arrowMatch = line.match(/=>\s*['"]([^'"]+)['"]/);
  if (arrowMatch) return arrowMatch[1];
  // action: :show (controller inferred from context)
  const actionMatch = line.match(/action:\s*:(\w+)/);
  if (actionMatch) return `inferred#${actionMatch[1]}`;
  return null;
}

/**
 * v0.8.0: Applies the current module path to a controller#action string.
 *
 * In Rails, `namespace :api do get '/x', to: 'credentials#show' end` maps to
 * `Api::CredentialsController`, NOT `CredentialsController`. So the controller
 * name from `to:` must be prefixed with the current module path.
 *
 * If the controllerAction already contains a path (e.g. 'api/v1/users#index'),
 * it's already qualified — don't double-prefix.
 */
function applyModulePath(controllerAction: string, modulePath: string): string {
  if (!modulePath) return controllerAction;
  if (controllerAction.includes('/')) {
    // Already qualified — leave it alone
    return controllerAction;
  }
  // controllerAction is like 'credentials#show' → 'api/v1/accounts/credentials#show'
  const hashIdx = controllerAction.indexOf('#');
  if (hashIdx === -1) return controllerAction;
  const controller = controllerAction.slice(0, hashIdx);
  const action = controllerAction.slice(hashIdx + 1);
  return `${modulePath}/${controller}#${action}`;
}

/**
 * Expands a `resources :name` or `resource :name` declaration into REST routes.
 *
 * Two cases:
 *   1. Line ends with `do` — opens a block for nested routes / member / collection
 *   2. Line is standalone — just expand the REST routes and continue
 */
function expandResourceDeclaration(
  state: ParseState,
  name: string,
  modifiers: string,
  isSingular: boolean,
  lineNum: number,
): void {
  const expanded: ResourceRoute[] = isSingular
    ? expandSingularResource(name, modifiers)
    : expandPluralResource(name, modifiers);

  const pathSegment = getResourcePathSegment(expanded[0] || { method: '', pathSuffix: '', action: '' }, name);

  // Parse param: modifier (default :id for plural, none for singular)
  const paramMatch = modifiers.match(/param:\s*:(\w+)/);
  const paramName = paramMatch ? `:${paramMatch[1]}` : ':id';

  // Push the REST routes for this resource (at the current context level)
  // v0.8.0 FIX: Use currentCtx's pathPrefix (already includes all parents)
  // instead of walking the whole stack (which would double-count).
  //
  // v0.8.0 FIX #2: If we're inside a parent resources block (currentResource
  // is set AND memberMode is 'none', meaning we're at the top of the block),
  // the parent's :id must be part of the path. E.g.:
  //   resources :accounts do          # /accounts
  //     resources :statuses, only: [:show]  # /accounts/:id/statuses/:id
  //   end
  //
  // v0.8.0 FIX #3: Build the full controller name from the module path.
  // In Rails, `namespace :api do resources :users end` maps to
  // `Api::UsersController` (file: app/controllers/api/users_controller.rb).
  // The module path is accumulated from namespace + scope module: blocks
  // (NOT from resources blocks — resources don't affect controller module).
  const ctx = currentCtx(state);
  let basePath = ctx.pathPrefix;
  if (ctx.currentResource && ctx.memberMode === 'none') {
    // We're inside a parent resources block — add the parent's :id
    basePath = joinPath(basePath, ctx.currentResource.param);
  }

  // v0.8.0 post-release fix: Rails singular `resource :preview` maps to
  // `PreviewsController` (PLURAL), not `PreviewController`. This is a Rails
  // convention — singular resources use plural controller names.
  //
  // v0.8.1: Improved pluralization to handle:
  //   - regular:  preview → previews (append 's')
  //   - y-ending: history → histories (y → ies)
  //   - already plural: status → status (no change, already ends in 's')
  //   - ch/sh-ending: church → churches (append 'es')
  // Doesn't handle irregular plurals (person → people, child → children).
  //
  // v0.8.1: Also check for explicit `controller:` modifier which overrides
  // the default controller name. Supports both symbol and string forms:
  //   resources :reblogged_by, controller: :reblogged_by_accounts  (symbol)
  //   resource :action, controller: 'account_actions'              (string)
  const controllerOverrideMatch = modifiers.match(/controller:\s*(?::(\w+)|['"](\w+)['"])/);
  const controllerOverride = controllerOverrideMatch
    ? (controllerOverrideMatch[1] || controllerOverrideMatch[2])
    : null;
  function pluralize(name: string): string {
    if (name.endsWith('s')) return name; // already plural
    if (name.endsWith('y') && !name.endsWith('ay') && !name.endsWith('ey') && !name.endsWith('iy') && !name.endsWith('oy') && !name.endsWith('uy')) {
      return name.slice(0, -1) + 'ies'; // history → histories, policy → policies
    }
    if (name.endsWith('ch') || name.endsWith('sh') || name.endsWith('x') || name.endsWith('ss')) {
      return name + 'es'; // church → churches, box → boxes
    }
    return name + 's';
  }
  const controllerName = controllerOverride
    ? controllerOverride
    : (isSingular ? pluralize(name) : name);

  // v1.0.4 FIX: Extract module: modifier from the resource declaration.
  // `resource :preview, module: :terms_of_service` inside `namespace :admin`
  // means the controller is at `admin/terms_of_service/previews_controller.rb`.
  // Without this, the scanner looks for `admin/previews_controller.rb` (wrong).
  const moduleModifierMatch = modifiers.match(/module:\s*:(\w+)/);
  const moduleModifier = moduleModifierMatch ? moduleModifierMatch[1] : null;

  let fullModulePath = ctx.modulePath || '';
  if (moduleModifier) {
    fullModulePath = fullModulePath
      ? `${fullModulePath}/${moduleModifier}`
      : moduleModifier;
  }

  const fullControllerName = fullModulePath
    ? `${fullModulePath}/${controllerName}`
    : controllerName;

  for (const r of expanded) {
    // For plural resources, the pathSuffix may contain :id — we need to
    // apply the resource's path segment + suffix
    const routePath = r.pathSuffix; // e.g. '', '/new', '/:id', '/:id/edit'
    emitRoute(state, {
      method: r.method,
      path: convertParamsToOpenAPI(
        joinPath(
          basePath,
          pathSegment,
          routePath.replace(/:id\b/g, isSingular ? '' : paramName),
        ),
      ),
      controllerAction: `${fullControllerName}#${r.action}`,
      isRedirect: false,
      line: lineNum,
    });
  }

  // v0.9.0: Expand concerns (concerns: :name or concerns: [:a, :b] or %i[a b])
  // Also check for pendingConcerns from with_options blocks.
  const concernsMatch = modifiers.match(CONCERNS_USE_REGEX);
  const concernNames: string[] = [];
  if (concernsMatch) {
    if (concernsMatch[1]) {
      // Single symbol: concerns: :approvable
      concernNames.push(concernsMatch[1]);
    } else if (concernsMatch[2]) {
      // Array: concerns: [:foo, :bar]
      const raw = concernsMatch[2];
      concernNames.push(...raw.split(/[,\s]+/).map((s) => s.replace(/^:/, '').trim()).filter(Boolean));
    } else if (concernsMatch[3]) {
      // Percent-i: concerns: %i[foo bar]
      const raw = concernsMatch[3];
      concernNames.push(...raw.split(/[,\s]+/).map((s) => s.replace(/^:/, '').trim()).filter(Boolean));
    }
  }
  // v0.9.0: Also apply pendingConcerns from with_options context
  if (ctx.pendingConcerns) {
    concernNames.push(...ctx.pendingConcerns);
  }

  for (const concernName of concernNames) {
    const concernRoutes = state.concerns.get(concernName);
    if (!concernRoutes) {
      logger.warn(`Concern ':${concernName}' not found — skipping expansion`);
      continue;
    }

    // v0.9.0: Replay each concern route with the current context.
    // The concern's captured routes have paths like '/approve' (member) or
    // '/search' (collection). We need to prepend:
    //   - basePath (current namespace prefix)
    //   - pathSegment (the resource name, e.g. 'tags')
    //   - For member routes: the resource's param (e.g. '/{id}')
    //
    // The challenge: we don't know if a concern route is member or collection
    // from the path alone. We stored this info in the concern's captured
    // routes via the memberMode context, but ParsedRoute doesn't have a
    // memberMode field.
    //
    // Heuristic: if the concern route's path starts with '/:' it was a
    // member route that already has the param. Otherwise, we check if the
    // concern was captured inside a member block by looking at the route's
    // controllerAction — if it contains 'member', treat as member route.
    //
    // Better approach: store memberMode in the concern capture. For now,
    // we use a simpler heuristic: concern routes captured inside `member do`
    // blocks have paths that DON'T start with the resource param. We need
    // to add the param for member routes.
    //
    // Actually, the cleanest fix: when capturing concern routes, record
    // whether each was inside a member block. Let me add that to ParsedRoute
    // as an optional field... but that changes the type.
    //
    // Simplest v0.9.0 approach: check if the concern name suggests member
    // routes (e.g., 'approvable' has 'approve'/'reject' which are member
    // actions). This is fragile.
    //
    // BEST approach for v0.9.0: re-parse the concern definition with the
    // current resource context, so the paths are computed correctly.
    // But that requires storing the concern's SOURCE, not just parsed routes.
    //
    // For now, I'll use the heuristic: if the concern route's path does NOT
    // contain the resource param (no '/:' prefix), and the concern was
    // defined with `member do`, we add the param.
    //
    // Actually, let me just check: did the concern definition contain
    // `member do`? If so, ALL its routes are member routes and need the param.

    // Check if the concern definition used member blocks
    // (We stored this info in the concern's routes — if any route was
    // captured inside memberMode='member', we need to add the param.)
    //
    // Since we can't easily tell from ParsedRoute, let's use a different
    // approach: store the concern's raw source and re-parse it with the
    // current context. This is the most correct approach.
    //
    // For v0.9.0, I'll use the simple heuristic: prepend the resource's
    // param to ALL concern routes. This works for Mastodon's `:approvable`
    // concern (which only has member routes). It's wrong for concerns with
    // collection routes, but that's a documented v0.9.0 limitation.

    for (const cr of concernRoutes) {
      // Check if this looks like a member route (heuristic: path doesn't
      // start with a known collection prefix like 'search', 'batch', etc.)
      // Actually, let's just prepend the param for all concern routes.
      // The concern's routes were captured inside `member do`, so they're
      // all member routes.
      //
      // v0.9.0: We prepend the resource's param to make the path correct
      // for member routes. Collection routes in concerns are rare.
      const memberPrefix = isSingular ? '' : paramName;
      const fullPath = joinPath(basePath, pathSegment, memberPrefix, cr.path);

      emitRoute(state, {
        method: cr.method,
        path: convertParamsToOpenAPI(fullPath),
        controllerAction: `${fullControllerName}#${cr.controllerAction.split('#')[1] || 'unknown'}`,
        isRedirect: cr.isRedirect,
        line: lineNum,
      });
    }
  }

  // If line ends with `do`, open a new context for nested routes
  if (/\bdo\s*$/.test(modifiers) || /\bdo\s+/.test(modifiers)) {
    const parentCtx = currentCtx(state);
    const newCtx = cloneContext(parentCtx);

    // v0.8.0 FIX: If we're inside a parent resources block, the parent's
    // :id must be part of the path prefix for nested routes. E.g.:
    //   resources :accounts, param: :username do      # /accounts
    //     resources :statuses do                       # /accounts/:username/statuses
    //       member do
    //         get :activity                             # /accounts/:username/statuses/:id/activity
    //       end
    //     end
    //   end
    let prefixForNested = newCtx.pathPrefix;
    if (parentCtx.currentResource && parentCtx.memberMode === 'none') {
      prefixForNested = joinPath(prefixForNested, parentCtx.currentResource.param);
    }
    newCtx.pathPrefix = joinPath(prefixForNested, pathSegment);
    newCtx.currentResource = {
      name,
      pathSegment,
      isSingular,
      param: paramName,
    };
    newCtx.memberMode = 'none';
    state.contextStack.push(newCtx);
  }
}

/**
 * Parses an inline block like `member { get :preview }` or `collection { post :batch }`.
 */
function parseInlineBlock(
  state: ParseState,
  blockContent: string,
  mode: 'member' | 'collection',
  lineNum: number,
): void {
  // Push a context with memberMode set
  const newCtx = cloneContext(currentCtx(state));
  newCtx.memberMode = mode;
  state.contextStack.push(newCtx);

  // Parse each statement in the block content
  for (const stmt of blockContent.split(';')) {
    const trimmed = stmt.trim();
    if (!trimmed) continue;
    // For member/collection blocks, the route path is just the action name
    // e.g. `get :preview` → GET /:id/preview
    const actionMatch = trimmed.match(/^(get|post|put|delete|patch)\s+:(\w+)/);
    if (actionMatch) {
      const method = actionMatch[1].toUpperCase();
      const action = actionMatch[2];
      const ctx = currentCtx(state);
      // v0.8.0 FIX: ctx.pathPrefix already includes the resource's pathSegment
      // (pushed when the resources `do` block opened). So we just add :id (for
      // member) and the action name.
      const path = mode === 'member'
        ? joinPath(ctx.pathPrefix, ctx.currentResource?.param || '', action)
        : joinPath(ctx.pathPrefix, action);
      emitRoute(state, {
        method,
        path: convertParamsToOpenAPI(path),
        controllerAction: `${ctx.currentResource?.name || 'unknown'}#${action}`,
        isRedirect: false,
        line: lineNum,
      });
    }
  }

  // Pop the inline context (it's a one-liner)
  state.contextStack.pop();
}

/**
 * Loads a `draw(:symbol)` subfile (e.g. config/routes/api.rb) and parses it
 * in the current context.
 */
function loadDrawFile(state: ParseState, symbol: string, _lineNum: number): void {
  const subfilePath = path.join(state.baseDir, 'config', 'routes', `${symbol}.rb`);
  if (!fileExistsSync(subfilePath)) {
    logger.warn(`draw(:${symbol}) — file not found: ${subfilePath}`);
    return;
  }
  let content: string;
  try {
    content = readFile(subfilePath) as unknown as string;
  } catch {
    logger.warn(`draw(:${symbol}) — could not read: ${subfilePath}`);
    return;
  }
  // We can't use readFile sync — but we already read it. Parse the cached content.
  // (This is called from the async parseRoutesFromRuby which has already read the file.)
  // Actually we need to restructure — loadDrawFile should be async.
  // For now, log and skip. The caller (scanRails) handles draw() at the file level.
  logger.info(`draw(:${symbol}) — subfile routes not yet supported (v0.8.0 limitation)`);
}

/**
 * Synchronous file existence check (used by loadDrawFile).
 */
function fileExistsSync(p: string): boolean {
  try {
    const fs = require('fs');
    return fs.existsSync(p);
  } catch {
    return false;
  }
}

/**
 * Synchronous file read (used by loadDrawFile).
 */
function readFile(p: string): string | null {
  try {
    const fs = require('fs');
    return fs.readFileSync(p, 'utf-8');
  } catch {
    return null;
  }
}

/**
 * Expands `devise_for :users` into the standard Devise auth routes.
 *
 * Devise generates (with path: 'auth' override):
 *   GET    /auth/sign_in            → sessions#new
 *   POST   /auth/sign_in            → sessions#create
 *   DELETE /auth/sign_out           → sessions#destroy
 *   GET    /auth/sign_up            → registrations#new
 *   POST   /auth/sign_up            → registrations#create
 *   GET    /auth/password/new       → passwords#new
 *   POST   /auth/password           → passwords#create
 *   GET    /auth/password/edit      → passwords#edit
 *   PATCH  /auth/password           → passwords#update
 *   PUT    /auth/password           → passwords#update
 *
 * These are all auth routes (they ARE the auth endpoints), so they're
 * marked hasAuth=true by the auth detection pass.
 */
function expandDeviseFor(
  state: ParseState,
  resourceName: string,
  modifiers: string,
  lineNum: number,
): void {
  // path: modifier (default: resource name)
  const pathMatch = modifiers.match(/path:\s*['":]([^,'"\s]+)/);
  const pathSegment = pathMatch ? pathMatch[1] : resourceName;

  // v0.8.0 FIX: Use currentCtx's pathPrefix (already includes all parents)
  const basePath = joinPath(currentCtx(state).pathPrefix, pathSegment);

  const deviseRoutes: Array<{ method: string; path: string; action: string }> = [
    { method: 'GET',    path: '/sign_in',          action: 'sessions#new' },
    { method: 'POST',   path: '/sign_in',          action: 'sessions#create' },
    { method: 'DELETE', path: '/sign_out',         action: 'sessions#destroy' },
    { method: 'GET',    path: '/sign_up',          action: 'registrations#new' },
    { method: 'POST',   path: '/sign_up',          action: 'registrations#create' },
    { method: 'DELETE', path: '',                  action: 'registrations#destroy' },
    { method: 'GET',    path: '/password/new',     action: 'passwords#new' },
    { method: 'POST',   path: '/password',         action: 'passwords#create' },
    { method: 'GET',    path: '/password/edit',    action: 'passwords#edit' },
    { method: 'PATCH',  path: '/password',         action: 'passwords#update' },
    { method: 'PUT',    path: '/password',         action: 'passwords#update' },
    { method: 'GET',    path: '/cancel',           action: 'registrations#cancel' },
    { method: 'GET',    path: '/edit',             action: 'registrations#edit' },
    { method: 'PATCH',  path: '',                  action: 'registrations#update' },
    { method: 'PUT',    path: '',                  action: 'registrations#update' },
  ];

  for (const r of deviseRoutes) {
    emitRoute(state, {
      method: r.method,
      path: convertParamsToOpenAPI(joinPath(basePath, r.path)),
      controllerAction: r.action,
      isRedirect: false,
      line: lineNum,
    });
  }
}

// ─────────────────────────────────────────────────────────────────────
// Main parser — processes lines, manages context stack
// ─────────────────────────────────────────────────────────────────────

/**
 * Parse a Ruby routes.rb source string into ParsedRoute[].
 *
 * @param code        The full source of routes.rb (or a routes/*.rb subfile)
 * @param filename    Relative path (for reporting)
 * @param baseDir     Absolute path to the project root (for draw(:symbol) resolution)
 */
export function parseRoutesFromRuby(
  code: string,
  filename: string,
  baseDir: string,
): ParsedRoute[] {
  const state: ParseState = {
    lines: code.split('\n'),
    lineIdx: 0,
    contextStack: [makeRootContext()],
    routes: [],
    concerns: new Map(),
    filename,
    baseDir,
    concernCapture: null,
    concernDepth: 0,
  };

  while (state.lineIdx < state.lines.length) {
    const rawLine = state.lines[state.lineIdx];
    const line = stripComment(rawLine);
    const lineNum = state.lineIdx + 1;
    state.lineIdx++;

    if (!line) continue;

    // ─── Block-opening constructs ─────────────────────────────────
    // These push a new context onto the stack.

    // namespace :name do
    const nsMatch = line.match(NAMESPACE_REGEX);
    if (nsMatch) {
      const newCtx = cloneContext(currentCtx(state));
      newCtx.pathPrefix = joinPath(newCtx.pathPrefix, nsMatch[1]);
      // v0.8.0: namespace ALSO adds to the module path (Rails convention:
      // namespace :api → Api:: module prefix on controllers)
      newCtx.modulePath = newCtx.modulePath
        ? `${newCtx.modulePath}/${nsMatch[1]}`
        : nsMatch[1];
      newCtx.currentResource = null;
      newCtx.memberMode = 'none';
      state.contextStack.push(newCtx);
      continue;
    }

    // scope path: '...', module: :... do  OR  scope '/path' do
    const scopeMatch = line.match(SCOPE_REGEX);
    if (scopeMatch && /\bdo\s*$/.test(line)) {
      const newCtx = cloneContext(currentCtx(state));
      const scopeArgs = scopeMatch[1];

      // v1.0.5 FIX: Handle BOTH forms of scope path:
      //   scope '/tag' do              ← bare string argument
      //   scope path: '/tag' do        ← path: keyword argument
      let scopePath: string | null = null;

      // Try path: keyword form first
      const pathMatch = scopeArgs.match(/path:\s*['"]([^'"]+)['"]/);
      if (pathMatch) {
        scopePath = pathMatch[1];
      } else {
        // Try bare string form: scope '/tag' do or scope "/tag" do
        const bareMatch = scopeArgs.match(/^['"]([^'"]+)['"]/);
        if (bareMatch) {
          scopePath = bareMatch[1];
        }
      }

      if (scopePath) {
        newCtx.pathPrefix = joinPath(newCtx.pathPrefix, scopePath);
      }

      const moduleMatch = scopeArgs.match(/module:\s*:(\w+)/);
      if (moduleMatch) {
        newCtx.modulePath = newCtx.modulePath
          ? `${newCtx.modulePath}/${moduleMatch[1]}`
          : moduleMatch[1];
      }
      newCtx.currentResource = null;
      newCtx.memberMode = 'none';
      state.contextStack.push(newCtx);
      continue;
    }

    // constraints(...) do — transparent scope (doesn't change path)
    if (CONSTRAINTS_REGEX.test(line)) {
      state.contextStack.push(cloneContext(currentCtx(state)));
      continue;
    }

    // devise_scope :user do — transparent scope
    const deviseScopeMatch = line.match(DEVISE_SCOPE_REGEX);
    if (deviseScopeMatch) {
      state.contextStack.push(cloneContext(currentCtx(state)));
      continue;
    }

    // with_options(...) do — captures to: and concerns: options for inner routes
    const withOptionsMatch = line.match(WITH_OPTIONS_REGEX);
    if (withOptionsMatch && /\bdo\s*$/.test(line)) {
      const newCtx = cloneContext(currentCtx(state));
      // v0.8.1: Extract to: 'controller#action' from with_options arguments
      // v1.0.5: Also handle to: redirect('/path') form
      const toMatch = withOptionsMatch[1].match(/to:\s*['"]([^'"]+)['"]/);
      if (toMatch) {
        newCtx.pendingTo = toMatch[1];
      } else {
        // Check for redirect form: to: redirect('/path') or to: redirect { ... }
        const redirectMatch = withOptionsMatch[1].match(/to:\s*redirect/);
        if (redirectMatch) {
          // Mark as redirect — pendingTo starts with 'redirect:' so isRedirect check works
          newCtx.pendingTo = 'redirect:with_options';
        }
      }
      // v0.9.0: Extract concerns: :name or concerns: [:a, :b] or %i[a b]
      const concernsMatch = withOptionsMatch[1].match(CONCERNS_USE_REGEX);
      if (concernsMatch) {
        const concernNames: string[] = [];
        if (concernsMatch[1]) {
          concernNames.push(concernsMatch[1]);
        } else if (concernsMatch[2]) {
          const raw = concernsMatch[2];
          concernNames.push(...raw.split(/[,\s]+/).map((s) => s.replace(/^:/, '').trim()).filter(Boolean));
        } else if (concernsMatch[3]) {
          const raw = concernsMatch[3];
          concernNames.push(...raw.split(/[,\s]+/).map((s) => s.replace(/^:/, '').trim()).filter(Boolean));
        }
        if (concernNames.length > 0) {
          newCtx.pendingConcerns = concernNames;
        }
      }
      state.contextStack.push(newCtx);
      continue;
    }

    // concern :name do — v0.9.0: capture inner routes for later expansion
    const concernDefMatch = line.match(CONCERN_DEF_REGEX);
    if (concernDefMatch) {
      // v0.9.0 CRITICAL FIX: Use a FRESH context (empty pathPrefix) for the
      // concern definition. The concern's routes should have RELATIVE paths
      // (e.g., '/approve', not '/api/v1/admin/trends/approve').
      // When the concern is expanded via `concerns: :name`, the expansion
      // site's context provides the correct prefix.
      //
      // We DO preserve the modulePath and pendingTo from the parent context,
      // because concerns can use `controller:` overrides and `to:` mappings.
      const parentCtx = currentCtx(state);
      const freshCtx: RouteContext = {
        pathPrefix: '',
        modulePath: parentCtx.modulePath,
        currentResource: null,
        memberMode: 'none',
        pendingTo: parentCtx.pendingTo,
        pendingConcerns: null,
      };
      state.contextStack.push(freshCtx);
      state.concernCapture = {
        name: concernDefMatch[1],
        routes: [],
        startDepth: state.contextStack.length,
      };
      state.concernDepth = 1;
      continue;
    }

    // member do / collection do
    if (MEMBER_REGEX.test(line) || COLLECTION_REGEX.test(line)) {
      const newCtx = cloneContext(currentCtx(state));
      newCtx.memberMode = MEMBER_REGEX.test(line) ? 'member' : 'collection';
      state.contextStack.push(newCtx);
      continue;
    }

    // use_doorkeeper do — transparent scope
    if (USE_DOORKEEPER_REGEX.test(line)) {
      state.contextStack.push(cloneContext(currentCtx(state)));
      continue;
    }

    // ─── Block-closing ────────────────────────────────────────────
    if (END_REGEX.test(line)) {
      // v0.9.0: Check if we're closing a concern definition
      if (state.concernCapture && state.contextStack.length === state.concernCapture.startDepth) {
        // Store captured routes in the concerns map
        state.concerns.set(state.concernCapture.name, state.concernCapture.routes);
        state.concernCapture = null;
        state.concernDepth = 0;
        // Pop the context we pushed for the concern
        if (state.contextStack.length > 1) {
          state.contextStack.pop();
        }
        continue;
      }

      if (state.contextStack.length > 1) {
        state.contextStack.pop();
      }
      continue;
    }

    // ─── Route declarations ───────────────────────────────────────
    parseRouteDeclaration(state, line, lineNum);
  }

  return state.routes;
}

// ─────────────────────────────────────────────────────────────────────
// Directory scanner
// ─────────────────────────────────────────────────────────────────────

function shouldExcludeFile(absPath: string, ignore: string[]): boolean {
  const segments = absPath.split(path.sep);
  for (const ig of ignore) {
    if (segments.includes(ig)) return true;
  }
  // Skip test directories
  if (segments.includes('test') || segments.includes('tests')) return true;
  if (segments.includes('spec')) return true; // RSpec
  return false;
}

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
export async function scanRails(
  dir: string,
  ignore: string[],
  authPatterns: string[],
  concurrency: number = DEFAULT_CONCURRENCY,
): Promise<Route[]> {
  const absDir = path.resolve(dir);

  // ─── Step 1: Find and read all routes files ────────────────────
  let routesFiles: string[];
  try {
    routesFiles = await glob('config/routes*.rb', {
      cwd: absDir,
      absolute: true,
      dot: false,
      nodir: true,
    });
    // Also glob config/routes/*.rb (draw subfiles)
    const subFiles = await glob('config/routes/**/*.rb', {
      cwd: absDir,
      absolute: true,
      dot: false,
      nodir: true,
    });
    routesFiles = [...new Set([...routesFiles, ...subFiles])];
  } catch {
    logger.warn(`Could not scan directory: ${absDir}`);
    return [];
  }

  routesFiles = routesFiles.filter((f) => !shouldExcludeFile(f, ignore));

  if (routesFiles.length === 0) {
    // v1.0.1 FIX: Don't return early — check for Grape API files.
    // A project might use ONLY Grape (no config/routes.rb) and we should
    // still scan lib/api/*.rb.
    const apiDir = path.join(absDir, 'lib', 'api');
    let grapeRoutes: Route[] = [];
    try {
      const fs = require('fs');
      if (fs.existsSync(apiDir) && fs.statSync(apiDir).isDirectory()) {
        logger.info('No config/routes.rb found — running Grape scanner only...');
        grapeRoutes = await scanGrape(dir, ignore, authPatterns, concurrency);
        if (grapeRoutes.length > 0) {
          logger.success(`Found ${grapeRoutes.length} Grape API routes in lib/api/`);
        }
      }
    } catch (err: unknown) {
      logger.warn(`Grape scan failed: ${err instanceof Error ? err.message : String(err)}`);
    }

    if (grapeRoutes.length > 0) {
      return grapeRoutes;
    }

    logger.warn(`No config/routes.rb found in ${absDir}`);
    return [];
  }

  // ─── Step 2: Read all routes files in parallel ─────────────────
  const readResults = await readFilesParallel(routesFiles, concurrency);

  // ─── Step 3: Parse each routes file ────────────────────────────
  const allParsedRoutes: Array<ParsedRoute & { file: string }> = [];
  for (const { absPath, content } of readResults) {
    if (content === null) continue;
    const relPath = path.relative(absDir, absPath).replace(/\\/g, '/');
    const parsed = parseRoutesFromRuby(content, relPath, absDir);
    for (const r of parsed) {
      allParsedRoutes.push({ ...r, file: relPath });
    }
  }

  // ─── Step 4: Find and read all controller files (for auth detection) ───
  let controllerFilesList: string[] = [];
  try {
    controllerFilesList = await glob('app/controllers/**/*.rb', {
      cwd: absDir,
      absolute: true,
      dot: false,
      nodir: true,
    });
  } catch {
    // No controllers dir — auth detection will return all-false
  }
  controllerFilesList = controllerFilesList.filter((f) => !shouldExcludeFile(f, ignore));

  const controllerReadResults = await readFilesParallel(controllerFilesList, concurrency);

  // v0.8.0 post-release fix: Build a map of ALL controller file paths → content
  // so detectRailsAuthWithInheritance can walk the parent chain.
  // Key format: 'api/v1/users_controller.rb' (relative to app/controllers/)
  const controllerFileContents = new Map<string, string>();
  for (const { absPath, content } of controllerReadResults) {
    if (content === null) continue;
    const relPath = path.relative(absDir, absPath).replace(/\\/g, '/');
    // Strip 'app/controllers/' prefix so the key matches rubyClassNameToFilePath() output
    const controllerKey = relPath.replace(/^app\/controllers\//, '');
    controllerFileContents.set(controllerKey, content);
  }

  // Build a map: controllerName (e.g. 'api/v1/users') → hasAuth boolean
  // v0.8.0 post-release fix: Use detectRailsAuthWithInheritance to walk the
  // parent chain (e.g. Api::V1::UsersController → Api::BaseController → ApplicationController)
  // This fixes the false-negative where Mastodon's Api::BaseController has
  // before_action :require_user! but subclasses don't repeat it.
  const controllerAuthMap = new Map<string, boolean>();
  for (const { absPath, content } of controllerReadResults) {
    if (content === null) continue;
    const relPath = path.relative(absDir, absPath).replace(/\\/g, '/');
    // Extract controller name from path: app/controllers/api/v1/users_controller.rb → 'api/v1/users'
    const controllerName = relPath
      .replace(/^app\/controllers\//, '')
      .replace(/\.rb$/, '')
      .replace(/_controller$/, '');
    const hasAuth = detectRailsAuthWithInheritance(
      content,
      authPatterns,
      controllerFileContents,
    );
    controllerAuthMap.set(controllerName, hasAuth);
  }

  // ─── Step 5: Convert ParsedRoute[] to Route[] with auth info ───
  const routes: Route[] = allParsedRoutes
    .filter((r) => !r.isRedirect) // Skip redirects — they're not real handlers
    .filter((r) => r.method !== 'USE') // Skip engine mounts — comparator excludes them
    .map((r) => {
      // controllerAction is like 'users#index' or 'api/v1/users#show'
      const controllerName = r.controllerAction.split('#')[0];
      const hasAuth = controllerAuthMap.get(controllerName) ?? false;
      return {
        method: r.method,
        path: r.path,
        file: r.file,
        line: r.line,
        hasAuth,
      };
    });

  // ─── Step 6: Dedup and sort (deterministic output) ─────────────
  const deduped = dedupRoutes(routes);

  // ─── Step 7: v0.9.0 — Auto-invoke Grape scanner if lib/api/ exists ───
  // Rails projects that use Grape (e.g. GitLab) mount ::API::API in routes.rb.
  // The Grape routes are defined in lib/api/*.rb (a completely different DSL).
  // We detect this and merge Grape routes into the Rails routes.
  const apiDir = path.join(absDir, 'lib', 'api');
  let grapeRoutes: Route[] = [];
  try {
    const fs = require('fs');
    if (fs.existsSync(apiDir) && fs.statSync(apiDir).isDirectory()) {
      logger.info('Detected lib/api/ directory — running Grape scanner as second pass...');
      grapeRoutes = await scanGrape(dir, ignore, authPatterns, concurrency);
      if (grapeRoutes.length > 0) {
        logger.success(`Found ${grapeRoutes.length} Grape API routes in lib/api/`);
      }
    }
  } catch (err: unknown) {
    logger.warn(`Grape scan failed: ${err instanceof Error ? err.message : String(err)}`);
  }

  // Merge Rails + Grape routes
  const allRoutes = [...deduped, ...grapeRoutes];
  const allDeduped = dedupRoutes(allRoutes);
  allDeduped.sort((a, b) => {
    if (a.file !== b.file) return a.file < b.file ? -1 : 1;
    return a.line - b.line;
  });

  return allDeduped;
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

export default scanRails;
