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
});
