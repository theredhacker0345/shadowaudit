# shadowaudit Roadmap

**Current version:** v0.4.0 (105 tests, 4 frameworks, auto-spec generation)
**Next planned:** v0.5.0

## What's shipped (v0.1.0 → v0.4.0)

| Version | Key features |
|---------|-------------|
| v0.1.0 | Express scanner, OpenAPI/Swagger parser, delta comparator, table/JSON/SARIF output |
| v0.2.0 | Django support, Express mount prefix reconciliation, FastAPI include_router detection |
| v0.2.1 | Comment stripping, expanded auth patterns |
| v0.3.0 | Object-name filtering, AST-based auth detection (88% false positive reduction on Ghost CMS) |
| v0.3.1 | FastAPI include_router prefix application, Django include() prefixes, Django cross-file auth |
| v0.4.0 | Flask support, auto-spec generation (`--generate-spec`), npm download badge |

### All issues closed
- ✅ #1 — Mount prefix reconciliation (Express, FastAPI, Django all working)
- ✅ #2 — FastAPI framework support
- ✅ #3 — Django framework support
- ✅ #4 — False positive rate on auth detection
- ✅ #5 — Configuration documentation

---

## v0.5.0 — Planned

Focus: **Depth over breadth.** v0.4.0 added Flask (framework #4). v0.5.0 focuses on making existing scanners smarter and the tool more useful in CI/CD pipelines.

### P1 — Accuracy

#### 1. Django class-based view method detection
**Problem:** Django `path()` doesn't bind to a single HTTP method. Currently all `path()` routes store method as `'GET'`. DRF ViewSets get all 6 methods, but regular class-based views don't.

**Fix:** When a `path()` references `ViewClass.as_view()`, resolve the class definition in `views.py` and check which HTTP methods are defined (`def get`, `def post`, etc.). Generate one route per defined method.

**Impact:** Correct method detection on Django projects — currently all Django routes show as GET which makes spec comparison imprecise.

**File:** `src/scanners/django.ts`

---

#### 2. FastAPI `@app.api_route()` multi-method decorator
**Problem:** FastAPI's `@app.api_route('/path', methods=['GET', 'POST'])` is not detected because the regex only matches single-method decorators (`@app.get`, `@app.post`, etc.).

**Fix:** Extend the decorator regex to match `api_route` and extract the `methods` array argument. Generate one route per method.

**Impact:** Catches multi-method routes that are currently invisible.

**File:** `src/scanners/fastapi.ts`

---

#### 3. Dynamic route mounting support (Express)
**Problem:** Some projects mount routers dynamically:
```js
const routes = [
  { path: '/auth', route: authRoute },
  { path: '/users', route: userRoute },
];
routes.forEach((route) => {
  router.use(route.path, route.route);
});
```

shadowaudit can't resolve `route.path` because it's a variable, not a string literal.

**Fix:** Detect array-of-objects patterns and track `.forEach()` / `.map()` mounts. Match the route variable to its require/import source.

**Impact:** Fixes the last remaining mount-prefix gap (found on `hagopj13/node-express-boilerplate`).

**File:** `src/scanners/express.ts`

---

### P2 — Features

#### 4. `--diff` mode (compare two specs)
**Problem:** Users want to see what changed between two scans — e.g. "what new shadow routes appeared in this PR?"

**Fix:** Add `--diff <previous-scan.json>` flag. Load the previous JSON output, compare against current scan, and highlight:
- New routes (added since last scan)
- Removed routes (deleted since last scan)
- Auth status changes (route gained/lost auth)

**Impact:** Makes shadowaudit useful for PR review — reviewers can see exactly what changed.

**File:** `src/index.ts`, new `src/comparator/diff.ts`

---

#### 5. SARIF rule help text
**Problem:** SARIF rules have `shortDescription` but no `help.text` with remediation guidance. GitHub Code Scanning shows the help text in the alert UI.

**Fix:** Add `help.text` to each rule:
- SHADOW001: "This route exists in your code but is not in your OpenAPI spec, and no auth middleware was detected. Fix by: (1) adding the route to your spec if it's intentional, or (2) adding authentication middleware, or (3) removing the route if it's a leftover test endpoint."
- SHADOW002: "This route exists in your code but is not in your OpenAPI spec. Auth middleware is present. Fix by: adding the route to your spec so it's documented."

**Impact:** Better UX in GitHub Security tab — developers see remediation guidance inline.

**File:** `src/formatters/sarif.ts`

---

#### 6. Config file validation
**Problem:** Invalid `.shadowaudit.yml` (typos, wrong types) silently uses defaults. No warning to the user.

**Fix:** Validate the config file against the `Config` interface. Log warnings for:
- Unknown fields (typos like `formatt: json` instead of `format: json`)
- Wrong-type values (e.g. `failOn: true` instead of `failOn: 'critical'`)
- Invalid enum values (e.g. `format: 'xml'` instead of `table|json|sarif`)

**Impact:** Prevents silent misconfiguration — users know immediately if their config is wrong.

**File:** `src/config.ts`

---

### P3 — Quality of life

#### 7. `--watch` mode for local development
**Problem:** Developers running shadowaudit locally have to re-run the command after every code change.

**Fix:** Add `--watch` flag that re-runs the scan when source files change. Uses `chokidar` or native `fs.watch`.

**Impact:** Better DX for local development — instant feedback as you add/remove routes.

**File:** `src/index.ts`

---

#### 8. Exit code summary in JSON output
**Problem:** When using `--format json`, the exit code isn't included in the JSON output. CI scripts have to check `$?` separately.

**Fix:** Add `exitCode` field to the JSON output:
```json
{
  "scanMeta": { ... },
  "findings": [...],
  "exitCode": 1
}
```

**Impact:** Easier CI integration — scripts can parse JSON without checking exit codes separately.

**File:** `src/formatters/json.ts`

---

#### 9. Performance: parallel file scanning
**Problem:** Large codebases (500+ files) scan sequentially. Ghost CMS (269 routes) takes ~2 seconds.

**Fix:** Use `Promise.all` with batching to scan files in parallel (e.g. 10 files at a time).

**Impact:** 3-5x speedup on large codebases. Not critical for CI (2s is fine) but matters for `--watch` mode.

**File:** `src/scanners/express.ts`, `src/scanners/fastapi.ts`, `src/scanners/django.ts`, `src/scanners/flask.ts`

---

## Summary

| # | Feature | Priority | Impact | Effort | Target |
|---|---------|----------|--------|--------|--------|
| 1 | Django class-based view methods | P1 | Correct method detection | Medium | v0.5.0 |
| 2 | FastAPI api_route decorator | P1 | Catches multi-method routes | Low | v0.5.0 |
| 3 | Dynamic route mounting | P1 | Last mount-prefix gap | High | v0.5.0 |
| 4 | `--diff` mode | P2 | PR review use case | Medium | v0.5.0 |
| 5 | SARIF rule help text | P2 | Better GitHub UX | Low | v0.5.0 |
| 6 | Config file validation | P2 | Prevents misconfiguration | Low | v0.5.0 |
| 7 | `--watch` mode | P3 | Local DX | Medium | v0.6.0 |
| 8 | Exit code in JSON | P3 | CI integration | Low | v0.5.0 |
| 9 | Parallel file scanning | P3 | Performance | Medium | v0.6.0 |

## Release criteria for v0.5.0

- [ ] Django class-based view method detection working
- [ ] FastAPI `api_route` decorator supported
- [ ] Dynamic route mounting supported
- [ ] `--diff` mode implemented
- [ ] SARIF rule help text added
- [ ] Config file validation added
- [ ] Exit code in JSON output
- [ ] 110+ tests passing
- [ ] Real-world test on at least 5 production codebases

---

## Beyond v0.5.0

### v0.6.0 — Developer experience
- `--watch` mode for local development
- Parallel file scanning (3-5x performance)
- VS Code extension (inline findings in the editor)
- Pre-commit hook integration guide

### v1.0.0 — Stability
- API frozen (no breaking changes after this)
- 120+ tests
- 10+ real-world codebases tested
- Documentation complete (all frameworks, all features)
- Performance benchmarks published
