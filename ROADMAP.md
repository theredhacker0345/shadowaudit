# shadowaudit Roadmap

**Current version:** v0.7.1 (187 tests, 5 frameworks, NestJS scanner, --watch mode, parallel scanning, adversarial QA fixes)
**Next planned:** v0.8.0

## What's shipped (v0.1.0 → v0.7.1)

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
| v0.7.0 | NestJS scanner (5th framework), `--watch` mode (debounced re-scan), parallel file scanning (`--concurrency`) |
| v0.7.1 | Adversarial QA bug fixes: NestJS sibling-route auth leak, `'Public'` pattern false positive, --watch+--generate-spec ordering, --watch process persistence |

### All issues closed
- ✅ #1 — Mount prefix reconciliation (Express, FastAPI, Django all working)
- ✅ #2 — FastAPI framework support
- ✅ #3 — Django framework support
- ✅ #4 — False positive rate on auth detection
- ✅ #5 — Configuration documentation

---

## v0.7.1 — Shipped (adversarial QA bug fixes)

Four bugs caught by the v0.7.0 adversarial QA gauntlet (41 end-to-end checks) — would have shipped broken without the QA pass:

- ✅ **NestJS sibling-route auth leak** — `@UseGuards` from a sibling `@Post()` decorator leaked into the auth window of a `@Delete(':id')` route below it, causing false-positive `[auth]` tags. Fixed via sibling-route decorator stripping (same bug class as FastAPI v0.5.1 and Express v0.3.0).
- ✅ **NestJS `'Public'` pattern false positive** — the bare `'Public'` entry in `HARDCODED_PATTERNS` matched class names like `PublicController`, `PublicAPI`, `PublicRoute`, triggering false-positive auth detection. Removed the bare pattern; `@Public()` (with required parens) is still detected via `PUBLIC_REGEX`.
- ✅ **`--watch + --generate-spec` silent fallthrough** — the `--generate-spec` block exited 0 before the `--watch` rejection check ran, so the combo silently produced a spec instead of erroring out. Moved `--watch` validation BEFORE the `--generate-spec` block.
- ✅ **`--watch` process exit on startup** — `fs.watch` was called with `persistent: false` AND the keepAlive interval was `.unref()`'d, so the process exited immediately after the first scan completed. Set `persistent: true` and removed the keepAlive interval.

QA verification: 41/41 gauntlet checks pass, 187/187 unit tests pass.

---

## v0.7.0 — Shipped
**Focus: Enterprise Node.js reach (NestJS) + dev-time feedback (--watch) + performance (parallel scanning).**

- ✅ NestJS scanner (@Controller(), @Get(), @Post() decorator patterns, @UseGuards auth, @Public() override)
- ✅ `--watch` mode: re-scan on file save, debounced 300ms, Ctrl+C clean exit
- ✅ Parallel file scanning (`--concurrency`, default 8, range 1-64)
- ✅ Adversarial QA gauntlet (41 end-to-end checks)
- ✅ Test count: 187 (target was 135+)

---

## v0.8.0 — Differentiation (Zombie APIs + Koa + Auto-spec v1.5)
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
