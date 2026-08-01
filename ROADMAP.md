# shadowaudit Roadmap

**Current version:** v1.0.5 (366 tests, 7 frameworks [Express, FastAPI, Django, Flask, NestJS, Rails, Grape], 130 gauntlet checks, 98.2% false-positive reduction on Mastodon, --reverse, --coverage, --allowlist, --ignore-paths, --watch, parallel scanning, controller inheritance walking)
**Next planned:** v1.1.0

## What's shipped (v0.1.0 → v1.0.5)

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

### All issues closed
- ✅ #1 — Mount prefix reconciliation (Express, FastAPI, Django all working)
- ✅ #2 — FastAPI framework support
- ✅ #3 — Django framework support
- ✅ #4 — False positive rate on auth detection
- ✅ #5 — Configuration documentation

---

## v0.8.2 — Shipped
**Focus: Rails routing precision — fixes found during deep Mastodon triage.**

After v0.8.1's auth detection overhaul, I manually traced every remaining "CRITICAL" finding on Mastodon. Found 4 more scanner gaps that were causing false negatives on auth detection:

- ✅ **`with_options to: 'controller#action' do`** — Previously treated as transparent scope, ignoring the `to:` option. Now captures the mapping and applies it to inner routes. Fixes `/api/v1/streaming` (was `unknown#unknown`, now `streaming#index`).
- ✅ **`controller: :name` modifier (symbol form)** — `resources :reblogged_by, controller: :reblogged_by_accounts` now uses the explicit controller override. Fixes `/api/v1/statuses/reblogged_by` and `/favourited_by`.
- ✅ **`controller: 'name'` modifier (string form)** — `resource :action, controller: 'account_actions'` now also works with string form. Fixes `/api/v1/admin/accounts/{id}/action`.
- ✅ **Improved pluralization** — `history → histories` (was `historys`), `policy → policies` (was `policys`), `church → churches`, `box → boxes`. Fixes `/api/v1/statuses/history`, `/notifications/policy`.

### Mastodon scan improvement (cumulative)

| Metric | v0.8.0 | v0.8.1 | v0.8.2 | Total change |
|---|---|---|---|---|
| CRITICAL (no auth) | 505 | 264 | **216** | **↓ 57%** |
| HIGH (has auth) | 96 | 337 | **385** | **↑ 289** |

### Test count: 289 (unchanged from v0.8.1 — fixes were parser-level, no new test files)

---

## v0.8.0 — Shipped
**Focus: Rails support — unlocks Mastodon, GitLab, Discourse, Redmine, Spree, and thousands of Rails apps.**

- ✅ Rails route scanner (`src/scanners/rails.ts`) — block-aware parser with context stack
- ✅ Resource expansion helper (`src/scanners/rails-resource.ts`) — REST macro expansion with only:/except:/path:/param: modifiers
- ✅ Cross-file auth detection (`src/scanners/rails-auth.ts`) — before_action, skip_before_action, http_basic, protect_from_forgery
- ✅ Auto-detect via Gemfile / Gemfile.lock
- ✅ `draw(:symbol)` subfile loading (config/routes/*.rb)
- ✅ Module path resolution (namespace + scope module: → controller file lookup)
- ✅ 74 unit tests (28 resource expansion + 46 scanner + auth)
- ✅ 35-check adversarial QA gauntlet — all passing
- ✅ Real Mastodon integration test: 743 routes, 198 auth-detected
- ✅ Test count: 335 (up from 187 in v0.7.1)

---

## v0.9.0 — Shipped
**Focus: Grape API scanner (7th framework) + Rails concern expansion. Unlocks GitLab's 1,017 API routes. Eliminates last Mastodon false positives.**

### Feature 1: Grape API Scanner (`src/scanners/grape.ts`)

- ✅ Block-aware parser for `lib/api/*.rb` Grape DSL files
- ✅ `resource`, `namespace`, `segment`, `group`, `route_param` block tracking
- ✅ `get`/`post`/`put`/`patch`/`delete`/`head`/`options` route declarations
- ✅ `before do authenticate! end` + `before { authenticate! }` auth detection (multiline + inline)
- ✅ `mount ::API::Groups` cross-file resolution with cycle detection
- ✅ `prefix :api` + `version 'v4', using: :path` → `/api/v4/` base path
- ✅ Skip blocks: `helpers`, `params`, `desc`, `route_setting` with do/end balance tracking
- ✅ Auto-invoked when `lib/api/` directory exists (no new `--framework` flag)
- ✅ Route handler `do...end` blocks skipped (do/end balance tracking prevents context stack corruption)
- ✅ 37 unit tests + real GitLab integration test (1,017 `/api/v4/` routes)

### Feature 2: Rails Concern Expansion

- ✅ `concern :approvable do member do post :approve end end` → captured as template
- ✅ `resources :tags, concerns: :approvable` → expands to `POST /tags/{id}/approve`
- ✅ `with_options concerns: :approvable do resources :tags end` → also works
- ✅ Symbol (`:name`), array (`[:a, :b]`), and percent-i (`%i[a b]`) forms
- ✅ Fresh context for concern definitions (relative paths, not absolute)
- ✅ 12 unit tests including real Mastodon `:approvable` concern pattern
- ✅ **Mastodon: 0 `unknown#unknown` routes remaining** (was 5 in v0.8.2)

### Real-world validation

| Codebase | v0.8.2 routes | v0.9.0 routes | Change |
|---|---|---|---|
| Mastodon | 743 | **766** | +23 (concern expansion) |
| GitLab | 1,423 | **2,449** | +1,026 (Grape scanner) |

| Metric | v0.8.2 | v0.9.0 | Change |
|---|---|---|---|
| Mastodon `unknown#unknown` | 5 | **0** | Eliminated |
| GitLab `/api/v4/` routes | 0 | **1,017** | Unlocked |

### Test count: 338 (up from 289; +37 Grape +12 concerns)

---

## v1.0.0 — General Availability
**Priority: Production readiness + market differentiation**

### Features
- Reverse mode (`--reverse`) — find dead spec entries (paths in spec not in code)
- CI mode (`--format markdown`) — PR-ready markdown table for PR comments
- Spec coverage scoring — count description/parameters/responses in spec
- Confidence scoring for auth detection (high/medium/low)
- Pluggable scanner architecture (community scanners)
- Benchmark against 10+ real production codebases
- Full error message audit
- Dogfooding: run shadowaudit against shadowaudit's own codebase
- Security policy + responsible disclosure page

### Monetization
- **Free (MIT):** All current features, 7 frameworks, CLI + GitHub Action
- **Pro ($19/mo):** Spec coverage scoring, reverse mode, priority support
- **Team ($99/mo):** CI mode with PR comments, team dashboard, Slack integration
- **Enterprise ($299/mo):** Custom scanners, SSO, audit trail, on-premise

### Tests target: 400+
**Priority: Unique features no free tool offers**

### Features
- Zombie API detection via git blame:
  - Flag routes whose definition line hasn't been modified in X months
  - Flag routes with "test", "debug", "temp", "todo" in the path
  - Cross-reference: route not imported/called by any test = zombie candidate
- Koa.js scanner (lightweight Node framework)
- Auto-spec v1.5: infer path parameters from req.params.*, 
  query parameters from req.query.* (NOT full response schema inference)

### Tests target: 150+

---

## v0.9.0 — Hardening Pass
**Priority: Stability before v1.0.0 — no new frameworks**

### Features
- Benchmark against 10+ real production codebases
- Full error message audit (every failure gives actionable guidance)
- Dogfooding: run shadowaudit against shadowaudit's own codebase
- Zero known false positives target across all tested codebases
- Security policy + responsible disclosure page added to docs site

### Tests target: 170+

---

## v1.0.0 — API Freeze + Monetization Launch
**Priority: Stable, production-ready, monetized**

### Features
- CLI flags and JSON/SARIF output schema frozen (no breaking changes after this)
- Full docs site polish pass
- Dual licensing: free tier stays MIT, Pro/Team/Enterprise under Commercial License

### Pricing tiers (launch with v1.0.0)

#### Free (MIT, forever)
- Everything that exists today
- All frameworks, SARIF/JSON/table, GitHub Action
- 100% local, no telemetry, no network calls

#### Pro — $19/month or $180/year
- --diff mode with hosted persistent history (cross-machine, trend tracking)
- Custom rule engine (org-specific auth patterns beyond config file)
- HTML/PDF compliance reports via CLI flag
- Zombie API detection with git blame integration
- License key via Paddle → verified via Cloudflare Worker + Supabase
- 24hr local cache if verification API unreachable

#### Team — $99/month or $990/year (up to 5 seats)
- Everything in Pro
- Slack/webhook notifications on new findings
- Shared diff history across team members
- Priority GitHub issue response

#### Enterprise — $299/month or $2,999/year
- Everything in Team
- Private Docker image (no npm dependency, air-gapped environments)
- Offline signed license (JWT verified locally, no network call)
- SLA: 4hr critical response
- Dedicated email support
- Custom framework scanner on request
- Invoice billing

### License enforcement
- Free: MIT, unmodified
- Pro/Team/Enterprise: Commercial License (legally enforceable, 
  no modification/redistribution of paid features)
- Verification: Cloudflare Worker → Supabase licenses table
- Cracked Pro used commercially = breach of contract + copyright infringement

---

## v1.1.0 — Web Dashboard
**Priority: Layer on top of CLI, not a blocker for v1.0.0**

### Features
- Web dashboard: trend tracking, finding history, team management
- Compliance report viewer (HTML/PDF in browser)
- Enterprise SSO/SAML (ships WITH dashboard, not before)
- API inventory visualization

---

## Pricing philosophy
- Free tier is the growth engine — never cripple it
- Pro fills the gap for individual developers and small teams
- Team fills the gap between individual (Pro) and enterprise procurement
- Enterprise is for regulated industries, air-gapped envs, compliance teams
- Benchmark: Salt/Checkmarx/Traceable charge $50K+/year — 
  shadowaudit Enterprise at $2,999/year is the accessible entry point
  they don't serve

---

## What was deliberately cut
- Auto-spec v2 (response schema inference): requires type inference engine, 
  terrible ROI. Replaced with parameter inference (v1.5) instead.
- Web dashboard at v1.0.0: CLI is the product, dashboard is a layer.
  Deferred to v1.1.0 to not block the v1.0.0 launch.
