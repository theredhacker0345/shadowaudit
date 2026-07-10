# shadowaudit v0.3.0 Roadmap

This file tracks planned improvements for v0.3.0, based on real-world testing
against production codebases (Ghost CMS, node-express-boilerplate, and others).

## Priority 1 — Accuracy improvements (fix false positives/negatives)

### 1. Object-name filtering for Express route detection

**Problem:** shadowaudit matches ANY `.get('string')` MemberExpression, not just
`app.get()` / `router.get()`. This produces false positives like:

```
GET paths → config.get('paths')           ← false positive
GET caching:admin:maxAge → config.get()   ← false positive
```

**Fix:** Only match route calls when the object name is a known Express object:
`app`, `router`, `api`, `server`. Skip `config`, `settings`, `store`, etc.

**Impact:** Eliminates ~11 false positives on Ghost CMS scan (3.6% of findings).

**File:** `src/scanners/express.ts` — `isMemberCall()` function

---

### 2. Configurable auth pattern recognition

**Problem:** Ghost CMS uses `mw.authAdminApi` as its auth middleware. shadowaudit
doesn't recognize this because `authAdminApi` isn't in the hardcoded patterns.
Result: 213 routes incorrectly reported as `[no auth]`.

**Fix:** Two approaches:
- **Quick fix:** Add `authAdmin` and `authenticatePublic` to hardcoded patterns
- **Proper fix:** AST-based auth detection — walk the route's CallExpression
  arguments directly and check if any argument is an Identifier whose name
  contains "auth" (case-insensitive). This catches ANY auth-named middleware
  without needing a pattern list.

**Impact:** Eliminates 213 false positives on Ghost CMS scan (70% of findings).

**File:** `src/scanners/auth.ts` — new `detectAuthFromAST()` function

---

### 3. Multi-line route declaration auth detection

**Problem:** Ghost uses multi-line route declarations:
```js
router.post('/db/backup',
    mw.authAdminApi,
    http(api.db.backupContent)
);
```

The inline auth check scans the route line + 5 continuation lines, but the
auth middleware is on the 2nd line. The check DOES scan this line, but the
pattern matching fails because `authAdminApi` isn't recognized.

**Fix:** Once #2 (AST-based auth detection) is implemented, this is automatically
solved — the AST walker will see `mw.authAdminApi` as the 2nd argument to
`router.post()`.

**File:** `src/scanners/express.ts` — `extractRoutes()` function

---

### 4. FastAPI `include_router` prefix application

**Problem:** `app.include_router(router, prefix='/api/v1')` is detected but
the prefix is NOT applied to routes. Routes show as `/users` instead of
`/api/v1/users`.

**Fix:** Track `router = APIRouter()` variable assignments across files. When
`app.include_router(routerVar, prefix='/api')` is detected, find the file where
`routerVar` is defined and prepend the prefix to all routes in that file.

**Impact:** Eliminates false positives on FastAPI projects using include_router.

**File:** `src/scanners/fastapi.ts` — new `applyIncludeRouterPrefixes()` function

---

### 5. Django cross-file auth detection

**Problem:** Auth declared in `views.py` is not detected when scanning `urls.py`.
The `@login_required` decorator and `permission_classes = [IsAuthenticated]`
are in the view file, not the URLconf.

**Fix:** When scanning `urls.py`, resolve view references (`views.UserList` →
`apps/users/views.py`) and read the corresponding view file to check for auth
decorators and permission classes on the view class/function.

**Impact:** Eliminates false positives on Django projects with separate views files.

**File:** `src/scanners/django.ts` — new `detectAuthFromViewFile()` function

---

## Priority 2 — New features

### 6. Dynamic route mounting support

**Problem:** `hagopj13/node-express-boilerplate` uses dynamic mounting:
```js
const defaultRoutes = [
  { path: '/auth', route: authRoute },
  { path: '/users', route: userRoute },
];
defaultRoutes.forEach((route) => {
  router.use(route.path, route.route);
});
```

shadowaudit can't resolve this because the mount prefix is a variable
(`route.path`), not a string literal.

**Fix:** Detect array-of-objects patterns like `[{ path: '/x', route: routerX }]`
and track `.forEach()` mounts. This is complex — may require data-flow analysis.

**Impact:** Fixes mount prefix detection on projects using dynamic route config.

**File:** `src/scanners/express.ts` — `detectMountPoints()` function

---

### 7. Python `@app.api_route()` multi-method decorator

**Problem:** FastAPI's `@app.api_route('/path', methods=['GET', 'POST'])` is not
detected because the regex only matches single-method decorators.

**Fix:** Extend the decorator regex to match `api_route` and extract the
`methods` array argument. Generate one route per method.

**File:** `src/scanners/fastapi.ts` — `DECORATOR_REGEX`

---

### 8. Django class-based view method detection

**Problem:** Django `path()` doesn't bind to a single HTTP method. Currently
all `path()` routes store method as `'GET'`. DRF ViewSets get all 6 methods,
but regular class-based views don't.

**Fix:** When a `path()` references `ViewClass.as_view()`, resolve the class
definition and check which HTTP methods are defined (`def get`, `def post`,
etc.). Generate one route per defined method.

**File:** `src/scanners/django.ts` — `parseRoutesFromDjangoFile()`

---

## Priority 3 — Quality of life

### 9. SARIF rule descriptions

**Problem:** SARIF rules have `shortDescription` but no `fullDescription` or
`help.text` with remediation guidance.

**Fix:** Add `help.text` to each rule with remediation steps (e.g. "Add this
route to your OpenAPI spec, or add authentication middleware").

**File:** `src/formatters/sarif.ts`

---

### 10. Config file validation

**Problem:** Invalid `.shadowaudit.yml` (typos, wrong types) silently uses
defaults. No warning to the user.

**Fix:** Validate the config file against the `Config` interface shape. Log
warnings for unknown fields or wrong-type values.

**File:** `src/config.ts` — new `validateConfig()` function

---

## Summary

| # | Improvement | Priority | Impact | Effort |
|---|-------------|----------|--------|--------|
| 1 | Object-name filtering | P1 | Eliminates config.get() false positives | Low |
| 2 | AST-based auth detection | P1 | Eliminates 70% of false positives on Ghost | Medium |
| 3 | Multi-line auth detection | P1 | Solved by #2 | — |
| 4 | FastAPI include_router prefixes | P1 | Fixes FastAPI mount prefixes | Medium |
| 5 | Django cross-file auth | P1 | Fixes Django auth false negatives | Medium |
| 6 | Dynamic route mounting | P2 | Fixes dynamic-mount projects | High |
| 7 | FastAPI api_route decorator | P2 | Catches multi-method routes | Low |
| 8 | Django class-based view methods | P2 | Correct method detection | Medium |
| 9 | SARIF rule descriptions | P3 | Better GitHub Code Scanning UX | Low |
| 10 | Config file validation | P3 | Better UX for config errors | Low |

## Release criteria for v0.3.0

- [ ] Object-name filtering implemented and tested
- [ ] AST-based auth detection implemented and tested
- [ ] Ghost CMS scan produces < 5% false positive rate (down from 70%)
- [ ] FastAPI include_router prefix application working
- [ ] Django cross-file auth detection working
- [ ] 90+ tests passing
- [ ] Real-world test on at least 3 production codebases
