import { describe, it, expect } from 'vitest';
import {
  isEnvOnlyRoute,
  hasControllerAuth,
  hasUpstreamAuth,
  getAuthLabel,
  isRouteProtected,
} from '../src/utils/auth-context';

describe('auth-context — v1.7.0 advanced auth detection', () => {

  // ─────────────────────────────────────────────────────────────────────────
  // FIX 1: ENV-ONLY detection (3 tests)
  // ─────────────────────────────────────────────────────────────────────────

  describe('isEnvOnlyRoute — env-check if-block detection', () => {
    it('detects process.env.NODE_ENV === "test" if-block (Express pattern)', () => {
      const file = `
const express = require('express');
const app = express();
const testRouter = express.Router();
testRouter.get('/error', (req, res) => { res.status(500).send() });

if (process.env.NODE_ENV === 'test') {
  app.use(testRouter);
}
`;
      // Route is on line 5. The if-block opens on line 7 and wraps the mount
      // on line 8. We pass line 8 (the mount line).
      expect(isEnvOnlyRoute(file, 8)).toBe(true);
    });

    it('detects settings.FASTAPI_ENV == "development" if-block (FastAPI pattern)', () => {
      const file = `
from fastapi import APIRouter
api_router = APIRouter()

if settings.FASTAPI_ENV == "development":
    api_router.include_router(private.router)
`;
      // The include_router is on line 6 (1-indexed). The if-block is on line 5.
      // We pass line 6 (the mount line) — isEnvOnlyRoute walks up and finds the if.
      expect(isEnvOnlyRoute(file, 6)).toBe(true);
    });

    it('returns false when route is NOT inside an env-check if-block', () => {
      const file = `
const app = express();
const router = express.Router();
router.get('/api/users', getUsers);
app.use('/api', router);
`;
      // Route is on line 3, mount is on line 4. No env check anywhere.
      expect(isEnvOnlyRoute(file, 4)).toBe(false);
    });
  });

  // ─────────────────────────────────────────────────────────────────────────
  // FIX 2: CONTROLLER-AUTH detection (3 tests)
  // ─────────────────────────────────────────────────────────────────────────

  describe('hasControllerAuth — handler body auth check detection', () => {
    it('detects if (!req.user) return res.status(401) pattern', () => {
      const file = `
router.get('/api/profile', (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized' });
  res.json({ id: req.user.id });
});
`;
      // Route on line 1. Handler body starts at the `{` on line 1.
      // The auth check is on line 2.
      expect(hasControllerAuth(file, 1)).toBe(true);
    });

    it('detects Depends(get_current_user) pattern (FastAPI)', () => {
      const file = `
@router.get('/users/me')
async def read_users_me(current_user: User = Depends(get_current_user)):
    return current_user
`;
      // Route decorator on line 1, handler def on line 2.
      expect(hasControllerAuth(file, 1)).toBe(true);
    });

    it('returns false when handler body has no auth patterns', () => {
      const file = `
router.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});
`;
      expect(hasControllerAuth(file, 1)).toBe(false);
    });
  });

  // ─────────────────────────────────────────────────────────────────────────
  // FIX 3: UPSTREAM-AUTH detection (3 tests)
  // ─────────────────────────────────────────────────────────────────────────

  describe('hasUpstreamAuth — global app.use(authMiddleware) detection', () => {
    it('detects app.use(authenticate) before router mount', () => {
      const file = `
const express = require('express');
const app = express();
const authenticate = require('./auth');
app.use(authenticate);
const userRouter = require('./routes/users');
app.use('/users', userRouter);
`;
      // Router mount is on line 6. authenticate is on line 4 — before the mount.
      expect(hasUpstreamAuth(file, 6)).toBe(true);
    });

    it('detects app.use(passport.authenticate("jwt")) before router mount', () => {
      const file = `
const app = express();
const passport = require('passport');
app.use(passport.authenticate('jwt', { session: false }));
const adminRouter = require('./routes/admin');
app.use('/admin', adminRouter);
`;
      // Router mount on line 5. passport.authenticate on line 3.
      expect(hasUpstreamAuth(file, 5)).toBe(true);
    });

    it('returns false when no auth middleware appears before the router mount', () => {
      const file = `
const app = express();
const bodyParser = require('body-parser');
app.use(bodyParser.json());
const userRouter = require('./routes/users');
app.use('/users', userRouter);
`;
      // body-parser is NOT auth middleware.
      expect(hasUpstreamAuth(file, 5)).toBe(false);
    });
  });

  // ─────────────────────────────────────────────────────────────────────────
  // Combined helpers (getAuthLabel + isRouteProtected)
  // ─────────────────────────────────────────────────────────────────────────

  describe('getAuthLabel — 5-status label rendering', () => {
    it('returns [auth] when hasAuth is true', () => {
      expect(getAuthLabel({ hasAuth: true })).toBe('[auth]');
    });

    it('returns [upstream-auth] when upstreamAuth is true', () => {
      expect(getAuthLabel({ hasAuth: false, upstreamAuth: true })).toBe('[upstream-auth]');
    });

    it('returns [controller-auth] when controllerAuth is true', () => {
      expect(getAuthLabel({ hasAuth: false, controllerAuth: true })).toBe('[controller-auth]');
    });

    it('returns [env-only] when envOnly is true', () => {
      expect(getAuthLabel({ hasAuth: false, envOnly: true })).toBe('[env-only]');
    });

    it('returns [no auth] when no auth fields are set', () => {
      expect(getAuthLabel({ hasAuth: false })).toBe('[no auth]');
    });

    it('prefers [auth] over all other statuses when hasAuth is true', () => {
      // If hasAuth is true, the other fields should be ignored.
      expect(getAuthLabel({ hasAuth: true, envOnly: true, controllerAuth: true, upstreamAuth: true })).toBe('[auth]');
    });
  });

  describe('isRouteProtected — risk score gate', () => {
    it('returns true for hasAuth', () => {
      expect(isRouteProtected({ hasAuth: true })).toBe(true);
    });

    it('returns true for envOnly', () => {
      expect(isRouteProtected({ hasAuth: false, envOnly: true })).toBe(true);
    });

    it('returns true for controllerAuth', () => {
      expect(isRouteProtected({ hasAuth: false, controllerAuth: true })).toBe(true);
    });

    it('returns true for upstreamAuth', () => {
      expect(isRouteProtected({ hasAuth: false, upstreamAuth: true })).toBe(true);
    });

    it('returns false when no auth fields are set', () => {
      expect(isRouteProtected({ hasAuth: false })).toBe(false);
    });
  });
});
