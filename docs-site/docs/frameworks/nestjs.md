---
id: nestjs
title: NestJS
sidebar_position: 5
description: shadowaudit scans NestJS routes via @Controller() and @Get()/@Post() decorator matching — detects path prefixes, parameters, @UseGuards auth, and @Public() overrides.
---

# NestJS scanner

shadowaudit's NestJS scanner uses **regex-based decorator pattern matching** to extract route definitions from `.ts` and `.js` files. It parses both the controller-level prefix (`@Controller('api/users')`) and the method-level route decorator (`@Get(':id')`), combining them into the full route path.

## How it works

The scanner makes two passes over each file:

1. **First pass** — finds every `@Controller(...)` decorator, captures its prefix, and tracks whether the controller class has `@UseGuards(...)` (which applies auth to all methods).
2. **Second pass** — finds every `@Get/@Post/@Put/@Delete/@Patch/@All/@Head/@Options` decorator inside each controller's body, combines the prefix with the method path, and detects auth.

No TypeScript compiler is invoked — the scanner works on raw source text, so it works on code that doesn't yet type-check.

## Detected patterns

### Pattern 1 — Basic controller with multiple methods

```typescript
import { Controller, Get, Post } from '@nestjs/common';

@Controller('users')
export class UsersController {
  @Get()
  findAll() { return []; }

  @Post()
  create() { return {}; }
}
```

Detected routes:
- `GET /users`
- `POST /users`

### Pattern 2 — Path parameters

NestJS uses Express-style `:param` syntax. shadowaudit converts these to OpenAPI `{param}` syntax for spec comparison:

```typescript
@Controller('items')
export class ItemsController {
  @Get(':id')
  findOne(@Param('id') id: string) {}

  @Get(':id/subitems/:subId')
  findSub(@Param('id') id: string, @Param('subId') subId: string) {}
}
```

Detected routes:
- `GET /items/{id}`
- `GET /items/{id}/subitems/{subId}`

### Pattern 3 — Controller-level `@UseGuards` (auth on all methods)

```typescript
import { Controller, Get, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from './jwt-auth.guard';

@Controller('admin')
@UseGuards(JwtAuthGuard)
export class AdminController {
  @Get('users')
  listUsers() {}

  @Post('reset')
  reset() {}
}
```

Both routes are marked `[auth]` — they inherit the controller-level guard.

### Pattern 4 — Method-level `@UseGuards`

```typescript
@Controller('mixed')
export class MixedController {
  @Get('public')
  publicRoute() {}

  @Post('secure')
  @UseGuards(JwtAuthGuard)
  secureRoute() {}
}
```

- `GET /mixed/public` → `[no auth]` (CRITICAL if undocumented)
- `POST /mixed/secure` → `[auth]` (HIGH if undocumented)

### Pattern 5 — `@Public()` overrides controller-level guards

```typescript
@Controller('api')
@UseGuards(JwtAuthGuard)
export class ApiController {
  @Get('secure')
  secure() {}

  @Get('public')
  @Public()
  publicEndpoint() {}
}
```

- `GET /api/secure` → `[auth]` (inherits controller guard)
- `GET /api/public` → `[no auth]` (`@Public()` overrides)

### Pattern 6 — Multi-controller files

```typescript
@Controller('users')
export class UsersController {
  @Get() list() {}
}

@Controller('products')
export class ProductsController {
  @Get() list() {}
}
```

Both controllers are detected — multiple `@Controller` classes per file are supported.

### Pattern 7 — `@All()` catch-all

```typescript
@Controller('webhook')
export class WebhookController {
  @All()
  handle() {}
}
```

Detected as `ALL /webhook` (matches every HTTP method).

### Pattern 8 — All HTTP method decorators

```typescript
@Controller('meta')
export class MetaController {
  @Head('stats') stats() {}
  @Options('cors') cors() {}
  @Patch('update') update() {}
}
```

Detected as `HEAD /meta/stats`, `OPTIONS /meta/cors`, `PATCH /meta/update`.

## Path normalization

shadowaudit normalizes combined paths:

| Controller prefix | Method path | Combined |
|---|---|---|
| `'users'` | `':id'` | `/users/{id}` |
| `'/api/v1/users'` | `'/list'` | `/api/v1/users/list` (no double slash) |
| `()` (empty) | `'health'` | `/health` |
| `'api'` | `()` (empty) | `/api` |

## Auth detection details

The auth window scans 5 lines above + 3 lines below the route decorator, with the following safeguards (added in v0.7.0):

- **Import lines are stripped** — `import { JwtAuthGuard } from './jwt-auth.guard'` does NOT trigger auth detection
- **Sibling route decorators are stripped** — the `@UseGuards` from `@Post() @UseGuards(JwtAuthGuard) create()` does NOT leak into the window of a sibling `@Delete(':id') remove()` below it
- **Stacked decorators below the route decorator are detected** — `@Get() \n @UseGuards(...)` works the same as `@Get() @UseGuards(...)`

## What's NOT supported (known limitations)

- **Dynamic controller prefixes**: `@Controller(process.env.PREFIX)` — the prefix is a variable, not a string literal. shadowaudit will not detect a prefix.
- **Custom route decorators**: `@MyRoute('/path')` — only the standard NestJS method decorators are recognized. Use `--framework express` if your custom decorator expands to `app.get()`.
- **Controller inheritance**: routes inherited from a base controller class are not detected — only routes declared directly on the class with `@Controller()` are scanned.

## Auto-detection

shadowaudit auto-detects NestJS projects by checking `package.json` for `@nestjs/core` in dependencies. You can override with `--framework nestjs`:

```bash
shadowaudit --dir ./src --spec ./openapi.json --framework nestjs
```

## CI integration

### GitHub Actions

```yaml
- uses: darkmaster0345/shadow-Audit@v1.0.5
  with:
    dir: './src'
    spec: './openapi.json'
    framework: 'nestjs'
    fail-on: 'critical'
```

### GitLab CI

```yaml
# .gitlab-ci.yml
shadowaudit:
  image: node:20
  script:
    - npm ci
    - npx shadowaudit --dir ./src --spec ./openapi.json --framework nestjs --fail-on critical
```
