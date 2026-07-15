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
//# sourceMappingURL=rails-auth.d.ts.map