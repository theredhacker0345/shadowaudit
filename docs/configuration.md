# Configuration

`shadowaudit` can be configured via CLI flags, a config file, or both. CLI flags always take precedence over config file values, which take precedence over built-in defaults.

## Quick Start

Create a `.shadowaudit.yml` in your project root:

```yaml
# .shadowaudit.yml
spec: ./openapi.json
dir: ./src
failOn: critical
```

Then run:

```bash
shadowaudit
```

shadowaudit will automatically discover the config file and use those values. You can still override any field with a CLI flag:

```bash
shadowaudit --format json  # overrides format: table from the config file
```

---

## Config File Discovery

`shadowaudit` uses [cosmiconfig](https://github.com/cosmiconfig/cosmiconfig) to find your config file. It searches the current directory (and parent directories) for any of the following, in order:

1. `package.json` — under a `"shadowaudit"` key
2. `.shadowauditrc`
3. `.shadowauditrc.json`
4. `.shadowauditrc.yaml`
5. `.shadowauditrc.yml`
6. `.shadowauditrc.js`
7. `.shadowauditrc.cjs`
8. `.shadowaudit.yml`
9. `.shadowaudit.yaml`
10. `shadowaudit.config.js`
11. `shadowaudit.config.cjs`

The first file found wins. If no config file is found, `shadowaudit` uses built-in defaults and only CLI flags are honored.

### Example: `package.json` config

```json
{
  "name": "my-api",
  "shadowaudit": {
    "spec": "./openapi.json",
    "dir": "./src",
    "failOn": "high"
  }
}
```

### Example: `.shadowauditrc` (JSON, no extension)

```json
{
  "spec": "./openapi.json",
  "dir": "./src"
}
```

---

## All Config Fields

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `spec` | `string` | — | Path to OpenAPI 3.x or Swagger 2.0 spec file (`.json`, `.yaml`, or `.yml`). When omitted, the delta comparison is skipped. |
| `dir` | `string` | `process.cwd()` | Directory to recursively scan for route definitions. |
| `format` | `'table' \| 'json' \| 'sarif'` | `'table'` | Output format. `table` is human-readable; `json` and `sarif` are machine-readable (pipe to `jq` or upload to GitHub Code Scanning). |
| `failOn` | `'critical' \| 'high' \| 'info'` | `'critical'` | Exit code 1 when findings at or above this severity are present. See [Exit Codes](#exit-codes). |
| `authPatterns` | `string[]` | [10 defaults](#default-auth-patterns) | Custom auth middleware names to detect. These are checked IN ADDITION to the hardcoded patterns. |
| `ignore` | `string[]` | `['node_modules', 'dist', '.git', 'coverage']` | Path segments to exclude from scanning. Matches against path segments, not globs. |

---

## `authPatterns` Deep Dive

`shadowaudit` detects auth middleware by scanning the source code around each route definition for known auth patterns. Patterns are checked in two layers:

1. **User-configured patterns** (from `authPatterns` in your config) — checked first.
2. **Hardcoded patterns** — always checked, regardless of config.

### Default Auth Patterns

These 10 patterns are built into `shadowaudit` and always detected (you don't need to configure them):

```
authenticate         authMiddleware      requireAuth          isAuthenticated
verifyToken           jwt.verify          passport.authenticate checkAuth
ensureAuth            protect
```

### Hardcoded Patterns (Express/Node)

In addition to the configurable patterns, `shadowaudit` always checks for these framework-specific auth idioms:

```
.authenticate(       .authorize(          requireAuth          isAuthenticated
verifyToken           checkAuth            ensureLoggedIn       passport.authenticate
jwt.verify            bearerAuth           apiKeyAuth            basicAuth
```

### Hardcoded Patterns (FastAPI/Python)

When scanning FastAPI projects, these Python-specific patterns are always checked:

```
Depends(              Security(            oauth2_scheme         get_current_user
verify_token          HTTPBearer           HTTPBasic             APIKeyHeader
APIKeyQuery           require_auth         login_required        jwt_required
current_user
```

### Hardcoded Patterns (Django/Python)

When scanning Django projects, these patterns are always checked:

```
@login_required       @permission_required  IsAuthenticated       IsAdminUser
TokenAuthentication   SessionAuthentication  permission_classes   authentication_classes
LoginRequiredMixin    PermissionRequiredMixin jwt_required        requires_auth
```

### Adding Custom Patterns

If your project uses a custom auth middleware with a non-standard name, add it to `authPatterns`:

```yaml
# .shadowaudit.yml
authPatterns:
  - myCustomAuth          # matches `myCustomAuth` anywhere in the route's window
  - requireRole           # matches `requireRole`
  - checkPermissions      # matches `checkPermissions`
  - auth()                # matches `auth()` (called as a function)
```

### How Auth Detection Works

For each route, `shadowaudit` scans:

- **The route line itself** + up to 5 continuation lines below (catches inline middleware like `router.get('/admin', authMiddleware, handler)`)
- **A ±15-line window** above and below the route (catches auth declared in surrounding scope — imports, helper functions, top-level middleware mounts)

**Sibling route declaration lines are stripped** from the window scan to prevent auth middleware from a neighboring route (e.g. `authenticate` on `router.get('/users', authenticate, ...)`) from leaking into a nearby public route's auth check.

### Known Limitations

- **Auth in comments** is still detected (static analysis can't distinguish code from comments without a full AST walk). False positives are intentionally preferred over false negatives for security scanning.
- **Cross-file auth detection** (Django): auth declared in `views.py` is not detected when scanning `urls.py`. This is a known limitation — see [issue #4](https://gitlab.com/theredhacker0345/shadowaudit/issues/4).

---

## `ignore` Deep Dive

The `ignore` field excludes files from scanning based on **path segments**, not globs. Any file whose path contains a segment from the `ignore` array is skipped.

```yaml
ignore:
  - node_modules    # excludes any file under a node_modules/ directory
  - dist            # excludes any file under a dist/ directory
  - .git            # excludes any file under a .git/ directory
  - coverage        # excludes any file under a coverage/ directory
  - tests           # excludes any file under a tests/ directory
  - __tests__       # excludes any file under a __tests__/ directory
```

### How Segment Matching Works

| Path | `ignore: ['test']` | Result |
|------|---------------------|--------|
| `/api/test/users.js` | `test` is a segment | **Excluded** |
| `/api/contest/handlers.js` | `contest` ≠ `test` | **Included** |
| `/api/testimonials.js` | `testimonials` ≠ `test` (it's one segment) | **Included** |

### Test File Exclusion

`shadowaudit` automatically excludes test files regardless of the `ignore` config:

- **JavaScript/TypeScript**: `*.test.ts`, `*.spec.ts`, `*.test.js`, `*.spec.js`
- **Python**: `test_*.py`, `*_test.py`
- **Any language**: files inside `test/`, `tests/`, or `__tests__/` directories

---

## Exit Codes

`shadowaudit` exits with code `0` (success) or `1` (failure) based on the `failOn` threshold:

| `failOn` value | Exits 1 when... |
|----------------|-----------------|
| `critical` (default) | Any CRITICAL finding (undocumented route + no auth) |
| `high` | Any CRITICAL or HIGH finding |
| `info` | Any finding at all |

### Severity Levels

| Severity | Condition |
|----------|-----------|
| **CRITICAL** | Undocumented route + no auth middleware detected |
| **HIGH** | Undocumented route + auth middleware present |
| **INFO** | Informational finding (reserved for future use) |

---

## Real-World Examples

### Monorepo with Multiple Packages

```yaml
# Root .shadowaudit.yml — scan only the API package
dir: ./packages/api/src
spec: ./packages/api/openapi.json
ignore:
  - node_modules
  - dist
  - .git
  - coverage
  - tests
  - __tests__
  - fixtures
```

### CI/CD with SARIF Output

```yaml
# Optimized for GitHub Code Scanning
format: sarif
failOn: high
spec: ./openapi.json
dir: ./src
authPatterns:
  - authenticate
  - requireRole
  - checkPermissions
```

### Strict Mode (Fail on Any Undocumented Route)

```yaml
# Fail the pipeline if ANY route is undocumented, even if it has auth
failOn: info
spec: ./openapi.json
dir: ./src
authPatterns:
  - authenticate
  - requireAuth
  - jwt.verify
```

### FastAPI Project

```yaml
# .shadowaudit.yml for a FastAPI project
spec: ./openapi.json
dir: ./app
framework: fastapi
authPatterns:
  - get_current_user
  - verify_admin
```

### Django Project

```yaml
# .shadowaudit.yml for a Django project
spec: ./openapi.json
dir: .
framework: django
authPatterns:
  - IsAuthenticated
  - IsAdminUser
ignore:
  - node_modules
  - .git
  - __pycache__
  - migrations
  - venv
```

---

## CLI Flag Override Precedence

Config values are resolved in this order (highest priority first):

1. **CLI flags** — `shadowaudit --format json` overrides everything
2. **Config file** — `.shadowaudit.yml` values
3. **Built-in defaults** — `dir: process.cwd()`, `format: table`, `failOn: critical`, etc.

### Example

```yaml
# .shadowaudit.yml
format: table
failOn: critical
```

```bash
# CLI flag overrides config file
shadowaudit --format json --fail-on high
# → format: json, failOn: high (CLI wins)
```

```bash
# No CLI flags — config file values used
shadowaudit
# → format: table, failOn: critical (from config file)
```

---

## Framework Auto-Detection

When `--framework` is not specified, `shadowaudit` auto-detects the framework by inspecting dependency manifest files:

| File | Detection |
|------|-----------|
| `package.json` exists | → `express` |
| `requirements.txt` contains `fastapi` | → `fastapi` |
| `requirements.txt` contains `django` | → `django` |
| `pyproject.toml` contains `fastapi` | → `fastapi` |
| `pyproject.toml` contains `django` | → `django` |

If auto-detection fails, `shadowaudit` exits with a warning. Override with `--framework express|fastapi|django`.

---

## Environment Variables

### GitHub Action

When running as a GitHub Action, `shadowaudit` reads config from `INPUT_*` environment variables (set automatically by GitHub Actions from the `action.yml` inputs):

| Env var | Corresponds to |
|---------|----------------|
| `INPUT_DIR` | `dir` |
| `INPUT_SPEC` | `spec` |
| `INPUT_FORMAT` | `format` |
| `INPUT_FAIL-ON` | `failOn` |
| `INPUT_FRAMEWORK` | `framework` |
| `INPUT_POST_COMMENT` | Post PR comment? (`true`/`false`) |
| `INPUT_GITHUB-TOKEN` | GitHub token for PR comments |

### GitLab CI

For GitLab CI, pass the same `INPUT_*` variables via the `variables:` key:

```yaml
# .gitlab-ci.yml
shadowaudit:
  image: node:20
  variables:
    INPUT_DIR: "./src"
    INPUT_SPEC: "./openapi.json"
    INPUT_FAIL-ON: "critical"
  script:
    - npm ci
    - npx shadowaudit
```

---

## Troubleshooting

### "Could not auto-detect framework"

Add a `package.json` (Express), `requirements.txt` with `fastapi` or `django`, or `pyproject.toml` to your project. Alternatively, specify `--framework` explicitly.

### "No spec file provided — skipping delta comparison"

Without a spec file, `shadowaudit` scans routes but doesn't compare them against documentation. Add `spec: ./openapi.json` to your config or use `--spec`.

### All routes appear as undocumented

This usually means the spec paths don't match the scanned paths. Common causes:

1. **Mount prefix mismatch** — `app.use('/api/v1', router)` mounts routes under `/api/v1`, but the spec might document them as `/users` instead of `/api/v1/users`. In v0.2.0+, Express mount prefixes are automatically reconciled. For FastAPI `include_router` prefixes, this is a known limitation.

2. **Path syntax mismatch** — Express uses `:param` (`/users/:id`), OpenAPI uses `{param}` (`/users/{id}`). `shadowaudit` normalizes both to the same form, so this should "just work".

3. **Swagger `basePath` / OpenAPI `servers` prefix** — `shadowaudit` automatically extracts and applies these prefixes. If your spec uses `basePath: /api` and documents `/users`, the comparator matches against `/api/users`.

### Auth not detected on routes that have it

If a route has auth but `shadowaudit` reports it as `hasAuth: false`:

1. **Custom middleware name** — Add the name to `authPatterns` in your config.
2. **Auth in a separate file** (Django) — Auth declared in `views.py` is not detected when scanning `urls.py`. This is a known limitation.
3. **Auth in comments** — Actually, auth in comments IS detected (false positives preferred over false negatives). If you see auth detected on a route that doesn't have it, check for auth-related words in nearby comments.

---

## See Also

- [README](../README.md) — Quick start and overview
- [GitHub Issues](https://gitlab.com/theredhacker0345/shadowaudit/issues) — Roadmap and known limitations
- [npm Package](https://www.npmjs.com/package/shadowaudit) — Published versions
