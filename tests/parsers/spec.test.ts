import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import * as path from 'path';
import { parseSpec, normalizePath } from '../../src/parsers/spec';

describe('spec parser', () => {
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
    const dir = mkdtempSync(path.join(tmpdir(), 'shadowaudit-spec-'));
    tmpDirs.push(dir);
    return dir;
  }

  it('parses OpenAPI 3.x JSON correctly', async () => {
    const dir = makeTmpDir();
    const specPath = path.join(dir, 'openapi.json');
    const spec = {
      openapi: '3.0.0',
      info: { title: 'Test API', version: '1.0.0' },
      paths: {
        '/users': {
          get: { summary: 'List users' },
          post: { summary: 'Create user' },
        },
        '/users/{id}': {
          get: { summary: 'Get user' },
          put: { summary: 'Update user' },
          delete: { summary: 'Delete user' },
        },
        '/health': {
          get: { summary: 'Health check' },
        },
      },
    };
    writeFileSync(specPath, JSON.stringify(spec, null, 2));

    const routes = await parseSpec(specPath);

    expect(routes).toHaveLength(6);
    expect(routes).toEqual([
      { method: 'GET', path: '/health' },
      { method: 'GET', path: '/users' },
      { method: 'POST', path: '/users' },
      { method: 'DELETE', path: '/users/{id}' },
      { method: 'GET', path: '/users/{id}' },
      { method: 'PUT', path: '/users/{id}' },
    ]);
  });

  it('parses Swagger 2.0 YAML correctly', async () => {
    const dir = makeTmpDir();
    const specPath = path.join(dir, 'swagger.yaml');
    const yaml = `swagger: "2.0"
info:
  title: Test API
  version: "1.0"
paths:
  /products:
    get:
      summary: List products
    post:
      summary: Create product
  /products/{id}:
    get:
      summary: Get product
    delete:
      summary: Delete product
`;
    writeFileSync(specPath, yaml, 'utf-8');

    const routes = await parseSpec(specPath);

    expect(routes).toHaveLength(4);
    expect(routes).toEqual([
      { method: 'GET', path: '/products' },
      { method: 'POST', path: '/products' },
      { method: 'DELETE', path: '/products/{id}' },
      { method: 'GET', path: '/products/{id}' },
    ]);
  });

  it('returns empty array for missing file', async () => {
    const routes = await parseSpec('/nonexistent/openapi.json');
    expect(routes).toEqual([]);
  });

  it('returns empty array for unsupported extension', async () => {
    const dir = makeTmpDir();
    const specPath = path.join(dir, 'spec.toml');
    writeFileSync(specPath, 'title = "Not a spec"\n', 'utf-8');

    const routes = await parseSpec(specPath);
    expect(routes).toEqual([]);
  });

  it('ignores non-method keys at path level', async () => {
    const dir = makeTmpDir();
    const specPath = path.join(dir, 'openapi.json');
    const spec = {
      openapi: '3.0.0',
      paths: {
        '/items': {
          get: { summary: 'List' },
          parameters: [{ name: 'limit' }],
          summary: 'Items endpoint',
          description: 'Manages items',
          'x-custom': 'metadata',
        },
      },
    };
    writeFileSync(specPath, JSON.stringify(spec), 'utf-8');

    const routes = await parseSpec(specPath);

    expect(routes).toHaveLength(1);
    expect(routes[0].method).toBe('GET');
    expect(routes[0].path).toBe('/items');
  });

  it('normalizePath works correctly', () => {
    expect(normalizePath('/api/users/{id}')).toBe('/api/users/:id');
    expect(normalizePath('/api/{version}/items/{id}')).toBe(
      '/api/:version/items/:id',
    );
    expect(normalizePath('/API/Users/')).toBe('/api/users');
    expect(normalizePath('/')).toBe('/');
    expect(normalizePath('/health')).toBe('/health');
  });
});
