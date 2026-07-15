import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import * as path from 'path';
import { scanNestJS, parseRoutesFromNestJS } from '../../src/scanners/nestjs';

const DEFAULT_PATTERNS: string[] = [
  'authenticate',
  'authMiddleware',
  'requireAuth',
  'isAuthenticated',
  'verifyToken',
  'jwt.verify',
  'passport.authenticate',
  'checkAuth',
  'ensureAuth',
  'protect',
];

describe('NestJS scanner', () => {
  const tmpDirs: string[] = [];

  afterEach(() => {
    while (tmpDirs.length > 0) {
      const dir = tmpDirs.pop()!;
      try { rmSync(dir, { recursive: true, force: true }); } catch {}
    }
  });

  function makeTmpDir(): string {
    const dir = mkdtempSync(path.join(tmpdir(), 'shadowaudit-nestjs-'));
    tmpDirs.push(dir);
    return dir;
  }

  it('detects basic @Get() / @Post() decorators', async () => {
    const code = `
import { Controller, Get, Post } from '@nestjs/common';

@Controller('users')
export class UsersController {
  @Get()
  findAll() { return []; }

  @Post()
  create() { return {}; }
}
`;
    const routes = await parseRoutesFromNestJS(code, 'users.controller.ts', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(2);
    expect(routes[0].method).toBe('GET');
    expect(routes[0].path).toBe('/users');
    expect(routes[1].method).toBe('POST');
    expect(routes[1].path).toBe('/users');
  });

  it('combines controller prefix with method path', async () => {
    const code = `
import { Controller, Get, Post } from '@nestjs/common';

@Controller('api/v1/users')
export class UsersController {
  @Get(':id')
  findOne() { return {}; }

  @Post('admin/create')
  adminCreate() { return {}; }
}
`;
    const routes = await parseRoutesFromNestJS(code, 'users.controller.ts', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(2);
    expect(routes[0].method).toBe('GET');
    expect(routes[0].path).toBe('/api/v1/users/{id}');
    expect(routes[1].method).toBe('POST');
    expect(routes[1].path).toBe('/api/v1/users/admin/create');
  });

  it('handles controller with no prefix', async () => {
    const code = `
import { Controller, Get } from '@nestjs/common';

@Controller()
export class HealthController {
  @Get('health')
  check() { return { status: 'ok' }; }
}
`;
    const routes = await parseRoutesFromNestJS(code, 'health.controller.ts', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(1);
    expect(routes[0].method).toBe('GET');
    expect(routes[0].path).toBe('/health');
  });

  it('detects @UseGuards on controller (all methods auth)', async () => {
    const code = `
import { Controller, Get, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from './jwt-auth.guard';

@Controller('secure')
@UseGuards(JwtAuthGuard)
export class SecureController {
  @Get()
  findAll() { return []; }

  @Post()
  create() { return {}; }
}
`;
    const routes = await parseRoutesFromNestJS(code, 'secure.controller.ts', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(2);
    expect(routes[0].hasAuth).toBe(true);
    expect(routes[1].hasAuth).toBe(true);
  });

  it('detects @UseGuards on method (per-method auth)', async () => {
    const code = `
import { Controller, Get, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from './jwt-auth.guard';

@Controller('mixed')
export class MixedController {
  @Get('public')
  publicRoute() { return []; }

  @Post('secure')
  @UseGuards(JwtAuthGuard)
  secureRoute() { return {}; }
}
`;
    const routes = await parseRoutesFromNestJS(code, 'mixed.controller.ts', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(2);
    expect(routes[0].hasAuth).toBe(false);
    expect(routes[1].hasAuth).toBe(true);
  });

  it('@Public() overrides controller-level @UseGuards', async () => {
    const code = `
import { Controller, Get, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from './jwt-auth.guard';

@Controller('api')
@UseGuards(JwtAuthGuard)
export class ApiController {
  @Get('secure')
  secure() { return {}; }

  @Get('public')
  @Public()
  publicRoute() { return {}; }
}
`;
    const routes = await parseRoutesFromNestJS(code, 'api.controller.ts', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(2);
    expect(routes[0].hasAuth).toBe(true);
    expect(routes[1].hasAuth).toBe(false);
  });

  it('detects all HTTP methods', async () => {
    const code = `
import { Controller, Get, Post, Put, Delete, Patch, Head, Options, All } from '@nestjs/common';

@Controller('items')
export class ItemsController {
  @Get()
  getItems() {}

  @Post()
  createItem() {}

  @Put(':id')
  updateItem() {}

  @Delete(':id')
  deleteItem() {}

  @Patch(':id')
  patchItem() {}

  @Head()
  headItems() {}

  @Options()
  optionsItems() {}

  @All('multi')
  multiHandler() {}
}
`;
    const routes = await parseRoutesFromNestJS(code, 'items.controller.ts', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(8);
    const methods = routes.map(r => r.method).sort();
    expect(methods).toEqual(['ALL', 'DELETE', 'GET', 'HEAD', 'OPTIONS', 'PATCH', 'POST', 'PUT']);
  });

  it('converts :param to {param}', async () => {
    const code = `
import { Controller, Get } from '@nestjs/common';

@Controller('users')
export class UsersController {
  @Get(':userId/posts/:postId')
  getUserPost() { return {}; }
}
`;
    const routes = await parseRoutesFromNestJS(code, 'users.controller.ts', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(1);
    expect(routes[0].path).toBe('/users/{userId}/posts/{postId}');
  });

  it('deduplicates identical routes', async () => {
    const tmpDir = makeTmpDir();
    writeFileSync(
      path.join(tmpDir, 'users.controller.ts'),
      `import { Controller, Get } from '@nestjs/common';
@Controller('users')
export class UsersController {
  @Get()
  findAll() {}
  @Get()
  findAll2() {}
}
`,
    );

    const routes = await scanNestJS(tmpDir, [], DEFAULT_PATTERNS);

    expect(routes).toHaveLength(1);
  });

  it('excludes spec/test files', async () => {
    const tmpDir = makeTmpDir();
    writeFileSync(
      path.join(tmpDir, 'users.controller.ts'),
      `import { Controller, Get } from '@nestjs/common';
@Controller('users')
export class UsersController {
  @Get()
  findAll() {}
}
`,
    );
    writeFileSync(
      path.join(tmpDir, 'users.controller.spec.ts'),
      `import { Controller, Get } from '@nestjs/common';
@Controller('test')
export class TestController {
  @Get()
  test() {}
}
`,
    );

    const routes = await scanNestJS(tmpDir, [], DEFAULT_PATTERNS);

    expect(routes).toHaveLength(1);
    expect(routes[0].path).toBe('/users');
  });

  it('skips files without @Controller or route decorators', async () => {
    const tmpDir = makeTmpDir();
    writeFileSync(
      path.join(tmpDir, 'utils.ts'),
      `export function formatDate(d: Date) { return d.toISOString(); }
`,
    );
    writeFileSync(
      path.join(tmpDir, 'users.controller.ts'),
      `import { Controller, Get } from '@nestjs/common';
@Controller('users')
export class UsersController {
  @Get()
  findAll() {}
}
`,
    );

    const routes = await scanNestJS(tmpDir, [], DEFAULT_PATTERNS);

    expect(routes).toHaveLength(1);
    expect(routes[0].path).toBe('/users');
  });

  // ──────────────────────────────────────────────────────────────────────
  // v0.7.0 ADVERSARIAL EDGE CASES
  // These tests cover the tricky cases that previous QA rounds taught us
  // to verify: param syntax, controller inheritance via guards, @All(),
  // stacked decorators, prefix normalization, multi-line signatures.
  // ──────────────────────────────────────────────────────────────────────

  it('combines controller prefix with method path correctly', async () => {
    const code = `
import { Controller, Get, Post, Delete } from '@nestjs/common';

@Controller('api/v1/users')
export class UsersController {
  @Get()
  list() {}

  @Get(':id')
  getById() {}

  @Post('create')
  create() {}

  @Delete(':id')
  remove() {}
}
`;
    const routes = await parseRoutesFromNestJS(code, 'users.controller.ts', DEFAULT_PATTERNS);
    expect(routes).toHaveLength(4);

    // Sort order: ASCII '{' (123) > 'c' (99), so 'create' sorts before '{id}'
    const paths = routes.map((r) => r.path).sort();
    expect(paths).toEqual([
      '/api/v1/users',
      '/api/v1/users/create',
      '/api/v1/users/{id}',
      '/api/v1/users/{id}',
    ]);

    // Verify methods
    const getById = routes.find((r) => r.path === '/api/v1/users/{id}' && r.method === 'GET');
    expect(getById).toBeDefined();
    const deleteById = routes.find((r) => r.path === '/api/v1/users/{id}' && r.method === 'DELETE');
    expect(deleteById).toBeDefined();
  });

  it('converts :param to {param} for OpenAPI compatibility', async () => {
    const code = `
import { Controller, Get } from '@nestjs/common';
@Controller('items')
export class ItemsController {
  @Get(':id/subitems/:subId')
  get() {}
}
`;
    const routes = await parseRoutesFromNestJS(code, 'items.controller.ts', DEFAULT_PATTERNS);
    expect(routes).toHaveLength(1);
    expect(routes[0].path).toBe('/items/{id}/subitems/{subId}');
  });

  it('normalizes double slashes from prefix+path join', async () => {
    // Controller prefix starts with /, method path doesn't
    const code = `
import { Controller, Get } from '@nestjs/common';
@Controller('/api/users')
export class UsersController {
  @Get('/list')
  list() {}
  @Get('/:id')
  getById() {}
}
`;
    const routes = await parseRoutesFromNestJS(code, 'users.controller.ts', DEFAULT_PATTERNS);
    expect(routes).toHaveLength(2);
    expect(routes[0].path).toBe('/api/users/list');
    expect(routes[1].path).toBe('/api/users/{id}');
  });

  it('handles @All() decorator (catch-all route)', async () => {
    const code = `
import { Controller, All } from '@nestjs/common';
@Controller('webhook')
export class WebhookController {
  @All()
  handle() {}
}
`;
    const routes = await parseRoutesFromNestJS(code, 'webhook.controller.ts', DEFAULT_PATTERNS);
    expect(routes).toHaveLength(1);
    expect(routes[0].method).toBe('ALL');
    expect(routes[0].path).toBe('/webhook');
  });

  it('handles @Head(), @Options(), @Patch() decorators', async () => {
    const code = `
import { Controller, Head, Options, Patch } from '@nestjs/common';
@Controller('meta')
export class MetaController {
  @Head('stats')
  stats() {}
  @Options('cors')
  cors() {}
  @Patch('update')
  update() {}
}
`;
    const routes = await parseRoutesFromNestJS(code, 'meta.controller.ts', DEFAULT_PATTERNS);
    expect(routes).toHaveLength(3);
    const methods = routes.map((r) => r.method).sort();
    expect(methods).toEqual(['HEAD', 'OPTIONS', 'PATCH']);
  });

  it('detects controller-level @UseGuards as auth on all methods', async () => {
    const code = `
import { Controller, Get, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from './jwt-auth.guard';

@Controller('admin')
@UseGuards(JwtAuthGuard)
export class AdminController {
  @Get('users')
  listUsers() {}

  @Post('reset')
  reset() {}
}
`;
    const routes = await parseRoutesFromNestJS(code, 'admin.controller.ts', DEFAULT_PATTERNS);
    expect(routes).toHaveLength(2);
    for (const r of routes) {
      expect(r.hasAuth).toBe(true);
    }
  });

  it('detects method-level @UseGuards', async () => {
    const code = `
import { Controller, Get, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from './jwt-auth.guard';

@Controller('mixed')
export class MixedController {
  @Get('public')
  publicRoute() {}

  @Post('secure')
  @UseGuards(JwtAuthGuard)
  secureRoute() {}
}
`;
    const routes = await parseRoutesFromNestJS(code, 'mixed.controller.ts', DEFAULT_PATTERNS);
    expect(routes).toHaveLength(2);

    const publicRoute = routes.find((r) => r.path === '/mixed/public');
    expect(publicRoute).toBeDefined();
    expect(publicRoute!.hasAuth).toBe(false);

    const secureRoute = routes.find((r) => r.path === '/mixed/secure');
    expect(secureRoute).toBeDefined();
    expect(secureRoute!.hasAuth).toBe(true);
  });

  it('@Public() overrides controller-level @UseGuards', async () => {
    const code = `
import { Controller, Get, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from './jwt-auth.guard';

@Controller('api')
@UseGuards(JwtAuthGuard)
export class ApiController {
  @Get('secure')
  secure() {}

  @Get('public')
  @Public()
  publicEndpoint() {}
}
`;
    const routes = await parseRoutesFromNestJS(code, 'api.controller.ts', DEFAULT_PATTERNS);
    expect(routes).toHaveLength(2);

    const secure = routes.find((r) => r.path === '/api/secure');
    expect(secure).toBeDefined();
    expect(secure!.hasAuth).toBe(true);

    const pub = routes.find((r) => r.path === '/api/public');
    expect(pub).toBeDefined();
    expect(pub!.hasAuth).toBe(false);
  });

  it('strips import lines from auth window (no false positives)', async () => {
    // This is the v0.7.0 BUG fix — `import { JwtAuthGuard } from ...` should
    // NOT trigger auth detection on a route that has no actual @UseGuards.
    const code = `
import { Controller, Get } from '@nestjs/common';
import { JwtAuthGuard } from './jwt-auth.guard';
import { AuthService } from './auth.service';

@Controller('public')
export class PublicController {
  @Get('hello')
  hello() {}
}
`;
    const routes = await parseRoutesFromNestJS(code, 'public.controller.ts', DEFAULT_PATTERNS);
    expect(routes).toHaveLength(1);
    expect(routes[0].hasAuth).toBe(false);
  });

  it('handles stacked decorators below the route decorator', async () => {
    // NestJS allows @UseGuards to be placed ABOVE OR BELOW the route decorator
    const code = `
import { Controller, Get, UseGuards } from '@nestjs/common';

@Controller('items')
export class ItemsController {
  @Get('list')
  @UseGuards(() => true)
  list() {}
}
`;
    const routes = await parseRoutesFromNestJS(code, 'items.controller.ts', DEFAULT_PATTERNS);
    expect(routes).toHaveLength(1);
    expect(routes[0].hasAuth).toBe(true);
  });

  it('handles @Controller() with no prefix (root-level routes)', async () => {
    const code = `
import { Controller, Get } from '@nestjs/common';

@Controller()
export class RootController {
  @Get('health')
  health() {}
}
`;
    const routes = await parseRoutesFromNestJS(code, 'root.controller.ts', DEFAULT_PATTERNS);
    expect(routes).toHaveLength(1);
    expect(routes[0].path).toBe('/health');
  });

  it('handles multiple controllers in one file', async () => {
    const code = `
import { Controller, Get } from '@nestjs/common';

@Controller('users')
export class UsersController {
  @Get()
  list() {}
}

@Controller('products')
export class ProductsController {
  @Get()
  list() {}
}
`;
    const routes = await parseRoutesFromNestJS(code, 'multi.controller.ts', DEFAULT_PATTERNS);
    expect(routes).toHaveLength(2);
    expect(routes.some((r) => r.path === '/users')).toBe(true);
    expect(routes.some((r) => r.path === '/products')).toBe(true);
  });

  it('returns empty array for file with no controllers', async () => {
    const code = `
import { Injectable } from '@nestjs/common';

@Injectable()
export class UsersService {
  findAll() { return []; }
}
`;
    const routes = await parseRoutesFromNestJS(code, 'users.service.ts', DEFAULT_PATTERNS);
    expect(routes).toEqual([]);
  });

  it('handles double-quoted decorator arguments', async () => {
    const code = `
import { Controller, Get } from '@nestjs/common';

@Controller("api/v1/items")
export class ItemsController {
  @Get("list")
  list() {}
}
`;
    const routes = await parseRoutesFromNestJS(code, 'items.controller.ts', DEFAULT_PATTERNS);
    expect(routes).toHaveLength(1);
    expect(routes[0].path).toBe('/api/v1/items/list');
  });

  it('supports --concurrency parameter (parallel scan)', async () => {
    // Verify the scanner signature accepts the new concurrency parameter
    // without breaking existing callers (backward compat)
    const tmpDir = makeTmpDir();
    for (let i = 0; i < 10; i++) {
      writeFileSync(
        path.join(tmpDir, `controller-${i}.ts`),
        `import { Controller, Get } from '@nestjs/common';
@Controller('api-${i}')
export class Api${i}Controller {
  @Get()
  list() {}
}
`,
      );
    }

    const routesSequential = await scanNestJS(tmpDir, [], DEFAULT_PATTERNS, 1);
    const routesParallel = await scanNestJS(tmpDir, [], DEFAULT_PATTERNS, 8);

    // Determinism: parallel must produce the same output as sequential
    expect(routesParallel.length).toBe(routesSequential.length);
    for (let i = 0; i < routesParallel.length; i++) {
      expect(routesParallel[i].method).toBe(routesSequential[i].method);
      expect(routesParallel[i].path).toBe(routesSequential[i].path);
      expect(routesParallel[i].file).toBe(routesSequential[i].file);
      expect(routesParallel[i].line).toBe(routesSequential[i].line);
      expect(routesParallel[i].hasAuth).toBe(routesSequential[i].hasAuth);
    }

    expect(routesParallel.length).toBe(10);
  });
});
