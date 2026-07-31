"use strict";
/**
 * Rails auth detection — cross-file pattern.
 *
 * Rails controllers declare auth via `before_action`:
 *
 *   class UsersController < ApplicationController
 *     before_action :require_user!        # all actions require auth
 *     before_action :authenticate_user!   # Devise auth
 *     before_action :require_admin, only: [:destroy, :update]
 *     before_action :set_user, only: [:show, :update]
 *     skip_before_action :require_user!, only: [:index]  # public exception
 *
 *   class API::V1::BaseController < ApplicationController
 *     before_action :require_user!  # inherited by all subclasses
 *   end
 *
 * We also detect:
 *   - `protect_from_forgery with: :null_session` — API mode (often paired with token auth)
 *   - `http_basic_authenticate_with name: ..., password: ...` — HTTP Basic
 *   - `devise :controllers` — Devise controllers (auth endpoints themselves)
 *
 * Limitations (v0.8.0):
 *   - Does NOT honor `skip_before_action` (would need to parse :only/:except)
 *   - Does NOT walk the inheritance chain (ApplicationController → BaseController)
 *     because that requires resolving class names to files. We only look at
 *     the single controller file.
 *   - Both limitations are tracked for v0.9.0.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.RAILS_PUBLIC_PATTERNS = exports.RAILS_AUTH_PATTERNS = void 0;
exports.detectRailsAuthInController = detectRailsAuthInController;
exports.parseParentClassName = parseParentClassName;
exports.rubyClassNameToFilePath = rubyClassNameToFilePath;
exports.detectRailsAuthWithInheritance = detectRailsAuthWithInheritance;
exports.extractEnclosingModule = extractEnclosingModule;
/**
 * Hardcoded Rails auth patterns — ALWAYS checked.
 *
 * These cover the most common Rails auth idioms:
 *   - `before_action :require_user!` / `:require_user` / `:require_login`
 *   - `before_action :authenticate_user!` (Devise default)
 *   - `before_action :require_admin` / `:require_staff` / `:require_moderator`
 *   - `http_basic_authenticate_with` (HTTP Basic)
 *   - `protect_from_forgery with: :null_session` (API mode marker — often
 *     paired with token auth)
 */
exports.RAILS_AUTH_PATTERNS = [
    // require_* family
    'before_action :require_user',
    'before_action :require_login',
    'before_action :require_admin',
    'before_action :require_staff',
    'before_action :require_moderator',
    'before_action :require_role',
    'before_action :require_permission',
    'before_action :require_authentication',
    'before_action :require_authenticated_user',
    'before_action :require_authenticated_account',
    // v1.0.5: Mastodon-specific patterns
    'before_action :require_moderator_or_admin_permissions',
    'before_action :require_staff!',
    'before_action :require_manager!',
    // v1.0.5: Discourse patterns
    'before_action :requires_login',
    'requires_login', // Discourse uses this as a bare method call
    'before_action :requires_staff',
    // authenticate_* family (Devise)
    'before_action :authenticate_user',
    'before_action :authenticate_admin',
    'before_action :authenticate_account',
    'before_action :authenticate_person',
    'before_action :authenticate_member',
    // verify / check / ensure family
    'before_action :verify_user',
    'before_action :check_auth',
    'before_action :check_login',
    'before_action :ensure_login',
    'before_action :ensure_user',
    'before_action :ensure_authenticated',
    // Pundit / CanCan
    'before_action :authorize',
    'before_action :authorize_resource',
    'before_action :load_and_authorize_resource',
    // after_action :verify_authorized (Pundit safety net — means auth is enforced)
    'after_action :verify_authorized',
    // HTTP Basic + CSRF API mode
    'http_basic_authenticate_with',
    'protect_from_forgery with: :null_session',
    // Doorkeeper OAuth (token-based auth — often in lambdas)
    'doorkeeper_authorize!',
    // Devise controllers (auth endpoints themselves)
    'devise ',
    // v1.0.5: Constraint-based auth (Rails routing constraints)
    'AdminConstraint',
    'authenticate', // Devise authenticate constraint: authenticate :user do
];
/**
 * Patterns that explicitly DISABLE auth — if found, the controller is
 * considered public (unless a stronger auth pattern is also present).
 */
exports.RAILS_PUBLIC_PATTERNS = [
    'skip_before_action :require_user',
    'skip_before_action :require_login',
    'skip_before_action :require_admin',
    'skip_before_action :require_staff',
    'skip_before_action :require_moderator',
    'skip_before_action :require_role',
    'skip_before_action :require_permission',
    'skip_before_action :require_authentication',
    'skip_before_action :require_authenticated_user',
    'skip_before_action :require_authenticated_account',
    'skip_before_action :require_moderator_or_admin_permissions',
    'skip_before_action :require_staff!',
    'skip_before_action :require_manager!',
    'skip_before_action :requires_login',
    'skip_before_action :authenticate_user',
    'skip_before_action :authenticate_admin',
    'skip_before_action :authenticate_account',
    'skip_before_action :authenticate_person',
    'skip_before_action :authenticate_member',
    'skip_before_action :verify_user',
    'skip_before_action :check_auth',
    'skip_before_action :check_login',
    'skip_before_action :ensure_login',
    'skip_before_action :ensure_user',
    'skip_before_action :ensure_authenticated',
    'skip_before_action :authorize',
    'skip_before_action :authorize_resource',
    'skip_before_action :load_and_authorize_resource',
];
/**
 * Detects whether a Rails controller file declares auth.
 *
 * Returns true if ANY auth pattern is found AND no skip pattern overrides it
 * for the whole controller. (Per-action :only/:except on skip_before_action
 * is not honored — see limitations above.)
 *
 * v0.8.0 ADVERSARIAL FIX: Skip-detection only applies to `before_action`
 * patterns. Non-before_action patterns (http_basic_authenticate_with,
 * protect_from_forgery, devise) have no skip equivalent, so finding them
 * always means auth is present. Previously the skip-detection was running
 * on ALL patterns, which caused http_basic_authenticate_with to falsely
 * match its own "skip" line (since skipMatch was identical to the pattern
 * when there was no 'before_action' to replace).
 *
 * @param controllerContent  Full source of the _controller.rb file
 * @param userAuthPatterns   Additional patterns from user config
 */
function detectRailsAuthInController(controllerContent, userAuthPatterns) {
    // Check user-configured patterns first (cheaper, often project-specific)
    for (const p of userAuthPatterns) {
        if (p && controllerContent.includes(p))
            return true;
    }
    // Check hardcoded patterns
    for (const p of exports.RAILS_AUTH_PATTERNS) {
        if (controllerContent.includes(p)) {
            // Skip-detection only makes sense for before_action patterns.
            // Non-before_action patterns (http_basic, protect_from_forgery, devise)
            // have no skip equivalent — finding them always means auth is present.
            if (!p.startsWith('before_action')) {
                return true;
            }
            // For before_action patterns, check if a corresponding skip_before_action
            // disables it for the whole controller.
            // skip_before_action :authenticate_user!  (no only:/except:) = global skip.
            // skip_before_action :authenticate_user!, only: [:index] = per-action skip (we ignore).
            const skipMatch = p.replace('before_action', 'skip_before_action');
            const lines = controllerContent.split('\n');
            let skipped = false;
            for (const line of lines) {
                if (line.includes(skipMatch) && !line.includes('only:') && !line.includes('except:')) {
                    // Whole-controller skip for THIS pattern — but other before_action
                    // patterns might still apply. Mark as skipped and continue scanning.
                    skipped = true;
                    break;
                }
            }
            if (!skipped) {
                return true;
            }
            // This pattern was skipped — continue checking other patterns
        }
    }
    return false;
}
// ─────────────────────────────────────────────────────────────────────
// v0.8.0 post-release fix: Controller inheritance chain walking
// ─────────────────────────────────────────────────────────────────────
/**
 * Parses the parent class name from a Ruby controller file.
 *
 *   class Api::V1::UsersController < Api::BaseController
 *     → 'Api::BaseController'
 *
 *   class UsersController < ApplicationController
 *     → 'ApplicationController'
 *
 * Returns null if:
 *   - No class declaration found
 *   - No parent class (class with no `<`)
 *   - Parent is a framework base class (ActionController::Base, ActionController::API)
 *     — these are the chain terminators
 */
function parseParentClassName(controllerContent) {
    // Match: class FooController < BarController  OR  class Foo < Bar::Baz
    // Handle multi-line class declarations and module nesting.
    const match = controllerContent.match(/^\s*class\s+[\w:]+\s*<\s*([\w:]+)/m);
    if (!match)
        return null;
    const parent = match[1];
    // Framework base classes — chain terminators (no auth to inherit)
    // NOTE: ApplicationController is NOT a terminator — apps often put
    // before_action :require_user! there, and we should walk into it.
    const FRAMEWORK_BASES = new Set([
        'ActionController::Base',
        'ActionController::API',
        'ActionController::Metal',
    ]);
    if (FRAMEWORK_BASES.has(parent))
        return null;
    return parent;
}
/**
 * Converts a Ruby class name to a file path (relative to app/controllers/).
 *
 *   Api::BaseController          → 'api/base_controller.rb'
 *   Api::V1::UsersController     → 'api/v1/users_controller.rb'
 *   ApplicationController        → 'application_controller.rb'
 *   Api::Fasp::BaseController    → 'api/fasp/base_controller.rb'
 *
 * Algorithm:
 *   1. Split on `::` to get module path segments
 *   2. The last segment is the class name — snake_case it
 *   3. If it doesn't end with `_controller`, append `_controller.rb`; else append `.rb`
 *   4. Join module segments + filename with `/`
 */
function rubyClassNameToFilePath(className) {
    const parts = className.split('::');
    const classNamePart = parts.pop(); // last segment is the class
    const moduleParts = parts.map((p) => p.toLowerCase());
    // Snake_case the class name: BaseController → base_controller, V1 → v1
    let snake = classNamePart
        .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
        .replace(/([a-z\d])([A-Z])/g, '$1_$2')
        .toLowerCase();
    // Ensure it ends with _controller.rb
    if (!snake.endsWith('_controller')) {
        snake += '_controller';
    }
    return [...moduleParts, `${snake}.rb`].join('/');
}
/**
 * Walks the controller inheritance chain and returns true if ANY ancestor
 * (including the controller itself) declares auth that is NOT skipped by
 * a `skip_before_action` in the child or any intermediate controller.
 *
 * This fixes the v0.8.0 false-negative where Mastodon's `Api::BaseController`
 * has `before_action :require_user!` but subclasses don't — the scanner only
 * checked each file individually and missed inherited auth.
 *
 * v0.8.0 post-release fix #2: Also respects `skip_before_action` in child
 * controllers that cancel inherited `before_action` from parents. E.g.:
 *   class HealthController < ApplicationController
 *     skip_before_action :require_user!  # cancels parent's auth
 *   end
 *
 * Algorithm:
 *   1. Walk the chain from child → parent → grandparent → ...
 *   2. Collect ALL "skip_before_action :X" declarations from ALL controllers
 *      in the chain (child + intermediates)
 *   3. For each controller, check if it has auth patterns
 *   4. For each auth pattern found, check if it's skipped by ANY skip in the chain
 *   5. If any auth pattern survives all skips, return true
 *
 * @param controllerContent   Source of the controller file being checked
 * @param userAuthPatterns    User-configured auth patterns
 * @param controllerFiles     Map of controller file path → file content (for parent lookup)
 * @param visited             Set of file paths already visited (cycle detection)
 * @param maxDepth            Safety limit (default 10) to prevent infinite loops
 * @param collectedSkips      Accumulated skip patterns from child controllers (internal)
 */
function detectRailsAuthWithInheritance(controllerContent, userAuthPatterns, controllerFiles, visited = new Set(), maxDepth = 10, collectedSkips = new Set()) {
    // Collect skip_before_action patterns from THIS controller
    // (they apply to inherited before_action from parents)
    collectSkipPatterns(controllerContent, collectedSkips);
    // Check this controller's own auth (respecting skips collected so far)
    if (hasUnskippedAuth(controllerContent, userAuthPatterns, collectedSkips)) {
        return true;
    }
    if (maxDepth <= 0)
        return false;
    // Parse parent class name
    const parentClassName = parseParentClassName(controllerContent);
    if (!parentClassName) {
        return false;
    }
    // Convert parent class name to file path
    let parentFilePath = rubyClassNameToFilePath(parentClassName);
    // v1.0.4 FIX: Module-nested parent class resolution.
    //
    // When a controller file uses the Ruby module-nesting form:
    //   module Admin
    //     class DashboardController < BaseController
    //   end
    //
    // parseParentClassName returns just "BaseController" (without the "Admin::"
    // prefix). rubyClassNameToFilePath("BaseController") → "base_controller.rb"
    // — but the actual file is at "admin/base_controller.rb".
    //
    // Fix: if the parent class name has no "::" and the file isn't found at
    // the root, extract the enclosing module from the file content and try
    // prepending it as a namespace.
    if (!parentClassName.includes('::') && !controllerFiles.has(parentFilePath)) {
        const enclosingModule = extractEnclosingModule(controllerContent);
        if (enclosingModule) {
            const qualifiedParent = `${enclosingModule}::${parentClassName}`;
            const qualifiedPath = rubyClassNameToFilePath(qualifiedParent);
            if (controllerFiles.has(qualifiedPath)) {
                parentFilePath = qualifiedPath;
            }
        }
    }
    // Also try: if parent IS found at root, check if there's ALSO a
    // module-qualified version (more specific match wins)
    if (!parentClassName.includes('::')) {
        const enclosingModule = extractEnclosingModule(controllerContent);
        if (enclosingModule) {
            const qualifiedParent = `${enclosingModule}::${parentClassName}`;
            const qualifiedPath = rubyClassNameToFilePath(qualifiedParent);
            if (controllerFiles.has(qualifiedPath)) {
                parentFilePath = qualifiedPath; // Prefer module-qualified path
            }
        }
    }
    // Cycle detection
    if (visited.has(parentFilePath))
        return false;
    visited.add(parentFilePath);
    // Look up parent file content
    const parentContent = controllerFiles.get(parentFilePath);
    if (!parentContent) {
        return false;
    }
    // Recurse into parent, passing the accumulated skips (child's skips
    // apply to parent's before_action too)
    return detectRailsAuthWithInheritance(parentContent, userAuthPatterns, controllerFiles, visited, maxDepth - 1, collectedSkips);
}
/**
 * Collects all WHOLE-CONTROLLER `skip_before_action :pattern` declarations
 * from a controller file and adds them to the `skips` set.
 *
 * v0.8.0 documented limitation: per-action skips (with `only:` / `except:`)
 * are NOT honored — only whole-controller skips (without `only:` / `except:`)
 * are collected. This matches the behavior of detectRailsAuthInController.
 *
 * Extracts the symbol name (e.g. `require_user!`) from lines like:
 *   skip_before_action :require_user!       ← collected (whole-controller)
 *   skip_before_action :require_user!, only: [:index]  ← NOT collected (per-action)
 */
function collectSkipPatterns(controllerContent, skips) {
    const lines = controllerContent.split('\n');
    for (const line of lines) {
        // Only collect skips WITHOUT only: or except: (whole-controller skips)
        if (line.includes('only:') || line.includes('except:'))
            continue;
        // Match: skip_before_action :symbol_name
        const match = line.match(/skip_before_action\s+:(\w+!?)/);
        if (match) {
            skips.add(match[1]);
        }
    }
}
/**
 * Checks if a controller file has auth patterns that are NOT skipped by
 * any pattern in the `skips` set.
 *
 * This is like detectRailsAuthInController, but it also filters out auth
 * patterns whose symbol name appears in the skips set (from child controllers).
 */
function hasUnskippedAuth(controllerContent, userAuthPatterns, skips) {
    // Check user-configured patterns first
    for (const p of userAuthPatterns) {
        if (p && controllerContent.includes(p))
            return true;
    }
    // Check hardcoded patterns
    for (const p of exports.RAILS_AUTH_PATTERNS) {
        if (controllerContent.includes(p)) {
            // v1.0.5: Non-before_action patterns that can't be skipped:
            // - http_basic_authenticate_with
            // - protect_from_forgery with: :null_session
            // - doorkeeper_authorize!
            // - devise
            // - requires_login (Discourse)
            // - AdminConstraint (routing constraint)
            // - authenticate (Devise constraint)
            // - after_action :verify_authorized (Pundit safety net)
            const NON_SKIPPABLE_PREFIXES = [
                'http_basic', 'protect_from_forgery', 'doorkeeper', 'devise',
                'requires_login', 'AdminConstraint', 'authenticate',
                'after_action',
            ];
            const isNonSkippable = NON_SKIPPABLE_PREFIXES.some(prefix => p.startsWith(prefix));
            if (!p.startsWith('before_action') || isNonSkippable) {
                return true;
            }
            // Extract the symbol name from the before_action pattern
            const symbolMatch = p.match(/before_action\s+:(\w+)/);
            if (!symbolMatch)
                continue;
            const symbolName = symbolMatch[1];
            // Check if this symbol is in the skips set
            // (child has skip_before_action :require_user! which matches :require_user)
            const isSkipped = Array.from(skips).some((skip) => skip.startsWith(symbolName));
            if (isSkipped) {
                // This auth pattern is skipped by a child — continue checking other patterns
                continue;
            }
            // Also check for skip_before_action in THIS controller (whole-controller skip)
            const skipMatch = p.replace('before_action', 'skip_before_action');
            const lines = controllerContent.split('\n');
            let localSkipped = false;
            for (const line of lines) {
                if (line.includes(skipMatch) && !line.includes('only:') && !line.includes('except:')) {
                    localSkipped = true;
                    break;
                }
            }
            if (!localSkipped) {
                return true;
            }
        }
    }
    return false;
}
/**
 * Escapes a string for use in a RegExp.
 */
function escapeRegex(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
/**
 * v1.0.4: Extracts the outermost module name from a Ruby file.
 *
 *   module Admin          → 'Admin'
 *     class X < Y
 *   end
 *
 *   module Api::V1        → 'Api::V1'
 *     class X < Y
 *   end
 *
 *   class X < Y            → null (no module)
 *
 * Returns null if no module declaration is found.
 */
function extractEnclosingModule(content) {
    const match = content.match(/^\s*module\s+([\w:]+)/m);
    if (!match)
        return null;
    return match[1];
}
//# sourceMappingURL=rails-auth.js.map