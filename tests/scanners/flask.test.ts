import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import * as path from 'path';
import { scanFlask, parseRoutesFromFlask } from '../../src/scanners/flask';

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

describe('Flask scanner', () => {
  const tmpDirs: string[] = [];

  afterEach(() => {
    while (tmpDirs.length > 0) {
      const dir = tmpDirs.pop()!;
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {
        // best-effort
      }
    }
  });

  function makeTmpDir(): string {
    const dir = mkdtempSync(path.join(tmpdir(), 'shadowaudit-flask-'));
    tmpDirs.push(dir);
    return dir;
  }

  it('detects basic @app.route() decorator', async () => {
    const code = `
from flask import Flask
app = Flask(__name__)

@app.route('/users')
def get_users():
    return []

@app.route('/products')
def get_products():
    return []
`;
    const routes = await parseRoutesFromFlask(code, 'app.py', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(2);
    expect(routes[0].method).toBe('GET');
    expect(routes[0].path).toBe('/users');
    expect(routes[1].method).toBe('GET');
    expect(routes[1].path).toBe('/products');
  });

  it('detects Blueprint routes', async () => {
    const code = `
from flask import Blueprint
bp = Blueprint('api', __name__)

@bp.route('/orders')
def get_orders():
    pass
`;
    const routes = await parseRoutesFromFlask(code, 'app.py', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(1);
    expect(routes[0].path).toBe('/orders');
  });

  it('converts Flask path parameters to {param}', async () => {
    const code = `
@app.route('/users/<id>')
def get_user(id):
    pass

@app.route('/users/<int:user_id>/posts/<post_id>')
def get_post(user_id, post_id):
    pass
`;
    const routes = await parseRoutesFromFlask(code, 'app.py', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(2);
    expect(routes[0].path).toBe('/users/{id}');
    expect(routes[1].path).toBe('/users/{user_id}/posts/{post_id}');
  });

  it('detects methods parameter for multi-method routes', async () => {
    const code = `
@app.route('/items', methods=['GET', 'POST'])
def items():
    pass
`;
    const routes = await parseRoutesFromFlask(code, 'app.py', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(2);
    expect(routes[0].method).toBe('GET');
    expect(routes[1].method).toBe('POST');
    expect(routes[0].path).toBe('/items');
  });

  it('defaults to GET when no methods specified', async () => {
    const code = `
@app.route('/health')
def health():
    pass
`;
    const routes = await parseRoutesFromFlask(code, 'app.py', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(1);
    expect(routes[0].method).toBe('GET');
  });

  it('detects @login_required auth', async () => {
    const code = `
from flask_login import login_required

@app.route('/admin')
@login_required
def admin():
    pass
`;
    const routes = await parseRoutesFromFlask(code, 'app.py', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(1);
    expect(routes[0].hasAuth).toBe(true);
  });

  it('public route has hasAuth false', async () => {
    const code = `
@app.route('/public')
def public():
    return 'ok'
`;
    const routes = await parseRoutesFromFlask(code, 'app.py', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(1);
    expect(routes[0].hasAuth).toBe(false);
  });

  it('deduplicates identical routes', async () => {
    const tmpDir = makeTmpDir();
    writeFileSync(
      path.join(tmpDir, 'app.py'),
      `from flask import Flask\napp = Flask(__name__)\n\n@app.route('/health')\ndef health():\n    pass\n\n@app.route('/health')\ndef health2():\n    pass\n`,
    );

    const routes = await scanFlask(tmpDir, [], DEFAULT_PATTERNS);

    expect(routes).toHaveLength(1);
  });

  it('excludes test files', async () => {
    const tmpDir = makeTmpDir();
    writeFileSync(
      path.join(tmpDir, 'app.py'),
      `from flask import Flask\napp = Flask(__name__)\n\n@app.route('/real')\ndef real():\n    pass\n`,
    );
    writeFileSync(
      path.join(tmpDir, 'test_app.py'),
      `from flask import Flask\napp = Flask(__name__)\n\n@app.route('/test')\ndef test():\n    pass\n`,
    );

    const routes = await scanFlask(tmpDir, [], DEFAULT_PATTERNS);

    expect(routes).toHaveLength(1);
    expect(routes[0].path).toBe('/real');
  });

  // ─── v0.5.1: Regression tests for BUG 2 ──────────────────────────────

  it('detects methods=(tuple) syntax (BUG 2 regression)', async () => {
    const code = `
@blueprint.route('/api/articles', methods=('GET',))
def get_articles():
    pass

@blueprint.route('/api/articles', methods=('POST',))
def create_article():
    pass

@blueprint.route('/api/articles/<slug>', methods=('PUT',))
def update_article(slug):
    pass

@blueprint.route('/api/articles/<slug>', methods=('DELETE',))
def delete_article(slug):
    pass
`;
    const routes = await parseRoutesFromFlask(code, 'app.py', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(4);
    expect(routes[0].method).toBe('GET');
    expect(routes[0].path).toBe('/api/articles');
    expect(routes[1].method).toBe('POST');
    expect(routes[1].path).toBe('/api/articles');
    expect(routes[2].method).toBe('PUT');
    expect(routes[2].path).toBe('/api/articles/{slug}');
    expect(routes[3].method).toBe('DELETE');
    expect(routes[3].path).toBe('/api/articles/{slug}');
  });

  it('detects methods=(tuple) with multiple methods (BUG 2 regression)', async () => {
    const code = `
@app.route('/items', methods=('GET', 'POST', 'DELETE'))
def items():
    pass
`;
    const routes = await parseRoutesFromFlask(code, 'app.py', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(3);
    const methods = routes.map((r) => r.method).sort();
    expect(methods).toEqual(['DELETE', 'GET', 'POST']);
  });
});
