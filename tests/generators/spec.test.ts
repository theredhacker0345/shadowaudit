import { describe, it, expect } from 'vitest';
import { generateSpec, specToDocumentedRoutes } from '../../src/generators/spec';
import { Route } from '../../src/types';

function route(
  method: string,
  path: string,
  file: string,
  line: number,
  hasAuth: boolean,
): Route {
  return { method, path, file, line, hasAuth };
}

describe('generateSpec', () => {
  it('generates valid OpenAPI 3.0.3 from routes', () => {
    const routes: Route[] = [
      route('GET', '/users', 'routes.js', 1, false),
      route('POST', '/users', 'routes.js', 2, false),
      route('GET', '/users/:id', 'routes.js', 3, true),
    ];

    const specJson = generateSpec(routes, 'Test API', '1.0.0');
    const spec = JSON.parse(specJson);

    expect(spec.openapi).toBe('3.0.3');
    expect(spec.info.title).toBe('Test API');
    expect(spec.info.version).toBe('1.0.0');
    expect(spec.paths['/users']).toBeDefined();
    expect(spec.paths['/users'].get).toBeDefined();
    expect(spec.paths['/users'].post).toBeDefined();
    expect(spec.paths['/users/{id}']).toBeDefined();
    expect(spec.paths['/users/{id}'].get).toBeDefined();
  });

  it('converts Express :param to {param}', () => {
    const routes: Route[] = [
      route('GET', '/users/:id', 'routes.js', 1, false),
      route('PUT', '/users/:id/posts/:postId', 'routes.js', 2, false),
    ];

    const specJson = generateSpec(routes);
    const spec = JSON.parse(specJson);

    expect(spec.paths['/users/{id}']).toBeDefined();
    expect(spec.paths['/users/{id}/posts/{postId}']).toBeDefined();
  });

  it('skips USE method routes', () => {
    const routes: Route[] = [
      route('USE', '/api', 'app.js', 1, false),
      route('GET', '/health', 'app.js', 2, false),
    ];

    const specJson = generateSpec(routes);
    const spec = JSON.parse(specJson);

    expect(Object.keys(spec.paths)).toEqual(['/health']);
  });

  it('adds security for routes with auth', () => {
    const routes: Route[] = [
      route('GET', '/secure', 'routes.js', 1, true),
      route('GET', '/public', 'routes.js', 2, false),
    ];

    const specJson = generateSpec(routes);
    const spec = JSON.parse(specJson);

    expect(spec.paths['/secure'].get.security).toEqual([{ bearerAuth: [] }]);
    expect(spec.paths['/public'].get.security).toBeUndefined();
  });

  it('specToDocumentedRoutes converts spec back to route list', () => {
    const routes: Route[] = [
      route('GET', '/users', 'routes.js', 1, false),
      route('POST', '/users', 'routes.js', 2, false),
      route('GET', '/users/:id', 'routes.js', 3, true),
    ];

    const specJson = generateSpec(routes);
    const documented = specToDocumentedRoutes(specJson);

    expect(documented).toHaveLength(3);
    expect(documented.some((r) => r.method === 'GET' && r.path === '/users')).toBe(true);
    expect(documented.some((r) => r.method === 'POST' && r.path === '/users')).toBe(true);
    expect(documented.some((r) => r.method === 'GET' && r.path === '/users/{id}')).toBe(true);
  });
});
