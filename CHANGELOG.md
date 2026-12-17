# Changelog

All notable changes to shadowaudit are documented here.
Format based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
Versions follow [Semantic Versioning](https://semver.org/).

## [3.0.0] - 2026-12-17

### Added
- `--report` flag: self-contained interactive HTML report (risk dashboard, OWASP grid, filterable findings, remediation hints) as the new default artifact.
- `shadowaudit check` CI gate: fails the build on new critical findings against a baseline (`--update-baseline` to accept current state).
- Critical-finding alerts and operator messaging now arrive through the dashboard inbox instead of email.
- Framework auto-detect no longer defaults bare `package.json` projects to Express — a frontend/CLI repo or a Python backend no longer scans as Express and reports a confident false "0 routes, LOW RISK". Undetectable projects now fail with guidance instead of a wrong green report.
- `SHADOWAUDIT_TOKEN` env var override for the cloud token (CI pipelines and locked-down machines), and a clear warning when the token file exists but is unreadable (Windows ACLs) instead of "no token saved".

### Fixed
- **False-safe auth bug**: files that merely *define* an auth middleware no longer mark every route in that file as authenticated — the auth window now requires the middleware to be *applied* (this was the one mistake a security buyer never forgives).
- **Silent SARIF failure**: `--format sarif` without `--spec` now exits with a clear error instead of writing a 0-byte report and exiting 0.
- Single-file projects no longer fail auto-detect with exit 2.
- SARIF output no longer emits a spec-dependent `--spec` requirement for the default flow.

### Changed
- License retitled to **shadowaudit Public License 1.1 (SPL 1.1, based on BSL 1.1)** with cure-period termination and output-resale clauses; COPYING trio shipped in the npm package. npm versions ≤ 2.0.0 remain MIT forever.
- Post-scan CTA points at the Cloudflare Workers dashboard (the Vercel deployment is retired); the no-token path shows the free GitHub/GitLab sign-in instead of subscription-first instructions.

## [2.0.0] - 2026-11-28

### Changed
- Release 2.0.0: stabilized watcher and integration tests; badge v2 groundwork.
- **License changed: MIT → Business Source License 1.1 (modified).** Versions 2.0.0 and earlier remain MIT; 2.1.0 and later ship under BSL 1.1 (modified) — free for individuals and internal security research, paid for commercial use. See LICENSE.

## [1.8.0] - 2026-08-24

### Fixed — 3 false-positive bugs found via adversarial QA

**Bug 1 (CRITICAL): Array spread in middleware args not detected**
- Pattern: `const middlewares = [middleware.activitypub.verify]; app.post('/inbox', [...middlewares], handler)`
- The scanner reported `[no auth]` because `checkNodeForAuth()` didn't handle `SpreadElement` nodes inside `ArrayExpression` arguments.
- Impact: 66 false positives on NodeBB's ActivityPub routes alone.
- Fix: Added `SpreadElement` case to `checkNodeForAuth()` + new `resolveSpreadAuth()` function that looks up the spread variable's declaration in the file content and checks each array element for auth indicators. Also handles plain identifier middleware (e.g., `app.get('/actor', middlewares, handler)`).

**Bug 2: Vue.js composables picked up as Express routes**
- Pattern: Directus's `src/composables/use-ai-context.ts` contains `router.post(...)` but it's a Vue frontend composable, not an Express server route.
- Impact: 29 false positives on Directus.
- Fix: Added `use-*.ts`/`use-*.js` files to the default exclusion list in `shouldExcludeFile()`.

**Bug 3: CLI commands picked up as Express routes**
- Pattern: Strapi's `src/cli/commands/` directory contains CLI route definitions that look like Express routes but are not exposed via HTTP.
- Impact: 20 false positives on Strapi.
- Fix: Added `cli/commands/` directory to the default exclusion list. Also added `examples/`/`example/` directories (KeystoneJS fix — 3 false positives).

### Verified on real-world repos

| Repo | Before v1.8.0 | After v1.8.0 | Reduction |
|------|:------------:|:------------:|:---------:|
| NodeBB | 66 [no auth] | 49 [no auth] | -17 (26% reduction) |
| Directus | 30 routes | 1 route | -29 (Vue composables excluded) |
| Strapi | 28 routes | 1 route | -27 (CLI commands excluded) |
| KeystoneJS | 7 routes | 1 route | -6 (examples excluded) |

### Tests
- All 515 tests still passing (no regressions)

## [1.7.0] - 2026-08-23

### Added — 3 new false-positive reduction patterns

This release cuts the false-positive rate by detecting 3 auth enforcement
patterns the basic `hasAuth` check missed. Routes matching these patterns
are downgraded from CRITICAL → INFO and no longer count in the risk score.

**1. Conditional router mounting detection (`[env-only]`)**

Routes mounted inside an environment check (e.g. `if (NODE_ENV === 'test')`)
are now tagged `[env-only]` in yellow — they only exist in dev/test, not
production. Detected via AST parent-chain walk (Express/NestJS) and
string-based indentation analysis (Python/Rails).

Patterns caught:
- `if (process.env.NODE_ENV === 'test') app.use(router)` (Express)
- `if (settings.FASTAPI_ENV == "development"): api_router.include_router(...)` (FastAPI)
- `if (env.ENVIRONMENT === "test") { koa.use(errors.routes()) }` (Koa/Outline)

**2. Controller-level auth check detection (`[controller-auth]`)**

Routes where auth is checked INSIDE the handler function body (not via
middleware on the router) are now tagged `[controller-auth]` in blue.
Detected via a shallow scan (max 30 lines) of the handler body for known
auth patterns.

Patterns caught:
- `if (!req.user) return res.status(401)` (Express)
- `if (!req.accountability) throw new ForbiddenError()` (Directus)
- `current_user: User = Depends(get_current_user)` (FastAPI)
- `@UseGuards(AuthGuard)` / `@Roles('admin')` (NestJS)
- `request.user.is_authenticated` (Django)

**3. Global upstream middleware detection (`[upstream-auth]`)**

When `app.use(authenticate)` appears BEFORE `app.use('/path', router)` in
the same file, all routes in that router are tagged `[upstream-auth]` in blue.
Detected by scanning for known auth middleware names in `app.use()` calls
that precede the router mount.

Middleware names caught: `authenticate`, `requireAuth`, `verifyToken`,
`jwtMiddleware`, `passport.authenticate`, `authMiddleware`, `checkAuth`,
`ensureLoggedIn`, `tokenAuth`, `bearerAuth`, `authGuard`, + 3 more.

### Changed — table formatter + severity assignment

- **Auth column now shows 5 statuses** (was 2):
  - `[auth]` — green — route-level auth middleware detected ✅
  - `[upstream-auth]` — blue — auth applied globally upstream
  - `[controller-auth]` — blue — auth checked inside controller
  - `[env-only]` — yellow — route only mounted in dev/test env ⚠️
  - `[no auth]` — red — no auth detected at any level 🚨
- **Severity assignment** (src/comparator.ts):
  - Routes with `envOnly` / `controllerAuth` / `upstreamAuth` are downgraded
    to INFO (was CRITICAL). Only `[no auth]` routes are CRITICAL.
- **Risk score**: only `[no auth]` routes count as CRITICAL in the formula.
  The other 3 statuses count as INFO, dramatically reducing false-positive
  risk scores.
- **INFO log lines** (the `→ routes.ts:N [auth]` lines) now show all 5 statuses
  (was only `[auth]` / `[no auth]`).
- Table column widths adjusted to fit the new longer auth labels.

### Tests
- 20 new tests in `tests/auth-context.test.ts` (3 per pattern + 11 helper tests)
- All 515 tests passing (was 495)
- Existing tests unchanged — no regressions

### Files
- `src/utils/auth-context.ts` — NEW — central detection module (all 3 patterns)
- `src/types.ts` — added `envOnly?`, `controllerAuth?`, `upstreamAuth?` to Route
- `src/scanners/express.ts` — wired all 3 detections into route creation
- `src/scanners/fastapi.ts` — wired all 3 detections (string-based)
- `src/comparator.ts` — severity assignment uses new auth fields
- `src/formatters/table.ts` — 5-status auth column + wider AUTH column
- `src/index.ts` — INFO log lines show 5 statuses

## [1.6.0] - 2026-08-23

### Added
- **OWASP API Security Top 10 (2023) mapping** — every finding now maps to its
  OWASP category (API1-API10) with full names + short names:
  - `API1: Broken Object Level Authorization (BOLA)` — CRITICAL/HIGH + no auth + GET
  - `API5: Broken Function Level Authorization (BFLA)` — CRITICAL + no auth + destructive methods (POST/PUT/PATCH/DELETE)
  - `API9: Improper Inventory Management (Shadow APIs)` — undocumented routes (HIGH/INFO)
  - Plus all 7 other OWASP categories for completeness
- **Risk Score (0-100)** — every scan now outputs a single risk score in the summary box:
  - Formula: `100 − (critical×15) − (high×7) − (info×1)`, capped at 0
  - Bands: `0-30 CRITICAL RISK` (red), `31-60 HIGH RISK` (yellow), `61-80 MEDIUM RISK` (blue), `81-100 LOW RISK` (green)
  - Color-coded with chalk — instantly see whether your API surface is getting better or worse
- **`.shadowauditignore` file support** — like `.gitignore` but for routes:
  - Place a `.shadowauditignore` file in your scan directory
  - Each line is a glob pattern matching route paths (not file paths)
  - Supports `#` comments, blank lines, and `!` negation (re-include)
  - Patterns use `minimatch` syntax (same as `.gitignore`)
  - Filtered routes are removed from findings + the total routes count
  - Risk score is recalculated based on remaining findings
  - Logs: `.shadowauditignore: excluded N finding(s) and M route(s) matching K pattern(s)`
- New `OWASP` column in the table formatter showing the mapped category per finding
- Footer reference section listing each OWASP category used in the scan, with descriptions

### Changed
- Table formatter now has 7 columns (was 6) — added `OWASP` between SEVERITY and METHOD
- Scan summary box now includes `Risk Score` and `Risk Band` rows
- `cli-table3` column widths adjusted to fit the new OWASP column

### Example output (v1.6.0)

```text
┌──────────┬────────────────┬────────┬──────────────────────────────┬──────┬──────┐
│ SEVERITY │ OWASP          │ METHOD │ PATH                         │ AUTH │
├──────────┼────────────────┼────────┼──────────────────────────────┼──────┼──────┤
│ CRITICAL │ API5 (BFLA)    │ POST   │ /admin/delete                │ NO   │
│ CRITICAL │ API1 (BOLA)    │ GET    │ /api/internal/metrics        │ NO   │
└──────────┴────────────────┴────────┴──────────────────────────────┴──────┴──────┘
┌─────────────────────────────────────────────┐
│  SCAN SUMMARY                               │
│  Total routes scanned : 5                   │
│  Documented           : 1                   │
│  Undocumented         : 4                   │
│  🔴 CRITICAL          : 4                   │
│  Risk Score           : 40/100              │
│  Risk Band            : HIGH RISK           │
└─────────────────────────────────────────────┘

── OWASP API Security Top 10 (2023) mappings in this scan ──
  API1: Broken Object Level Authorization (BOLA)
  API5: Broken Function Level Authorization (BFLA)
  Reference: https://owasp.org/API-Security/editions/2023/en/0x11-t10/
```

## [1.5.0] - 2026-08-11

### Added
- **Post-scan CTA block**: after every scan (without --cloud), prints a branded block with the dashboard URL and badge markdown so users know where to view results
- **Token persistence**: `--cloud` now saves the token to `~/.shadowaudit/token` so future non-cloud scans show the correct dashboard URL
- **`--share` flag**: creates a shareable read-only report link (expires in 7 days) by uploading results to `/api/share`
- **GitHub Actions annotations**: when `GITHUB_ACTIONS=true`, emits `::error` annotations for CRITICAL findings and `::warning` for HIGH findings — visible in PR diffs
- **GitHub Actions step summary**: when `GITHUB_STEP_SUMMARY` is set, appends a markdown table of critical/high findings to the run summary page
- 69 new tests (495 total, all passing)

### Changed
- CTA block reads token from `~/.shadowaudit/token` with fallback to legacy `~/.shadowaudit-cloud-token`
- `--share` sends `x-shadowaudit-cli: 1` header to bypass dashboard bot protection

## [1.3.0] - 2026-08-09

### Added
- Framework validation: `--framework spring` alias for `springboot`
- Invalid framework names now exit with code 2 (instead of silently falling back)
- 11 new regression tests (426 total)

### Fixed
- Express auth false-positive: `auth.optional`, `authOptional`, and `optionalAuth` no longer falsely flagged as auth middleware
- Spring Boot `@ResponseBody` method name extraction — annotation between `public` and return type no longer causes method name to show as `unknown()`

## [1.2.0] - 2026-07-12

### Added
- **API Bill of Materials (ABOM)** — `abom-1.0` schema: cryptographically signed, versioned, diffable route manifest (the API equivalent of an SBOM)
- Composite Risk Score (0-100 per route): undocumented (+30), no-auth (+25), sensitive-path (+15), dynamic-param/BOLA (+10), destructive-method (+10), undocumented-and-unauthenticated (+10)
- Severity bands: 0-29 INFO · 30-59 MEDIUM · 60-79 HIGH · 80-100 CRITICAL
- CLI flags: `--abom`, `--abom-sign`, `--abom-output <path>`, `--abom-diff <a> <b>`
- ABOM diff engine reporting added/removed/auth-changed/risk-changed routes between two ABOM files
- ed25519 cryptographic signing via `ABOM_SIGNING_KEY` environment variable
- Versioned manifest carrying `version` field and generated timestamp (designed for CI artifacts: sign once, attach to release, verify downstream)
- 20 new tests covering ABOM generation, schema validation, ed25519 signing/verification, risk-score computation, and the diff engine (426 total, was 415)

## [1.1.0] - 2026-06-14

### Added
- **Spring Boot scanner** (8th framework) — Java parser for `@RestController`/`@Controller` classes
- All 5 shortcut method annotations: `@GetMapping`, `@PostMapping`, `@PutMapping`, `@DeleteMapping`, `@PatchMapping`
- Generic `@RequestMapping` with `method=` parameter
- Class-level `@RequestMapping` base path prefix
- Bare `@RequestMapping` (no method) emits `ANY` method
- `value={...}` array path syntax
- Spring Security auth detection: `@PreAuthorize`, `@PostAuthorize`, `@Secured`, `@RolesAllowed` (JSR-250)
- Class-level auth inheritance (auth on class applies to ALL methods)
- Auth annotations detected above OR below the route annotation
- User-configured custom auth patterns via `.shadowaudit.yml`
- Auto-detection via `pom.xml` or `build.gradle` (containing `spring-boot-starter-web` / `spring-boot-starter-webflux` / `org.springframework.boot`)
- Skip `target/`, `build/`, `.gradle/`, and `src/test/java/` directories
- Non-public methods skipped (Spring doesn't register them)
- `//` line comments and `/* */` block comments stripped before route detection
- 20-line forward scan window for `class` keyword (handles 6+ stacked annotations)
- Class-stop regex handles `final`/`abstract`/`static` modifiers; brace-stop allows trailing comments (`} // end of class`)
- 22 functional tests + 27 brutal adversarial tests targeting 13 weaknesses (415 total, was 388)
- Real-world validation on Spring PetClinic: 17/17 routes detected, 0% false-positive rate, 0% false-negative rate

### Fixed
- 5 adversarial QA weaknesses resolved (4 documented as known limitations)

## [1.0.5] - 2026-05-18

### Added
- 9 new auth patterns including `require_moderator_or_admin_permissions`, `requires_login`, `after_action :verify_authorized`, `AdminConstraint`, and `authenticate`
- Scope bare path form (`scope '/tag' do`)
- Framework detection priority (Gemfile before `package.json`)
- `--format json` without `--spec` (scan-only mode)
- `--allowlist` without `--spec`
- Auth detection: 96 → 736 routes (7.7× improvement)
- 98.2% false-positive reduction on Mastodon: 505 → 9 CRITICAL (with allowlist)

### Changed
- Redirect detection in `with_options`

## [1.0.4] - 2026-04-22

### Added
- Module-nested parent class resolution (`module Admin; class X < BaseController`)
- `module:` modifier on individual resources
- `--allowlist` flag (configurable public route patterns)
- Expanded test/mock file exclusion
- 97.4% false-positive reduction on Mastodon: 505 → 13 CRITICAL

### Fixed
- `resources :name do` regex (no comma form)

## [1.0.3] - 2026-03-15

### Added
- Flask `Blueprint(url_prefix=...)` support
- Grape scanner runs without `config/routes.rb`
- Express `app.get(['/path1', '/path2'], handler)` array paths

### Fixed
- `--reverse --format json` stdout corruption

## [1.0.1] - 2026-02-10

### Added
- `--coverage` NaN guard
- `--ignore-paths` flag with exact, prefix wildcard, and universal matching modes
- NestJS `@Version()` decorator support
- Spec validation: missing, invalid, and no-paths cases

### Changed
- Exit code 2 emitted for all tool errors (hardening of v1.0.0 behavior)
- Express graph-based mount prefix resolution extended to 3-level deep router chains

## [1.0.0] - 2026-01-15

### Added
- **GA release**
- `--reverse` mode (dead spec entries — routes in spec but not in code)
- `--coverage` (spec completeness scoring 0-100)
- `--format markdown` (PR-ready CI output)
- `--ignore-paths` (suppress known-good routes)
- NestJS `@Version()` support
- Express 3-level router chain via graph-based DFS mount prefix resolution
- Exit code 2 for tool errors
- Spec validation before comparison

## [0.9.0] - 2025-12-12

### Added
- **Grape API scanner** (7th framework) — `lib/api/*.rb` parser supporting `resource`, `namespace`, `route_param`, `before` auth, mount cross-file resolution, and prefix/version
- Rails concern expansion: `concern :approvable do ... end` plus `concerns: :name` (symbol, array, and percent-i forms)
- Validated on GitLab: 1,017 `/api/v4/` routes detected
- Mastodon: 0 `unknown#unknown` routes remaining

## [0.8.2] - 2025-11-20

### Added
- `with_options to:` mapping support
- `controller:` modifier (symbol + string form)

### Fixed
- Pluralization: `history` → `histories`, `policy` → `policies`, `church` → `churches`
- Mastodon false positives cut to 216 (57% total reduction from v0.8.0)

## [0.8.1] - 2025-10-25

### Added
- Controller inheritance chain walking (`Api::BaseController` → `ApplicationController`)
- Broader auth patterns: `doorkeeper_authorize!`, `require_authentication`, `require_authenticated_user`
- `controllerAction` inference for member/collection blocks
- Singular resource pluralization
- Mastodon false positives cut 48% (505 → 264)

## [0.8.0] - 2025-09-18

### Added
- **Rails scanner** (6th framework) — block-aware `config/routes.rb` parser
- Routing macros: `namespace`, `scope`, `resources`/`resource`, `member`/`collection` blocks, `devise_for`, and `draw(:subfile)`
- Cross-file auth via `before_action`
- Validated on Mastodon: 743 routes, 198 auth detected

## [0.7.1] - 2025-08-30

### Fixed
- NestJS sibling-route auth leak (adversarial QA)
- `'Public'` pattern false positive
- `--watch` + `--generate-spec` ordering
- `--watch` process persistence

## [0.7.0] - 2025-07-12

### Added
- **NestJS scanner** (5th framework)
- `--watch` mode (debounced re-scan)
- Parallel file scanning (`--concurrency`)

### Fixed
- NestJS sibling-route auth leak

## [0.6.1] - 2025-06-15

### Fixed
- `--diff` without `--spec` exit code
- Django function-based view (FBV) auth false positive when class-based views (CBVs) are in the same file

## [0.6.0] - 2025-05-20

### Added
- `--diff` mode (local cache, new/resolved findings)
- Django class-based views: `ModelViewSet`, `APIView`, DRF generics

## [0.5.1] - 2025-04-22

### Fixed
- `generate-spec` stdout corruption
- Flask tuple methods
- FastAPI `api_route` auth leak
- Empty spec paths

## [0.5.0] - 2025-03-15

### Added
- FastAPI `@app.api_route()` multi-method support
- SARIF rule help text
- Config validation
- Exit code in JSON output

## [0.4.0] - 2025-02-10

### Added
- **Flask support** (4th framework)
- Auto-spec generation (`--generate-spec`)
- npm download badge

## [0.3.1] - 2025-01-12

### Added
- FastAPI `include_router` prefix application
- Django `include()` prefixes
- Django cross-file auth

## [0.3.0] - 2024-12-15

### Added
- Object-name filtering
- AST-based auth detection (88% false-positive reduction on Ghost CMS)

## [0.2.1] - 2024-11-18

### Added
- Comment stripping
- Expanded auth patterns

## [0.2.0] - 2024-10-12

### Added
- **Django support** (3rd framework)
- FastAPI `include_router` detection

### Fixed
- Express mount prefix reconciliation

## [0.1.0] - 2024-09-15

### Added
- Express scanner (first framework)
- OpenAPI/Swagger parser
- Delta comparator (shadow route detection)
- Output formats: table, JSON, SARIF

[1.3.0]: https://gitlab.com/theredhacker0345/shadowaudit/-/tags/v1.3.0
[1.2.0]: https://gitlab.com/theredhacker0345/shadowaudit/-/tags/v1.2.0
[1.1.0]: https://gitlab.com/theredhacker0345/shadowaudit/-/tags/v1.1.0
[1.0.5]: https://gitlab.com/theredhacker0345/shadowaudit/-/tags/v1.0.5
[1.0.4]: https://gitlab.com/theredhacker0345/shadowaudit/-/tags/v1.0.4
[1.0.3]: https://gitlab.com/theredhacker0345/shadowaudit/-/tags/v1.0.3
[1.0.1]: https://gitlab.com/theredhacker0345/shadowaudit/-/tags/v1.0.1
[1.0.0]: https://gitlab.com/theredhacker0345/shadowaudit/-/tags/v1.0.0
[0.9.0]: https://gitlab.com/theredhacker0345/shadowaudit/-/tags/v0.9.0
[0.8.2]: https://gitlab.com/theredhacker0345/shadowaudit/-/tags/v0.8.2
[0.8.1]: https://gitlab.com/theredhacker0345/shadowaudit/-/tags/v0.8.1
[0.8.0]: https://gitlab.com/theredhacker0345/shadowaudit/-/tags/v0.8.0
[0.7.1]: https://gitlab.com/theredhacker0345/shadowaudit/-/tags/v0.7.1
[0.7.0]: https://gitlab.com/theredhacker0345/shadowaudit/-/tags/v0.7.0
[0.6.1]: https://gitlab.com/theredhacker0345/shadowaudit/-/tags/v0.6.1
[0.6.0]: https://gitlab.com/theredhacker0345/shadowaudit/-/tags/v0.6.0
[0.5.1]: https://gitlab.com/theredhacker0345/shadowaudit/-/tags/v0.5.1
[0.5.0]: https://gitlab.com/theredhacker0345/shadowaudit/-/tags/v0.5.0
[0.4.0]: https://gitlab.com/theredhacker0345/shadowaudit/-/tags/v0.4.0
[0.3.1]: https://gitlab.com/theredhacker0345/shadowaudit/-/tags/v0.3.1
[0.3.0]: https://gitlab.com/theredhacker0345/shadowaudit/-/tags/v0.3.0
[0.2.1]: https://gitlab.com/theredhacker0345/shadowaudit/-/tags/v0.2.1
[0.2.0]: https://gitlab.com/theredhacker0345/shadowaudit/-/tags/v0.2.0
[0.1.0]: https://gitlab.com/theredhacker0345/shadowaudit/-/tags/v0.1.0
