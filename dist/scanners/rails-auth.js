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
    'before_action :require_user',
    'before_action :require_login',
    'before_action :require_admin',
    'before_action :require_staff',
    'before_action :require_moderator',
    'before_action :require_role',
    'before_action :require_permission',
    'before_action :authenticate_user',
    'before_action :authenticate_admin',
    'before_action :authenticate_account',
    'before_action :authenticate_person',
    'before_action :authenticate_member',
    'before_action :verify_user',
    'before_action :check_auth',
    'before_action :check_login',
    'before_action :ensure_login',
    'before_action :ensure_user',
    'before_action :authorize', // Pundit / CanCan
    'before_action :authorize_resource',
    'before_action :load_and_authorize_resource', // CanCan
    'http_basic_authenticate_with',
    'protect_from_forgery with: :null_session',
    // Devise controllers (auth endpoints themselves)
    'devise ',
];
/**
 * Patterns that explicitly DISABLE auth — if found, the controller is
 * considered public (unless a stronger auth pattern is also present).
 */
exports.RAILS_PUBLIC_PATTERNS = [
    'skip_before_action :require_user',
    'skip_before_action :require_login',
    'skip_before_action :authenticate_user',
    'skip_before_action :verify_user',
    'skip_before_action :check_auth',
    'skip_before_action :check_login',
    'skip_before_action :ensure_login',
    'skip_before_action :ensure_user',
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
/**
 * Escapes a string for use in a RegExp.
 */
function escapeRegex(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
//# sourceMappingURL=rails-auth.js.map