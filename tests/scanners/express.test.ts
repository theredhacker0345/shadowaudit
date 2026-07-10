import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import * as path from 'path';
import {
  scanExpress,
  parseRoutesFromCode,
  detectMountPoints,
  applyMountPrefixes,
} from '../../src/scanners/express';
import { Route, MountPoint } from '../../src/types';

describe('express scanner', () => {
  const tmpDirs: string[] = [];

  afterEach(() => {
    while (tmpDirs.length > 0) {
      const dir = tmpDirs.pop()!;
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {
        // best-effort cleanup
      }
    }
  });

  function makeTmpDir(): string {
    const dir = mkdtempSync(path.join(tmpdir(), 'shadowaudit-'));
    tmpDirs.push(dir);
    return dir;
  }

  it('detects app.get', async () => {
    const code = `
const app = express()
app.get('/api/users', getUsers)
app.post('/api/users', createUser)
`;
    const routes = await parseRoutesFromCode(code, 'app.js');

    expect(routes).toHaveLength(2);
    expect(routes[0].method).toBe('GET');
    expect(routes[0].path).toBe('/api/users');
    expect(routes[1].method).toBe('POST');
    expect(routes[1].path).toBe('/api/users');
  });

  it('detects router methods', async () => {
    const code = `
const router = express.Router()
router.get('/products', listProducts)
router.put('/products/:id', updateProduct)
router.delete('/products/:id', deleteProduct)
`;
    const routes = await parseRoutesFromCode(code, 'router.js');

    expect(routes).toHaveLength(3);
    expect(routes[0].method).toBe('GET');
    expect(routes[0].path).toBe('/products');
    expect(routes[1].method).toBe('PUT');
    expect(routes[1].path).toBe('/products/:id');
    expect(routes[2].method).toBe('DELETE');
    expect(routes[2].path).toBe('/products/:id');
  });

  it('detects route chaining', async () => {
    const code = `
router.route('/orders')
  .get(getOrders)
  .post(createOrder)
`;
    const routes = await parseRoutesFromCode(code, 'orders.js');

    expect(routes).toHaveLength(2);
    const methods = routes.map((r) => r.method).sort();
    expect(methods).toEqual(['GET', 'POST']);
    expect(routes.every((r) => r.path === '/orders')).toBe(true);
  });

  it('ignores test files', async () => {
    const tmpDir = makeTmpDir();
    writeFileSync(
      path.join(tmpDir, 'routes.test.ts'),
      `const app = express()\napp.get('/api/test', handler)\n`,
    );

    const routes = await scanExpress(tmpDir, []);

    expect(routes).toHaveLength(0);
  });

  it('handles TypeScript syntax without crashing', async () => {
    const code = `
interface User { id: string }
const router = express.Router()
router.get('/users', async (req: Request, res: Response) => {
  const users: User[] = await db.find()
  res.json(users)
})
`;
    const routes = await parseRoutesFromCode(code, 'users.ts');

    expect(routes).toHaveLength(1);
    expect(routes[0].method).toBe('GET');
    expect(routes[0].path).toBe('/users');
  });

  it('deduplicates identical routes', async () => {
    const tmpDir = makeTmpDir();
    writeFileSync(
      path.join(tmpDir, 'routes.js'),
      `const app = express()\napp.get('/health', handler)\napp.get('/health', handler)\n`,
    );

    const routes = await scanExpress(tmpDir, []);

    expect(routes).toHaveLength(1);
  });

  // ─── Mount prefix tests ────────────────────────────────────────────────

  it('detectMountPoints finds app.use mounts', () => {
    const code = `
const app = express()
app.use('/api/v1', userRouter)
app.use('/api/v1', require('./routes/products'))
app.use('/', globalMiddleware)
`;
    const mountPoints = detectMountPoints(code, 'app.js');

    // The '/' mount is skipped — not a real prefix.
    expect(mountPoints).toHaveLength(2);
    expect(mountPoints[0].prefix).toBe('/api/v1');
    expect(mountPoints[0].target).toBe('userRouter');
    expect(mountPoints[1].prefix).toBe('/api/v1');
    expect(mountPoints[1].target).toBe('./routes/products');
  });

  it('mount prefix applied to routes', () => {
    const routes: Route[] = [
      { method: 'GET', path: '/users', file: 'routes/users.js', line: 5, hasAuth: false },
    ];
    const mountPoints: MountPoint[] = [
      { prefix: '/api/v1', file: 'app.js', line: 3, target: './routes/users' },
    ];
    const allFiles = ['routes/users.js', 'app.js'];

    const result = applyMountPrefixes(routes, mountPoints, allFiles);

    expect(result).toHaveLength(1);
    expect(result[0].path).toBe('/api/v1/users');
  });

  it('no double-prefix application', () => {
    const routes: Route[] = [
      { method: 'GET', path: '/api/v1/users', file: 'routes/users.js', line: 5, hasAuth: false },
    ];
    const mountPoints: MountPoint[] = [
      { prefix: '/api/v1', file: 'app.js', line: 3, target: './routes/users' },
    ];
    const allFiles = ['routes/users.js', 'app.js'];

    const result = applyMountPrefixes(routes, mountPoints, allFiles);

    // Route already starts with /api/v1 — should NOT become /api/v1/api/v1/users
    expect(result).toHaveLength(1);
    expect(result[0].path).toBe('/api/v1/users');
  });
});
