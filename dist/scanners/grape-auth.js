"use strict";
/**
 * v0.9.0: Grape API auth detection.
 *
 * Grape uses `before` blocks for auth (not `before_action` like Rails):
 *
 *   before do
 *     authenticate!
 *   end
 *
 *   before { authenticate_non_get! }
 *
 *   before do
 *     authenticate! unless current_user
 *   end
 *
 * Auth can be at the class level (applies to all routes in the class) or
 * inside a `resource`/`namespace` block (applies only to inner routes).
 *
 * We detect auth by scanning the `before` block content for known auth
 * method names. This is a string-contains check, not a Ruby parser —
 * good enough for the vast majority of real-world Grape code.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.GRAPE_AUTH_METHODS = void 0;
exports.detectGrapeAuth = detectGrapeAuth;
exports.extractBeforeBlockContent = extractBeforeBlockContent;
/**
 * Hardcoded Grape auth method names.
 *
 * These are the method names that appear inside `before do ... end` blocks
 * in Grape APIs to enforce authentication. Finding any of these in a `before`
 * block means the routes in that scope require auth.
 *
 * Sources:
 * - GitLab: `authenticate!`, `authenticate_non_get!`, `authenticate_by_gitlab_shell_token!`,
 *   `authenticated_as_admin!`, `authenticated_with_can_read_all_resources!`, `guard!`
 * - Grape README: `authenticate!` (custom helper)
 * - Devise: `authenticate_user!`
 * - Doorkeeper: `doorkeeper_authorize!`
 * - Pundit: `authorize!`
 */
exports.GRAPE_AUTH_METHODS = [
    'authenticate!',
    'authenticate_non_get!',
    'authenticate_user!',
    'authenticate_admin!',
    'authenticate_by_gitlab_shell_token!',
    'authenticate_by_gitlab_shell_or_workhorse_token!',
    'authenticated_with_can_read_all_resources!',
    'authenticated_as_admin!',
    'authorize_read_application_statistics!',
    'require_user!',
    'require_login!',
    'require_admin!',
    'doorkeeper_authorize!',
    'guard!',
    'authorize!',
];
/**
 * Checks whether a `before` block's content contains any auth method call.
 *
 * @param beforeBlockContent  The source code inside the `before do ... end` block
 * @returns true if any auth method is found
 *
 * @example
 * detectGrapeAuth('authenticate!')                    // true
 * detectGrapeAuth('authenticate_non_get!')            // true
 * detectGrapeAuth('set_current_organization')         // false (not auth)
 * detectGrapeAuth('authenticate! unless current_user') // true
 */
function detectGrapeAuth(beforeBlockContent) {
    for (const method of exports.GRAPE_AUTH_METHODS) {
        if (beforeBlockContent.includes(method)) {
            return true;
        }
    }
    return false;
}
/**
 * Extracts the content of a `before` block from a line and optionally
 * subsequent lines.
 *
 * Handles two forms:
 *   1. `before { authenticate! }`  — inline lambda, content is between { }
 *   2. `before do ... end`          — multiline block, content is between do/end
 *
 * For form 2, this function returns the content on the SAME line after `do`
 * (the caller is responsible for collecting subsequent lines until `end`).
 *
 * @returns The inline content (form 1) or the same-line content after `do` (form 2),
 *          or null if the line doesn't open a before block.
 */
function extractBeforeBlockContent(line) {
    // Form 1: before { ... }
    const inlineMatch = line.match(/before\s*\{([^}]+)\}/);
    if (inlineMatch) {
        return inlineMatch[1];
    }
    // Form 2: before do ... (content on same line after do)
    const doMatch = line.match(/before\s+do\s*(.*)$/);
    if (doMatch) {
        return doMatch[1] || '';
    }
    // Form 3: before do (nothing on same line, content is on next lines)
    // Caller handles this by collecting lines until `end`.
    if (/^\s*before\s+do\s*$/.test(line)) {
        return '';
    }
    return null;
}
exports.default = detectGrapeAuth;
//# sourceMappingURL=grape-auth.js.map