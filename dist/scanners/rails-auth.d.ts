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
export declare const RAILS_AUTH_PATTERNS: readonly string[];
/**
 * Patterns that explicitly DISABLE auth — if found, the controller is
 * considered public (unless a stronger auth pattern is also present).
 */
export declare const RAILS_PUBLIC_PATTERNS: readonly string[];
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
export declare function detectRailsAuthInController(controllerContent: string, userAuthPatterns: string[]): boolean;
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
export declare function parseParentClassName(controllerContent: string): string | null;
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
export declare function rubyClassNameToFilePath(className: string): string;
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
export declare function detectRailsAuthWithInheritance(controllerContent: string, userAuthPatterns: string[], controllerFiles: Map<string, string>, visited?: Set<string>, maxDepth?: number, collectedSkips?: Set<string>): boolean;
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
export declare function extractEnclosingModule(content: string): string | null;
//# sourceMappingURL=rails-auth.d.ts.map