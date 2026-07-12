import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import * as path from 'path';
import { scanFastAPI, parseRoutesFromPython } from '../../src/scanners/fastapi';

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

describe('FastAPI scanner', () => {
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
    const dir = mkdtempSync(path.join(tmpdir(), 'shadowaudit-fastapi-'));
    tmpDirs.push(dir);
    return dir;
  }

  it('detects basic app.get decorator', async () => {
    const code = `
from fastapi import FastAPI
app = FastAPI()

@app.get('/users')
async def get_users():
    return []

@app.post('/users')
async def create_user():
    return {}
`;
    const routes = await parseRoutesFromPython(code, 'app.py', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(2);
    expect(routes[0].method).toBe('GET');
    expect(routes[0].path).toBe('/users');
    expect(routes[1].method).toBe('POST');
    expect(routes[1].path).toBe('/users');
  });

  it('detects APIRouter decorators', async () => {
    const code = `
from fastapi import APIRouter
router = APIRouter()

@router.get('/products')
async def list_products():
    pass

@router.delete('/products/{id}')
async def delete_product(id: int):
    pass
`;
    const routes = await parseRoutesFromPython(code, 'router.py', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(2);
    expect(routes[0].method).toBe('GET');
    expect(routes[0].path).toBe('/products');
    expect(routes[1].method).toBe('DELETE');
    expect(routes[1].path).toBe('/products/{id}');
  });

  it('detects path with parameters (braces preserved)', async () => {
    const code = `
@app.get('/users/{user_id}/posts/{post_id}')
async def get_user_post(user_id: int, post_id: int):
    pass
`;
    const routes = await parseRoutesFromPython(code, 'app.py', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(1);
    expect(routes[0].method).toBe('GET');
    expect(routes[0].path).toBe('/users/{user_id}/posts/{post_id}');
  });

  it('detects Depends() auth', async () => {
    const code = `
from fastapi import Depends

@router.get('/admin/users')
async def get_admin_users(
    current_user: User = Depends(get_current_user)
):
    pass
`;
    const routes = await parseRoutesFromPython(code, 'router.py', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(1);
    expect(routes[0].hasAuth).toBe(true);
  });

  it('detects inline dependencies auth', async () => {
    const code = `
@router.get('/secure', 
    dependencies=[Depends(verify_token)])
async def secure_endpoint():
    pass
`;
    const routes = await parseRoutesFromPython(code, 'router.py', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(1);
    expect(routes[0].hasAuth).toBe(true);
  });

  it('public route has hasAuth false', async () => {
    const code = `
@app.get('/health')
async def health_check():
    return {'status': 'ok'}
`;
    const routes = await parseRoutesFromPython(code, 'app.py', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(1);
    expect(routes[0].hasAuth).toBe(false);
  });

  it('deduplicates identical routes', async () => {
    const code = `
@app.get('/health')
async def health_check():
    pass

@app.get('/health')
async def health_check_v2():
    pass
`;
    const routes = await parseRoutesFromPython(code, 'app.py', DEFAULT_PATTERNS);

    // parseRoutesFromPython does NOT dedup — only scanFastAPI does.
    // So this test should use scanFastAPI to verify dedup.
    const tmpDir = makeTmpDir();
    writeFileSync(path.join(tmpDir, 'app.py'), code);
    const scanned = await scanFastAPI(tmpDir, [], DEFAULT_PATTERNS);

    expect(scanned).toHaveLength(1);
  });

  it('handles multiple HTTP methods', async () => {
    const code = `
@app.get('/items')
@app.post('/items')
@app.get('/items/{id}')
@app.put('/items/{id}')
@app.delete('/items/{id}')
async def items_handler():
    pass
`;
    const routes = await parseRoutesFromPython(code, 'app.py', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(5);
    const methods = routes.map((r) => r.method).sort();
    expect(methods).toEqual(['DELETE', 'GET', 'GET', 'POST', 'PUT']);
    expect(routes[0].path).toBe('/items');
    expect(routes[2].path).toBe('/items/{id}');
  });

  it('ignores non-route decorators', async () => {
    const code = `
@app.on_event('startup')
async def startup():
    pass

@router.get('/api/data')
async def get_data():
    pass

@validator('email')
def validate_email(v):
    pass
`;
    const routes = await parseRoutesFromPython(code, 'app.py', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(1);
    expect(routes[0].method).toBe('GET');
    expect(routes[0].path).toBe('/api/data');
  });

  it('scan real directory excludes test files', async () => {
    const tmpDir = makeTmpDir();
    const testsDir = path.join(tmpDir, 'tests');
    mkdirSync(testsDir, { recursive: true });

    writeFileSync(
      path.join(tmpDir, 'main.py'),
      `from fastapi import FastAPI\napp = FastAPI()\n\n@app.get('/health')\nasync def health():\n    pass\n`,
    );
    writeFileSync(
      path.join(tmpDir, 'test_main.py'),
      `from fastapi import FastAPI\napp = FastAPI()\n\n@app.get('/test')\nasync def test():\n    pass\n`,
    );
    writeFileSync(
      path.join(testsDir, 'test_api.py'),
      `from fastapi import FastAPI\napp = FastAPI()\n\n@app.get('/skip')\nasync def skip():\n    pass\n`,
    );

    const routes = await scanFastAPI(tmpDir, [], DEFAULT_PATTERNS);

    expect(routes).toHaveLength(1);
    expect(routes[0].path).toBe('/health');
  });

  // ─── v0.3.1: include_router prefix application ────────────────────────

  it('applies include_router prefix to routes (cross-file)', async () => {
    const tmpDir = makeTmpDir();
    const routesDir = path.join(tmpDir, 'routes');
    mkdirSync(routesDir, { recursive: true });

    // main.py — includes the router with a prefix
    writeFileSync(
      path.join(tmpDir, 'main.py'),
      `from fastapi import FastAPI
from routes.users import router

app = FastAPI()
app.include_router(router, prefix='/api/v1')
`,
    );

    // routes/users.py — defines the router with routes
    writeFileSync(
      path.join(routesDir, 'users.py'),
      `from fastapi import APIRouter

router = APIRouter()

@router.get('/users')
async def get_users():
    pass

@router.post('/users')
async def create_user():
    pass
`,
    );

    const routes = await scanFastAPI(tmpDir, [], DEFAULT_PATTERNS);

    expect(routes).toHaveLength(2);
    // Both routes should have /api/v1 prefix applied
    expect(routes[0].path).toBe('/api/v1/users');
    expect(routes[1].path).toBe('/api/v1/users');
  });

  it('applies APIRouter constructor prefix to routes', async () => {
    const tmpDir = makeTmpDir();
    writeFileSync(
      path.join(tmpDir, 'app.py'),
      `from fastapi import FastAPI, APIRouter

router = APIRouter(prefix='/api/v2')

@router.get('/products')
async def get_products():
    pass
`,
    );

    const routes = await scanFastAPI(tmpDir, [], DEFAULT_PATTERNS);

    expect(routes).toHaveLength(1);
    expect(routes[0].path).toBe('/api/v2/products');
  });

  // ─── v0.5.0: api_route multi-method decorator ────────────────────────

  it('detects @app.api_route() with methods=["GET", "POST"]', async () => {
    const code = `
@app.api_route('/items', methods=['GET', 'POST'])
async def items():
    pass
`;
    const routes = await parseRoutesFromPython(code, 'app.py', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(2);
    expect(routes[0].method).toBe('GET');
    expect(routes[0].path).toBe('/items');
    expect(routes[1].method).toBe('POST');
    expect(routes[1].path).toBe('/items');
  });

  it('detects @app.api_route() with 4 methods', async () => {
    const code = `
@app.api_route('/users/{id}', methods=['GET', 'PUT', 'PATCH', 'DELETE'])
async def users(id: int):
    pass
`;
    const routes = await parseRoutesFromPython(code, 'app.py', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(4);
    const methods = routes.map((r) => r.method).sort();
    expect(methods).toEqual(['DELETE', 'GET', 'PATCH', 'PUT']);
    expect(routes.every((r) => r.path === '/users/{id}')).toBe(true);
  });

  it('api_route without methods defaults to GET', async () => {
    const code = `
@app.api_route('/health')
async def health():
    pass
`;
    const routes = await parseRoutesFromPython(code, 'app.py', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(1);
    expect(routes[0].method).toBe('GET');
  });

  // ─── v0.5.1: Regression tests for BUG 3 ──────────────────────────────

  it('api_route siblings do not leak auth (BUG 3 regression)', async () => {
    const code = `
@app.api_route('/multi', methods=['GET', 'POST', 'DELETE'])
async def multi_handler():
    pass

@app.api_route('/single')
async def single_handler():
    pass

@app.api_route('/with-auth', methods=['PUT', 'PATCH'])
async def auth_handler(token: str = Depends(verify_token)):
    pass
`;
    const routes = await parseRoutesFromPython(code, 'app.py', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(6);
    // /multi and /single have NO auth
    const multiRoutes = routes.filter((r) => r.path === '/multi');
    expect(multiRoutes.every((r) => r.hasAuth === false)).toBe(true);
    const singleRoute = routes.filter((r) => r.path === '/single');
    expect(singleRoute.every((r) => r.hasAuth === false)).toBe(true);
    // /with-auth HAS auth
    const authRoutes = routes.filter((r) => r.path === '/with-auth');
    expect(authRoutes.every((r) => r.hasAuth === true)).toBe(true);
  });
});
