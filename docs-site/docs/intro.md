---
id: intro
title: What is shadowaudit?
sidebar_position: 1
description: shadowaudit is a static API security scanner that finds undocumented shadow API routes in your source code before they reach production.
---

# What is shadowaudit?

shadowaudit is a static API security scanner that detects undocumented ("shadow") API routes by statically scanning your source code and comparing it against your OpenAPI spec. It catches the routes your runtime scanners can't see — because they haven't received traffic yet.

## The problem

Developers spin up quick test endpoints and forget to remove them. These **shadow APIs** bypass documentation, skip auth middleware, and get deployed to production silently — invisible to network scanners, invisible to your security team.

## How it's different from runtime scanners

Runtime API scanners (Salt Security, Treblle, Noname Security) detect shadow APIs by observing live traffic. That means:

- **Runtime = reactive.** The endpoint must already be deployed and receiving traffic.
- **shadowaudit = preventive.** It catches the route in the source code before it ships.

shadowaudit runs in your CI pipeline, on every PR, before merge.

## How it works

```
┌──────────────┐     ┌──────────────┐     ┌──────────────┐     ┌──────────────┐
│   1. Scan    │────▶│  2. Parse    │────▶│  3. Compare  │────▶│  4. Report   │
│  Source code │     │  OpenAPI spec│     │  Route delta │     │  Findings    │
└──────────────┘     └──────────────┘     └──────────────┘     └──────────────┘
```

1. **Scan** — shadowaudit parses your source code with Babel (JavaScript/TypeScript) or regex-based AST extraction (Python). It finds every route definition: `app.get()`, `@router.post()`, `path()`, and more.

2. **Parse spec** — It reads your OpenAPI 3.x or Swagger 2.0 spec file (JSON or YAML) and extracts every documented route.

3. **Compare** — It cross-references scanned routes against documented routes. Any route in code but NOT in the spec is flagged as a shadow route.

4. **Report** — Findings are scored by severity:
   - **CRITICAL** — undocumented route with no auth middleware detected
   - **HIGH** — undocumented route with auth middleware present

   Output as a terminal table, JSON, or SARIF 2.1.0 for GitHub Code Scanning.

## Key features

- **8 frameworks** — Express.js, FastAPI, Django, Flask, NestJS, Rails, Grape, Spring Boot (with auto-detection)
- **API Bill of Materials (ABOM)** — Cryptographically signed, versioned, diffable route manifest (v1.2.0+)
- **Composite Risk Score** — 0-100 per route, prioritized findings (v1.2.0+)
- **`--diff` mode** — Show only NEW findings since last scan (perfect for PR workflows)
- **`--watch` mode** — Re-scan automatically on file save (dev-time feedback, debounced 300ms)
- **`--generate-spec`** — Don't have an OpenAPI spec? Generate one from your code
- **`--concurrency`** — Parallel file scanning (default 8, 3-5× faster on large codebases)
- **`--reverse`** — Find dead spec entries (routes in spec NOT in code) — no free tool does this
- **`--coverage`** — Score OpenAPI spec completeness (0-100): descriptions, params, responses, security
- **`--allowlist`** — Configurable public route patterns (downgrades CRITICAL → INFO)
- **`--ignore-paths`** — Suppress known-good routes (/health, /metrics, /internal/*)
- **`--format markdown`** — PR-ready GitHub-flavored markdown for PR comments
- **Auth detection** — 25+ patterns: before_action, before blocks, Devise, Pundit, CanCan, Doorkeeper, AdminConstraint, @PreAuthorize, @Secured, @RolesAllowed
- **Controller inheritance walking** — Rails: walks Admin::BaseController → ApplicationController chain (module-nested resolution)
- **Grape API scanner** — Parses `lib/api/*.rb` files (GitLab's 1,017 `/api/v4/` routes detected)
- **Concern expansion** — Rails `concern :approvable do ... end` + `concerns: :name` fully expanded
- **SARIF 2.1.0** — Native GitHub Security tab integration
- **GitHub Action** — Published to GitHub Marketplace with PR comment bot
- **Django class-based views** — ModelViewSet, APIView, DRF generics (v0.6.0+)
- **NestJS scanner** — @Controller + @Get/@Post decorators, @UseGuards, @Public() override, @Version() (v0.7.0+)
- **Rails scanner** — config/routes.rb parser: namespace, scope, resources, member/collection, devise_for (v0.8.0+)
- **Spring Boot scanner** — @RestController + @GetMapping/@PostMapping, class-level @RequestMapping, Spring Security @PreAuthorize/@Secured (v1.1.0+)
- **ABOM diff engine** — `--abom-diff <a> <b>` reports added/removed/auth-changed/risk-changed routes between two signed manifests; ed25519 signing via `--abom-sign` (v1.2.0+)

## Next steps

- [Installation →](./installation)
- [Quick Start →](./quickstart)
- [Configuration →](./configuration)
