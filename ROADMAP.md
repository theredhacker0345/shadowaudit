# shadowaudit Roadmap

**Current version:** v0.8.1 (289 tests, 6 frameworks, Rails scanner with inheritance walking, NestJS, --watch mode, parallel scanning)
**Next planned:** v0.9.0

## What's shipped (v0.1.0 → v0.8.1)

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

### All issues closed
- ✅ #1 — Mount prefix reconciliation (Express, FastAPI, Django all working)
- ✅ #2 — FastAPI framework support
- ✅ #3 — Django framework support
- ✅ #4 — False positive rate on auth detection
- ✅ #5 — Configuration documentation

---

## v0.8.1 — Shipped
**Focus: Rails auth detection accuracy — fixes found during Mastodon shadow route audit.**

After shipping v0.8.0, I ran the scanner against Mastodon's codebase vs the community OpenAPI spec. Found 505 "CRITICAL" (no auth) findings — but manual tracing showed most were false positives because the scanner didn't walk controller inheritance chains. v0.8.1 fixes this:

- ✅ **Controller inheritance chain walking** — `Api::V2::Admin::AccountsController` → `Api::V1::Admin::AccountsController` → `Api::BaseController` → `ApplicationController`. Auth declared in ANY ancestor now applies to the child.
- ✅ **Broader auth patterns** — added `doorkeeper_authorize!` (OAuth), `require_authentication` (FASP/custom), `require_authenticated_user` (Mastodon's Api::BaseController), `require_authenticated_account`, `ensure_authenticated`.
- ✅ **controllerAction inference for member/collection blocks** — `post :read` inside `resources :annual_reports do member do ... end` now correctly maps to `api/v1/annual_reports#read` (was `unknown#unknown`).
- ✅ **Singular resource pluralization** — `resource :preview` now maps to `PreviewsController` (Rails convention — singular resources use plural controllers).
- ✅ **skip_before_action respect across inheritance** — child's `skip_before_action :require_user!` cancels parent's `before_action :require_user!`.
- ✅ **Cycle detection + maxDepth limit** — prevents infinite loops on circular inheritance.
- ✅ 28 new unit tests (parseParentClassName, rubyClassNameToFilePath, detectRailsAuthWithInheritance, integration).

### Mastodon scan improvement

| Metric | v0.8.0 | v0.8.1 | Change |
|---|---|---|---|
| CRITICAL (no auth) | 505 | 264 | **↓ 48%** |
| HIGH (has auth) | 96 | 337 | **↑ 241** |

All 5 manually-traced suspects now correctly show `auth: true`.

### Test count: 289 (up from 261)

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

## v0.9.0 — Hardening Pass
**Priority: Stability before v1.0.0 — no new frameworks**

### Features
- Benchmark against 10+ real production codebases (Mastodon, GitLab, Discourse, Redmine already verified)
- Full error message audit (every failure gives actionable guidance)
- Dogfooding: run shadowaudit against shadowaudit's own codebase
- Zero known false positives target across all tested codebases
- Security policy + responsible disclosure page added to docs site
- Rails: honor per-action `skip_before_action :only/:except`
- Rails: controller inheritance chain walking (ApplicationController → BaseController)
- Rails: concern/concerns expansion

### Tests target: 400+

---

## v1.0.0 — General Availability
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
