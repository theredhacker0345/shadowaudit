import { describe, it, expect } from 'vitest';
import { detectAuth, detectAuthInRoute } from '../src/scanners/auth';
import { parseRoutesFromCode } from '../src/scanners/express';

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

// Release-blocker repro (v2.0.0 false-safe): an auth-named middleware
// DECLARED in the ±15/+5 scope window masked an unauthenticated route as
// [auth]. Declaration ≠ application — only applied middleware counts.
const REPRO_CODE = [
  "const express = require('express');",
  "const app = express();",
  'const authMiddleware = (req, res, next) => next();',
  "app.post('/admin/delete', (req, res) => res.json({ ok: true }));",
  "app.get('/users/:id', authMiddleware, (req, res) => res.json({}));",
].join('\n');

describe('auth window: declared-but-unused middleware', () => {
  it('does NOT flag a route below a bare middleware definition (repro)', async () => {
    const routes = await parseRoutesFromCode(REPRO_CODE, 'app.js');
    const adminDelete = routes.find((r) => r.path === '/admin/delete');
    const users = routes.find((r) => r.path === '/users/:id');
    expect(adminDelete?.hasAuth).toBe(false);
    expect(users?.hasAuth).toBe(true);
  });

  it('definition-only → no auth (window scan)', () => {
    const code = `
const authMiddleware = (req, res, next) => next();
router.get('/admin/delete', handler)
`;
    // router.get is on line 3
    const result = detectAuthInRoute(code, 3, '/admin/delete', DEFAULT_PATTERNS);
    expect(result).toBe(false);
  });

  it('definition-only → no auth (bare window scan)', () => {
    const code = `
const verifyToken = (req, res, next) => next();
app.get('/admin/reset', handler)
`;
    // The declared name matches the configured pattern, but the route
    // never applies it — the declaration must not flip hasAuth.
    expect(detectAuth(code, 3, DEFAULT_PATTERNS)).toBe(false);
  });

  it('app.use mount of a locally-defined middleware → still auth', () => {
    const code = `
const authMiddleware = (req, res, next) => next();
app.use(authMiddleware);
router.get('/admin/audit', handler)
`;
    // The definition line is dropped, but the app.use APPLICATION (kept)
    // still marks the route below as protected.
    const result = detectAuthInRoute(code, 4, '/admin/audit', DEFAULT_PATTERNS);
    expect(result).toBe(true);
  });

  it('export const declaration above an unauthed route → no auth', () => {
    const code = `
export const authMiddleware = (req, res, next) => next();
app.post('/admin/delete', (req, res) => res.json({}))
`;
    expect(detectAuthInRoute(code, 3, '/admin/delete', DEFAULT_PATTERNS)).toBe(false);
  });

  it('inline middleware in route args → still auth', () => {
    const code = `
const authMiddleware = (req, res, next) => next();
router.get('/users/:id', authMiddleware, (req, res) => res.json({}))
`;
    // router.get is on line 3; authMiddleware is passed directly to the
    // route — the inline check must still report auth.
    const result = detectAuthInRoute(code, 3, '/users/:id', DEFAULT_PATTERNS);
    expect(result).toBe(true);
  });

  it('function-declared middleware above an unauthed route → no auth', () => {
    const code = `
function verifyToken(req, res, next) {
  next();
}
router.get('/admin/delete', handler)
`;
    // router.get is on line 5; the function declaration itself never
    // marks the route as protected.
    const result = detectAuthInRoute(code, 5, '/admin/delete', DEFAULT_PATTERNS);
    expect(result).toBe(false);
  });

  it('function-declared middleware applied to a route → still auth', () => {
    const code = `
function verifyToken(req, res, next) {
  next();
}
router.get('/admin/audit', verifyToken, handler)
`;
    const result = detectAuthInRoute(code, 5, '/admin/audit', DEFAULT_PATTERNS);
    expect(result).toBe(true);
  });

  it('declaration far above the window + route with no auth → no auth', () => {
    const code = [
      "const authMiddleware = (req, res, next) => next();",
      '',
      'function fill() { return null; }',
      '',
      "const other = require('./other');",
      '',
      'router.get("/public/feed", handler)',
    ].join('\n');
    // router.get is on line 7 — beyond SCAN_WINDOW_ABOVE (15), so the
    // declaration is out of the window entirely.
    const result = detectAuthInRoute(code, 7, '/public/feed', DEFAULT_PATTERNS);
    expect(result).toBe(false);
  });

  it('import-style declarations still feed route lines (documented purpose)', () => {
    const code = `
const authenticate = require('./auth')
router.get('/admin/users', getAdminUsers)
`;
    // Imports wire auth in from elsewhere — the surrounding-scope window
    // exists to see them — so this stays a positive.
    expect(detectAuth(code, 3, DEFAULT_PATTERNS)).toBe(true);
  });

  it('right-hand-side matches keep the declaration line', () => {
    const code = `
const guard = passport.authenticate('jwt', { session: false });
router.get('/admin/audit', handler)
`;
    // The pattern match (.authenticate() / passport.authenticate) is in
    // the right-hand side, not the declared name — real signal, line kept.
    const result = detectAuthInRoute(code, 3, '/admin/audit', DEFAULT_PATTERNS);
    expect(result).toBe(true);
  });
});
