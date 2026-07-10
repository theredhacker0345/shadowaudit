import { describe, it, expect } from 'vitest';
import { detectAuth, detectAuthInRoute } from '../../src/scanners/auth';

const DEFAULT_PATTERNS = [
  'authenticate',
  'authMiddleware',
  'requireAuth',
  'isAuthenticated',
  'verifyToken',
  'jwt.verify',
  'passport.authenticate',
  'checkAuth',
  'ensureAuth',
  'protect',
];

describe('auth detector', () => {
  it('detects inline middleware auth', () => {
    const code = `
router.get('/admin', authMiddleware, getAdmin)
`;
    // routeLine is 1-indexed; the router.get line is line 2
    const result = detectAuthInRoute(code, 2, '/admin', DEFAULT_PATTERNS);
    expect(result).toBe(true);
  });

  it('detects auth in window above route', () => {
    const code = `
const authenticate = require('./auth')
// some code
router.get('/admin/users', getAdminUsers)
`;
    // router.get is on line 4
    const result = detectAuthInRoute(code, 4, '/admin/users', DEFAULT_PATTERNS);
    expect(result).toBe(true);
  });

  it('detects array middleware', () => {
    const code = `
router.get('/secure', [verifyToken, rateLimiter], handler)
`;
    // router.get is on line 2
    const result = detectAuthInRoute(code, 2, '/secure', DEFAULT_PATTERNS);
    expect(result).toBe(true);
  });

  it('returns false for public route', () => {
    const code = `
router.get('/public', getPublic)
`;
    const result = detectAuthInRoute(code, 2, '/public', [
      'authMiddleware',
      'authenticate',
    ]);
    expect(result).toBe(false);
  });

  it('detects passport.authenticate', () => {
    const code = `
router.get('/profile',
  passport.authenticate('jwt', { session: false }),
  getProfile
)
`;
    const result = detectAuthInRoute(code, 2, '/profile', DEFAULT_PATTERNS);
    expect(result).toBe(true);
  });

  it('detects custom auth pattern from config', () => {
    const code = `
router.get('/dashboard', myCustomGuard, getDashboard)
`;
    const result = detectAuthInRoute(code, 2, '/dashboard', ['myCustomGuard']);
    expect(result).toBe(true);
  });

  it('detects jwt.verify in surrounding scope', () => {
    const code = `
function verifyRequest(req) {
  jwt.verify(req.headers.authorization, SECRET)
}
router.get('/data', verifyRequest, getData)
`;
    // router.get is on line 4
    const result = detectAuthInRoute(code, 4, '/data', DEFAULT_PATTERNS);
    expect(result).toBe(true);
  });

  it('custom pattern from config overrides nothing', () => {
    const code = `
router.get('/reports', reportAuth, getReports)
`;
    const result = detectAuthInRoute(code, 2, '/reports', ['reportAuth']);
    expect(result).toBe(true);
  });

  // Bonus sanity test — exercises the bare window-scan API exported for
  // testing, ensuring detectAuth works without the inline-route-line pass.
  it('detectAuth window scan works without inline check', () => {
    const code = `
const authenticate = require('./auth')
router.get('/x', handler)
`;
    // With `authenticate` in the configured patterns, the window scan finds it.
    expect(detectAuth(code, 3, DEFAULT_PATTERNS)).toBe(true);
    // The hardcoded list uses `.authenticate(` (with dot+paren), so the bare
    // identifier `authenticate` is NOT caught when patterns don't include it.
    expect(detectAuth(code, 3, ['nonexistentPattern'])).toBe(false);
    // A truly public route with no auth markers anywhere returns false.
    expect(detectAuth(`router.get('/x', handler)\n`, 1, ['nada'])).toBe(false);
  });

  // ─── v0.2.1: comment stripping tests ──────────────────────────────────

  it('does NOT detect auth in line comments', () => {
    const code = `
// TODO: add authenticate middleware
router.get('/public', handler)
`;
    // routeLine = 3 (the router.get line)
    const result = detectAuthInRoute(code, 3, '/public', DEFAULT_PATTERNS);
    expect(result).toBe(false);
  });

  it('does NOT detect auth in inline line comments', () => {
    const code = `
router.get('/public', handler)  // should add authenticate
`;
    const result = detectAuthInRoute(code, 2, '/public', DEFAULT_PATTERNS);
    expect(result).toBe(false);
  });

  it('does NOT detect auth in block comments', () => {
    const code = `
/* This route needs authenticate middleware added */
router.get('/public', handler)
`;
    const result = detectAuthInRoute(code, 3, '/public', DEFAULT_PATTERNS);
    expect(result).toBe(false);
  });

  it('does NOT detect auth in multi-line block comments', () => {
    const code = `
/*
 * TODO: add authenticate middleware
 * before this route goes to production
 */
router.get('/public', handler)
`;
    const result = detectAuthInRoute(code, 6, '/public', DEFAULT_PATTERNS);
    expect(result).toBe(false);
  });

  // ─── v0.2.1: expanded hardcoded patterns tests ───────────────────────

  it('detects bare auth() function call as middleware', () => {
    const code = `
router.get('/secure', auth(), handler)
`;
    const result = detectAuthInRoute(code, 2, '/secure', DEFAULT_PATTERNS);
    expect(result).toBe(true);
  });

  it('detects requireAuth() with parentheses', () => {
    const code = `
router.get('/secure', requireAuth(), handler)
`;
    const result = detectAuthInRoute(code, 2, '/secure', DEFAULT_PATTERNS);
    expect(result).toBe(true);
  });
});
