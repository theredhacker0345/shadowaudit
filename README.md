<div align="center">

# ☾☁ shadowaudit

**Find shadow API routes before attackers do.**

Static analysis for 8 frameworks · OWASP API Top 10 mapped · 100% local

[![npm version](https://badge.fury.io/js/shadowaudit.svg)](https://www.npmjs.com/package/shadowaudit)
[![npm downloads](https://img.shields.io/npm/dt/shadowaudit.svg)](https://www.npmjs.com/package/shadowaudit)
[![pipeline status](https://gitlab.com/theredhacker0345/shadowaudit/badges/main/pipeline.svg)](https://gitlab.com/theredhacker0345/shadowaudit/-/commits/main)
[![License: shadowaudit PL 1.1](https://img.shields.io/badge/License-shadowaudit_PL_1.1-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/node-%3E%3D18-brightgreen)](https://nodejs.org/)

```bash
npm install -g shadowaudit
shadowaudit --dir ./src
```

[Why](#why-shadow-audits-matter) · [Features](#features) · [CLI reference](#cli-reference) · [CI/CD](#cicd-integration) · [Dashboard](#the-dashboard) · [Changelog](CHANGELOG.md)

<img src="docs/assets/report-dashboard.png" alt="shadowaudit 3.0 HTML report — risk dashboard, OWASP API Top 10 grid, filterable findings" width="900">

</div>

---

## 👻 Why shadow audits matter

Your API has routes that exist in code but aren't in your OpenAPI spec. No spec entry means no auth review, no inventory, no test coverage — and no attacker needs a spec to find them. OWASP calls it **API9: Improper Inventory Management**, and it's consistently one of the fastest paths from "unlisted endpoint" to "breach postmortem".

shadowaudit reads your source code statically, enumerates every HTTP route your framework actually exposes, compares it against your spec, and scores what's missing — before production.

**Proven on real codebases:**

| Codebase | Framework | Scanned | Shadow routes |
|---|---|---|---|
| Ghost CMS | Express.js | 269 | **~235 undocumented** |
| GitLab | Rails + Grape | 2,449 | **2,136 undocumented** |
| Mastodon | Rails + Grape | 766 | 601 undocumented · **98.2% FP reduction** |

Full methodology in [Real-world testing](#proven-on-real-codebases).

---

## ✨ Features

**Core scanning** (free forever, no signup):

- 🔍 **Shadow route detection** across 8 frameworks — Express, FastAPI, Django, Flask, NestJS, Rails, Grape, Spring Boot
- 🔐 **5-level auth detection** — `[auth]`, `[upstream-auth]`, `[controller-auth]`, `[env-only]`, `[no auth]` — the single biggest false-positive reducer
- 🗺️ **OWASP API Top 10 (2023) mapping** for every finding
- 📊 **Composite risk score** (0–100) with banding
- 📄 **Four output formats** — table, JSON, SARIF 2.1.0, markdown
- 🧾 **ABOM** — API Bill of Materials (`abom-1.0` schema), with ed25519 signing and file-to-file diffing
- 🔁 **`--watch`** mode, `--diff` since-last-scan, `--reverse` dead-spec detection, `--coverage` spec completeness scoring, `--generate-spec`
- ⚙️ **`.shadowaudit.yml`** project config with custom auth patterns and ignore rules

**New in 3.0:**

- 🖥️ **`--report`** — self-contained interactive HTML report: risk dashboard, OWASP grid, client-side filters, remediation hints. One file, open anywhere.
- ⛔ **`--check` + `--update-baseline`** — CI security ratchet: fail only on findings you haven't accepted.
- 📥 **Dashboard inbox** — critical-finding alerts and operator messaging, in-app. Email removed from the stack entirely.
- 📑 **Tiered ABOM PDFs** — Pro: full forensic report (risk gauge, OWASP mapping, evidence appendix). Free: watermarked preview edition.
- 🧠 **Smarter auto-detect** — a bare `package.json` no longer forces the Express scanner; Python backends can't silently report a false "LOW RISK".
- 🔑 **`SHADOWAUDIT_TOKEN`** — cloud token via environment for CI pipelines.

**Pro** (the hosted layer): cloud dashboard sync (`--cloud`), scan history + trend charts, share links (`--share`), full forensic PDF, inbox alerts.

<details>
<summary><b>All five auth statuses explained</b></summary>

| Status | Color | Meaning |
|--------|-------|---------|
| `[auth]` | 🟢 green | Route-level auth middleware detected |
| `[upstream-auth]` | 🔵 blue | Auth applied globally via `app.use(authenticate)` |
| `[controller-auth]` | 🔵 blue | Auth checked inside the handler body (`if (!req.user) return 401`) |
| `[env-only]` | 🟡 yellow | Route only mounted in dev/test environments |
| `[no auth]` | 🔴 red | No authentication detected on the path |

Only `[no auth]` routes count toward CRITICAL — the other four statuses are informational, so intentional routes don't create false alarms.

</details>

<details>
<summary><b>Ignoring intentional routes — <code>.shadowauditignore</code></b></summary>

```plaintext
# Health checks — intentionally public
/health
/healthz
/ready

# Internal metrics — exposed for monitoring
/api/internal/*

# Re-include a specific route (negation)
!/api/internal/health
```

The risk score recalculates over the remaining findings only.

</details>

---

## 🚀 Quick start

```bash
npm install -g shadowaudit

# What's undocumented in your API?
shadowaudit --dir ./src --spec ./openapi.json

# The 3.0 artifact — one interactive HTML file
shadowaudit --dir ./src --spec ./openapi.json --report

# CI ratchet: fail only on NEW findings
shadowaudit --dir ./src --spec ./openapi.json --check
```

<details>
<summary><b>More recipes</b></summary>

```bash
# SARIF for GitHub Security tab
shadowaudit --dir ./src --format sarif > shadowaudit.sarif

# Generate a starter spec from your routes
shadowaudit --dir ./src --generate-spec

# Find spec entries that no longer exist in code
shadowaudit --dir ./src --spec ./openapi.json --reverse

# Score how complete your spec documentation is
shadowaudit --dir ./src --spec ./openapi.json --coverage

# Watch mode while developing
shadowaudit --dir ./src --watch

# Cloud sync (Pro) — token from the dashboard, or via env in CI
shadowaudit --cloud-login <your-token>
SHADOWAUDIT_TOKEN=<your-token> shadowaudit --dir ./src --cloud
```

</details>

---

## 📖 CLI reference

```
Usage: shadowaudit [options]

Static API security scanner for undocumented routes
```

| Option | Description |
|---|---|
| `--dir <path>` | Directory to scan |
| `--spec <path>` | OpenAPI/Swagger spec to compare against |
| `--report [path]` | **3.0** — self-contained interactive HTML report (default: `shadowaudit-report.html`) |
| `--check` | **3.0** — CI gate: fail only on findings not present in `shadowaudit-baseline.json` |
| `--update-baseline` | **3.0** — write `shadowaudit-baseline.json` from this scan (accepts current findings) |
| `--format <type>` | `table`, `json`, `sarif`, `markdown` |
| `--fail-on <level>` | Fail CI on: `critical`, `high`, `info` |
| `--framework <name>` | Force framework: `express`, `fastapi`, `django`, `flask`, `nestjs`, `rails`, `grape`, `springboot` |
| `--generate-spec` | Generate OpenAPI spec from scanned routes |
| `--diff` | Show only new findings since last scan |
| `--reverse` | Find dead spec entries (in spec, not in code) |
| `--coverage` | Score OpenAPI spec completeness |
| `--ignore-paths <paths>` | Comma-separated ignores (exact, `/prefix/*`, `*`) |
| `--allowlist <file>` | JSON file of public route patterns (downgrades CRITICAL → INFO) |
| `--concurrency <n>` | Parallel file scan concurrency (default 8, max 64) |
| `--watch` | Re-scan on file change |
| `--abom` | Generate an API Bill of Materials (`abom-1.0`) |
| `--abom-sign <key>` | Sign the ABOM with an ed25519 private key |
| `--abom-output <path>` | ABOM JSON output path (default `./abom.json`) |
| `--abom-diff <a>,<b>` | Diff two ABOM files (added / removed / risk-changed) |
| `--cloud` | Upload scan results to the dashboard (Pro) |
| `--cloud-login [token]` | Save your dashboard API token |
| `--status` | Show cloud tier and sync status |

**Exit codes:** `0` clean · `1` findings at/above `--fail-on` · `2` tool error.

<details>
<summary><b>Configuration — <code>.shadowaudit.yml</code></b></summary>

CLI flags take priority over the config file. Full reference in [docs/configuration.md](docs/configuration.md).

```yaml
spec: ./openapi.json
dir: ./src
format: table
failOn: critical
authPatterns:
  - myCustomAuth
  - requireLogin
ignore:
  - node_modules
  - dist
```

Default auth patterns (always detected): `jwt`, `passport`, `authenticate`, `authMiddleware`, `requireAuth`, `verifyToken`, `checkAuth`, `session`, `isLoggedIn`, `ensureLoggedIn`, `isAuthenticated`, and more.

</details>

---

## 🔌 CI/CD integration

**GitHub Actions** — see [`action.yml`](action.yml). Minimal gate:

```yaml
- uses: theredhacker0345/shadowaudit@main
  with:
    dir: ./src
    spec: ./openapi.json
    fail-on: critical
    post-comment: 'true'   # findings summary as a PR comment
```

**GitLab CI:**

```yaml
shadowaudit:
  image: node:22
  script:
    - npx shadowaudit --dir ./src --spec ./openapi.json --fail-on critical
    - npx shadowaudit --dir ./src --spec ./openapi.json --format json > shadowaudit.json
  artifacts:
    paths: [shadowaudit.json]
    when: always
```

**The 3.0 ratchet pattern** — accept today's findings once, then never let the count grow:

```bash
shadowaudit --dir ./src --spec ./openapi.json --update-baseline   # once, locally
shadowaudit --dir ./src --spec ./openapi.json --check             # every CI run
```

**Pre-commit hook:**

```bash
#!/bin/bash
shadowaudit --dir ./src --spec ./openapi.json --fail-on critical
```

---

## 🧪 Proven on real codebases

| Project | Framework | Routes | Result |
|---|---|---|---|
| [TryGhost/Ghost](https://github.com/TryGhost/Ghost) | Express.js | — | **269 shadow routes** |
| [gitlabhq/gitlabhq](https://github.com/gitlabhq/gitlabhq) | Rails + Grape | 2,000+ | **2,449 shadow routes** |
| [mastodon/mastodon](https://github.com/mastodon/mastodon) | Rails + Grape | 766 | **98.2% false-positive reduction** |
| [tiangolo/fastapi](https://github.com/tiangolo/fastapi) | FastAPI | — | Verified against docs |
| [expressjs/express](https://github.com/expressjs/express) | Express.js | — | Verified against examples |
| [pallets/flask](https://github.com/pallets/flask) | Flask | — | Verified against source |
| [hagopj13/node-express-boilerplate](https://github.com/hagopj13/node-express-boilerplate) | Express.js | — | Verified |
| [spring-projects/spring-petclinic](https://github.com/spring-projects/spring-petclinic) | Spring Boot | 27 | **0 false positives** |

<img src="docs/assets/report-findings.png" alt="shadowaudit 3.0 findings table with severity, OWASP mapping, auth status, and remediation" width="900">

---

## ☁️ The dashboard

The CLI is fully local. **[Pro](https://shadowaudit-dashboard.arifubaid0345.workers.dev/pricing)** adds the hosted layer:

| | Free | Pro |
|---|---|---|
| Local scanning (all 8 frameworks) | ✓ unlimited | ✓ unlimited |
| All output formats + ABOM + CI gates | ✓ | ✓ |
| Cloud dashboard sync (`--cloud`) | — | ✓ |
| Scan history + trend charts | — | ✓ |
| Share links (`--share`) | — | ✓ |
| Inbox alerts on CRITICAL findings | — | ✓ |
| Full forensic ABOM PDF | — | ✓ |

The first 20 subscribers lock the **founding rate — $19/mo or $179/yr for life**; after that Pro is $40/mo or $384/yr. Payments are manual invoicing: request a numbered PDF from the pricing page, pay by bank transfer, Pro unlocks when it lands. **The promise:** no feature that is free today will ever move behind a paywall.

Check your tier anytime: `shadowaudit --status` · Manage billing: [pricing page](https://shadowaudit-dashboard.arifubaid0345.workers.dev/pricing)

---

## 🔒 Privacy & network access

shadowaudit runs entirely locally — it reads your source files and spec from disk. **No code is uploaded, no telemetry, no phone-home.**

The only network call is the GitHub Action's PR-comment bot (`post-comment: 'true'`), which posts the findings summary to `api.github.com` using your repo's own `github.token`.

**[Socket.dev audit](https://socket.dev/npm/package/shadowaudit):** ✅ Vulnerability 100/100 · ✅ Quality 100/100 · ✅ License 100/100

---

## 🤝 Contributing

Issues and merge requests are welcome — especially new auth-detection patterns and framework scanners. See [CONTRIBUTING.md](CONTRIBUTING.md). Run the test suite before submitting: `npm test`.

## 📄 License

**shadowaudit Public License 1.1** (based on BSL 1.1) — free for individuals (personal security research, your own codebases, paid bug bounties) and for legal entities doing internal security research. Commercial use — embedding in products, scanning-as-a-service, client engagements — requires a paid license. Every version converts to Apache 2.0 on 2030-11-28.

Full terms in [LICENSE](LICENSE) (modifications vs. canonical BSL in [COPYING.patch](COPYING.patch)) · Versions ≤ 2.0.0 remain MIT · Commercial inquiries: ubaid0345@proton.me

## 📜 Changelog

Every release, with the honest details: **[CHANGELOG.md](CHANGELOG.md)**
