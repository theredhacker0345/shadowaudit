# shadowaudit Roadmap

**Current version:** v1.3.0 (426 tests, 8 frameworks [Express, FastAPI, Django, Flask, NestJS, Rails, Grape, Spring Boot], ABOM (API Bill of Materials) + composite risk scoring, adversarial QA gauntlet, 0% false-positive rate on Spring PetClinic, 98.2% false-positive reduction on Mastodon, framework validation, auth.optional fix)

**License:** MIT (free, forever — no paid tiers currently planned)

## What's shipped (v0.1.0 → v1.3.0)

| Version | Key features |
|---------|-------------|
| v0.1.0 | Express scanner, OpenAPI/Swagger parser, delta comparator, table/JSON/SARIF output |
| v0.2.0 | Django support, Express mount prefix reconciliation, FastAPI include_router detection |
| v0.2.1 | Comment stripping, expanded auth patterns |
| v0.3.0 | Object-name filtering, AST-based auth detection (88% false positive reduction on Ghost CMS) |
| v0.3.1 | FastAPI include_router prefix application, Django include() prefixes, Django cross-file auth |
| v0.4.0 | Flask support, auto-spec generation (`--generate-spec`), npm download badge |
| v0.5.0 | FastAPI `@app.api_route()` multi-method, SARIF rule help text, config validation, exit code in JSON |
| v0.5.1 | Bug fixes: generate-spec stdout corruption, Flask tuple methods, FastAPI api_route auth leak, empty spec paths |
| v0.6.0 | `--diff` mode (local cache, new/resolved findings), Django class-based views (ModelViewSet, APIView, DRF generics) |
| v0.6.1 | Bug fixes: --diff without --spec exit code, Django FBV auth false positive with CBVs in same file |
| v0.7.0 | NestJS scanner (5th framework), `--watch` mode (debounced re-scan), parallel file scanning (`--concurrency`), NestJS sibling-route auth leak fix |
| v0.7.1 | Adversarial QA bug fixes: NestJS sibling-route auth leak, `'Public'` pattern false positive, --watch+--generate-spec ordering, --watch process persistence |
| v0.8.0 | **Rails scanner (6th framework)** — block-aware `config/routes.rb` parser: namespace, scope, resources/resource macros, member/collection blocks, devise_for, draw(:subfile), cross-file auth via before_action. Validated on Mastodon (743 routes, 198 auth). |
| v0.8.1 | **Rails auth detection overhaul** — controller inheritance chain walking (Api::BaseController → ApplicationController), broader auth patterns (doorkeeper_authorize!, require_authentication, require_authenticated_user), controllerAction inference for member/collection blocks, singular resource pluralization. Mastodon false positives cut 48% (505→264). |
| v0.8.2 | **Rails routing precision fixes** — `with_options to:` mapping support, `controller:` modifier (symbol + string form), improved pluralization (history→histories, policy→policies, church→churches). Mastodon false positives cut to 216 (57% total reduction from v0.8.0). |
| v0.9.0 | **Grape API scanner (7th framework) + Rails concern expansion** — Grape: `lib/api/*.rb` parser (resource, namespace, route_param, before auth, mount cross-file resolution, prefix/version). GitLab: 1,017 `/api/v4/` routes detected. Concerns: `concern :approvable do ... end` + `concerns: :name` expansion (symbol, array, percent-i). Mastodon: 0 `unknown#unknown` remaining. |
| v1.0.0 | **GA release** — `--reverse` (dead spec entries), `--coverage` (spec completeness scoring 0-100), `--format markdown` (PR-ready CI output), `--ignore-paths` (suppress known-good routes), NestJS `@Version()` support, Express 3-level router chain (graph-based DFS), exit code 2 for tool errors, spec validation before comparison. |
| v1.0.1 | **Hardening patch** — Exit code 2 for all tool errors, spec validation (missing/invalid/no-paths), `--coverage` NaN guard, `--ignore-paths` flag (exact, prefix wildcard, universal), NestJS `@Version()` decorator, Express graph-based mount prefix resolution (3-level deep chains). |
| v1.0.3 | **Flask Blueprint + Grape-only + Express array** — Flask `Blueprint(url_prefix=...)` support, Grape scanner runs without `config/routes.rb`, Express `app.get(['/path1', '/path2'], handler)` array paths, `--reverse --format json` stdout fix. |
| v1.0.4 | **97.4% false-positive reduction** — Module-nested parent class resolution (`module Admin; class X < BaseController`), `resources :name do` regex fix (no comma form), `module:` modifier on individual resources, `--allowlist` flag (configurable public route patterns), expanded test/mock file exclusion. Mastodon: 505 → 13 CRITICAL. |
| v1.0.5 | **98.2% false-positive reduction** — 9 new auth patterns (`require_moderator_or_admin_permissions`, `requires_login`, `after_action :verify_authorized`, `AdminConstraint`, `authenticate`), scope bare path form (`scope '/tag' do`), redirect detection in `with_options`, framework detection priority (Gemfile before package.json), `--format json` without `--spec` (scan-only mode), `--allowlist` without `--spec`. Mastodon: 505 → 9 CRITICAL (with allowlist). Auth detection: 96 → 736 routes (7.7× improvement). |
| v1.1.0 | **Spring Boot scanner (8th framework)** — Java parser for `@RestController`/`@Controller`: all 5 shortcut method annotations (`@GetMapping`/`@PostMapping`/`@PutMapping`/`@DeleteMapping`/`@PatchMapping`), generic `@RequestMapping` with `method=` parameter, class-level `@RequestMapping` base path prefix, bare `@RequestMapping` → `ANY` method, Spring Security auth (`@PreAuthorize`/`@PostAuthorize`/`@Secured`/`@RolesAllowed`), class-level auth inheritance, auth annotations above OR below route, `value={...}` array path syntax, auto-detection via `pom.xml`/`build.gradle`, skips `target/`/`build/`/`src/test/java/`, non-public methods skipped, `//` and `/* */` comments stripped. Brutal adversarial QA: 27 tests targeting 13 weaknesses (5 fixed, 4 documented as limitations). Real-world validated on Spring PetClinic: 17/17 routes detected, 0% false-positive rate. 415 total tests (was 388). |
| v1.2.0 | **ABOM (API Bill of Materials) + Risk Scoring** — API Bill of Materials (abom-1.0 schema): cryptographically signed, versioned, diffable route manifest. Composite Risk Score (0-100 per route): undocumented (+30), no-auth (+25), dynamic-param/BOLA (+10), sensitive-path (+15), destructive-method (+10), undocumented-and-unauthenticated (+10). New flags: --abom, --abom-sign, --abom-output. ABOM diff engine (added/removed/auth-changed/risk-changed). ed25519 signing. 20 new tests. |
| v1.3.0 | **Framework validation & precision fixes** — `--framework spring` alias for springboot, invalid framework names exit with code 2, `auth.optional`/`authOptional`/`optionalAuth` no longer treated as auth (Express), Spring Boot `@ResponseBody` method name extraction fix, 11 new regression tests (426 total). |

### All issues closed
- ✅ #1 — Mount prefix reconciliation (Express, FastAPI, Django all working)
- ✅ #2 — FastAPI framework support
- ✅ #3 — Django framework support
- ✅ #4 — False positive rate on auth detection
- ✅ #5 — Configuration documentation
- ✅ #6 — Spring Boot framework support (v1.1.0)
- ✅ #7 — ABOM (API Bill of Materials)
- ✅ #8 — Framework validation & precision fixes

---

## What's new in v1.3.0

### Framework validation & precision fixes

**Framework validation:**
- `--framework spring` now works as an alias for `springboot`
- Invalid framework names exit with code 2 (instead of silently falling back)

**Express auth false-positive fix:**
- `auth.optional`, `authOptional`, and `optionalAuth` no longer falsely flagged as auth middleware

**Spring Boot method name extraction fix:**
- `@ResponseBody` between `public` and return type no longer causes method name to show as `unknown()`

**Test coverage:**
- 11 new regression tests
- 426 total tests (was 435)

---

## What's new in v1.2.0

### API Bill of Materials (ABOM) + Composite Risk Scoring

The API equivalent of an SBOM. shadowaudit now emits a cryptographically signed, versioned, diffable manifest of every route it discovers — the **ABOM** (`abom-1.0` schema). Each route is scored on a 0-100 composite risk scale so teams can triage by impact instead of by raw route count.

**ABOM (`abom-1.0` schema):**
- Versioned manifest — every ABOM carries a `version` field and a generated timestamp
- Cryptographically signed with **ed25519** (`--abom-sign`, `ABOM_SIGNING_KEY` env var)
- Diffable — `--abom-diff <a> <b>` reports added/removed/auth-changed/risk-changed routes between two ABOM files
- Output to stdout or file (`--abom-output <path>`)
- Designed for CI artifacts: sign once, attach to release, verify downstream

**Composite Risk Score (0-100 per route):**

| Factor | Weight |
|--------|--------|
| Undocumented route (not in spec) | +30 |
| No auth middleware detected | +25 |
| Sensitive path (admin/user/auth/payment) | +15 |
| Dynamic parameter / BOLA candidate (`{id}`, `:id`) | +10 |
| Destructive method (DELETE, PUT on collection) | +10 |
| Undocumented AND unauthenticated (combined) | +10 |

Severity bands: 0-29 INFO · 30-59 MEDIUM · 60-79 HIGH · 80-100 CRITICAL.

**New CLI flags:**
- `--abom` — Generate an ABOM alongside the normal scan output
- `--abom-sign` — Sign the ABOM with the ed25519 key in `ABOM_SIGNING_KEY`
- `--abom-output <path>` — Write the ABOM to a file (defaults to stdout)
- `--abom-diff <a> <b>` — Diff two ABOM files (added/removed/auth-changed/risk-changed)

**Test coverage:**
- 20 new tests covering ABOM generation, schema validation, ed25519 signing/verification, risk-score computation, and the diff engine
- 426 total tests (was 415)

### Spring Boot scanner (`src/scanners/springboot.ts`) _(originally shipped in v1.1.0)_

The #1 user-requested framework. Spring Boot is the most popular enterprise Java web framework — used by banks, healthcare, and government. This release opens up the entire enterprise Java market.

**Detected patterns:**
- `@RestController` and `@Controller` classes
- `@GetMapping`, `@PostMapping`, `@PutMapping`, `@DeleteMapping`, `@PatchMapping` (shortcut annotations)
- `@RequestMapping` with `method=` parameter
- Class-level `@RequestMapping` (base path prefix)
- Bare `@RequestMapping` (no method) → emits `ANY` method
- `@RequestMapping(value = {"/path"})` array syntax

**Auth detection:**
- `@PreAuthorize` (Spring Security — SpEL-based)
- `@PostAuthorize` (Spring Security — post-check SpEL)
- `@Secured` (Spring Security — role-based)
- `@RolesAllowed` (JSR-250 — equivalent to `@Secured`)
- Class-level auth inheritance (if `@PreAuthorize` is on the class, ALL methods inherit)
- Auth annotations detected above OR below the route annotation
- User-configured custom auth patterns via `.shadowaudit.yml`

**Auto-detection:**
- `pom.xml` containing `spring-boot-starter-web` or `spring-boot-starter-webflux`
- `build.gradle` or `build.gradle.kts` containing `spring-boot-starter-web` or `org.springframework.boot`

**Hardening (from brutal adversarial QA):**
- 20-line forward scan window for `class` keyword (handles 6+ stacked annotations)
- Auth detection checks the route line itself (same-line `@PreAuthorize`)
- Auth detection skips blank lines (handles separated annotation groups)
- Class-stop regex handles `final`/`abstract`/`static` modifiers
- Brace-stop allows trailing comments (`} // end of class`)
- `//` comments stripped before route detection
- `/* */` and `*` Javadoc lines skipped
- Non-public methods skipped (Spring doesn't register them)
- `src/test/java/` ignored (test-only controllers excluded)
- `target/`, `build/`, `.gradle/` ignored (compiled output)

**Real-world validation:**
- Spring PetClinic (official Spring sample): 17/17 routes detected, **0% false-positive rate, 0% false-negative rate**
- Correctly resolved class-level `@RequestMapping("/owners/{ownerId}")` base path
- Correctly handled `@GetMapping({ "/vets" })` array form
- Correctly skipped `@RequestMapping` mention in Javadoc comment

**Test coverage:**
- 22 functional tests (`tests/scanners/springboot.test.ts`)
- 27 brutal adversarial tests (`tests/scanners/springboot-brutal.test.ts`) targeting 13 weaknesses
- 415 total tests at v1.1.0 (was 388); 435 total tests at v1.2.0

### Known limitations (documented for future versions)

| Limitation | Description | Workaround |
|------------|-------------|------------|
| Multi-line annotations | `@GetMapping(\n  "/path"\n)` not supported | Keep annotations on one line |
| Multi-path arrays | `@RequestMapping({"/a", "/b"})` only extracts first path | Use separate annotations |
| Multi-method arrays | `method = {GET, POST}` only extracts first method | Use separate annotations |
| Controller inheritance | Routes inherited from parent controllers not resolved | None yet |
| Fully-qualified annotations | `@org.springframework...GetMapping` not matched | Use short form with imports |
| `SecurityFilterChain` | URL-pattern-based auth in `@Configuration` not parsed | Use method-level `@PreAuthorize` |
| Spring Data REST | `@RepositoryRestResource` auto-exposed endpoints not detected | None yet |
| Actuator endpoints | `@Endpoint` + `@ReadOperation` not detected | None yet |
| `@ResponseBody` in signature | Method name shows as `unknown()` when `@ResponseBody` is between `public` and return type | Cosmetic — route still detected |
| ABOM key management | User must generate and manage ed25519 keys out-of-band; shadowaudit does not provision a keychain | Set `ABOM_SIGNING_KEY` env var in CI; rotate via standard key-management practices |
| ABOM schema portability | `abom-1.0` is a shadowaudit-specific schema, not a recognized industry standard | Convert to OpenAPI/SBOM downstream if interop is required |
| Risk score weights are fixed | The 0-100 composite weights (30/25/15/10/10/10) are not per-org configurable | Tune CI `--fail-on` thresholds against the score bands instead |
| ABOM diff scope | `--abom-diff` reports route-level changes only (added/removed/auth-changed/risk-changed); no response-schema diff | Use `--diff` for finding-level deltas between scans |
| ABOM excludes response schemas | The manifest captures routes, methods, auth, and risk — not request/response bodies | Pair with `--generate-spec` for a richer OpenAPI artifact |

---

## Future roadmap (no paid tiers — MIT forever)

The previous roadmap mentioned paid Pro/Team/Enterprise tiers starting at v1.0.0. **That plan has been shelved.** shadowaudit will remain 100% MIT-licensed, free, and community-driven for the foreseeable future. If monetization happens later, it will be a separate hosted service (SaaS dashboard), NOT a paid CLI tier.

### v1.3.0 — More frameworks + scanner improvements

**Priority: Expand language coverage**

- **Laravel (PHP)** — route extraction from `routes/web.php` and `routes/api.php`, controller method detection, middleware auth
- **ASP.NET Core (C#)** — `[ApiController]` + `[HttpGet]`/`[HttpPost]` attribute detection, `[Authorize]` auth
- **Go (net/http, Gin, Echo)** — `http.HandleFunc`, `router.GET`, `e.GET` route extraction, middleware auth
- **Spring Boot improvements:**
  - Multi-line annotation support
  - Multi-path/multi-method array expansion
  - Controller inheritance resolution
  - `SecurityFilterChain` URL-pattern auth detection
  - Spring Data REST (`@RepositoryRestResource`) support
  - Actuator `@Endpoint` support

**Tests target: 500+**

### v1.4.0 — Deeper analysis

**Priority: Go beyond route detection**

- **Zombie API detection** via git blame — flag routes whose definition line hasn't been modified in X months, routes with "test"/"debug"/"temp"/"todo" in the path, routes not called by any test
- **Parameter inference** — infer path parameters from `req.params.*`, query parameters from `req.query.*` (NOT full response schema inference)
- **Confidence scoring** for auth detection (high/medium/low) based on pattern specificity
- **Cross-file auth resolution** for Spring Boot (SecurityFilterChain beans in `@Configuration` classes)

**Tests target: 600+**

### v1.5.0 — CI/CD integrations

**Priority: Make it drop-in for every major CI**

- **GitLab CI Component** — publish to GitLab CI/CD Catalog for one-line `include:` usage
- **GitHub Actions** — already supported, improve PR comment bot with diff mode
- **CircleCI orb** — `circleci/shadowaudit@1.5.0`
- **Jenkins plugin** — pipeline step for Jenkins
- **Azure DevOps extension** — pipeline task

**Tests target: 650+**

### v1.6.0+ — Community-driven

**Priority: Listen to users**

- Framework requests prioritized by community demand (GitHub/GitLab issues)
- Plugin architecture for community scanners
- Performance optimizations for very large codebases (100k+ files)
- Internationalization (i18n) for error messages

---

## What was deliberately cut

- **Paid CLI tiers (Pro/Team/Enterprise)** — shelved. The CLI stays MIT-licensed forever. If we monetize, it'll be a hosted SaaS dashboard, not a paid CLI.
- **Auto-spec v2 (response schema inference)** — requires type inference engine, terrible ROI. Replaced with parameter inference (v1.3.0) instead.
- **Web dashboard at v1.0.0** — CLI is the product. A dashboard would be a separate SaaS layer, not part of the open-source tool.
- **Full Java AST parsing** — the Spring Boot scanner uses line-based regex matching, not a full Java parser. This is a deliberate tradeoff: faster, no Java toolchain dependency, but can't handle every edge case (multi-line annotations, etc.). Will be revisited if false-positive rates increase on real codebases.
