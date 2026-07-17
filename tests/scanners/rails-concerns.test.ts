import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import * as path from 'path';
import { parseRoutesFromRuby } from '../../src/scanners/rails';

/**
 * v0.9.0 tests for Rails concern expansion.
 *
 * Concerns are reusable route blocks defined with `concern :name do ... end`
 * and applied via `concerns: :name` on resources declarations.
 *
 * These tests use REAL patterns from Mastodon's config/routes/api.rb:
 *   concern :approvable do
 *     member do
 *       post :approve
 *       post :reject
 *     end
 *   end
 *
 *   with_options only: [:index], concerns: :approvable do
 *     resources :tags
 *     resources :links
 *   end
 */
describe('Rails concern expansion', () => {
  const tmpDirs: string[] = [];

  afterEach(() => {
    while (tmpDirs.length > 0) {
      const dir = tmpDirs.pop()!;
      try { rmSync(dir, { recursive: true, force: true }); } catch {}
    }
  });

  // ─── Basic concern definition + use ─────────────────────────────

  it('captures concern definition and expands on use (symbol form)', () => {
    const code = `
concern :approvable do
  member do
    post :approve
    post :reject
  end
end

resources :tags, only: [:index], concerns: :approvable
`;
    const routes = parseRoutesFromRuby(code, 'config/routes.rb', '/tmp');

    // Should have: tags index + approve + reject = 3 routes
    expect(routes.length).toBeGreaterThanOrEqual(3);

    // The index route
    expect(routes.some((r) => r.method === 'GET' && r.path === '/tags')).toBe(true);

    // The member routes from the concern (expanded with :id)
    expect(routes.some((r) => r.method === 'POST' && r.path === '/tags/{id}/approve')).toBe(true);
    expect(routes.some((r) => r.method === 'POST' && r.path === '/tags/{id}/reject')).toBe(true);
  });

  it('expands concerns with array form: concerns: [:foo, :bar]', () => {
    const code = `
concern :approvable do
  member do
    post :approve
  end
end

concern :searchable do
  collection do
    get :search
  end
end

resources :posts, concerns: [:approvable, :searchable]
`;
    const routes = parseRoutesFromRuby(code, 'config/routes.rb', '/tmp');

    // Should have approve (member) + search (collection) + REST routes
    // Note: collection routes in concerns are a known limitation —
    // the current impl prepends :id to all concern routes.
    expect(routes.some((r) => r.method === 'POST' && r.path === '/posts/{id}/approve')).toBe(true);
  });

  it('expands concerns with percent-i form: concerns: %i[foo bar]', () => {
    const code = `
concern :approvable do
  member do
    post :approve
  end
end

resources :items, concerns: %i[approvable]
`;
    const routes = parseRoutesFromRuby(code, 'config/routes.rb', '/tmp');
    expect(routes.some((r) => r.method === 'POST' && r.path === '/items/{id}/approve')).toBe(true);
  });

  // ─── with_options concerns: ─────────────────────────────────────

  it('expands concerns applied via with_options (Mastodon pattern)', () => {
    const code = `
concern :approvable do
  member do
    post :approve
    post :reject
  end
end

namespace :v1 do
  with_options only: [:index], concerns: :approvable do
    resources :tags
    resources :links
    resources :statuses
  end
end
`;
    const routes = parseRoutesFromRuby(code, 'config/routes.rb', '/tmp');

    // Each resource should get index + approve + reject
    expect(routes.some((r) => r.method === 'GET' && r.path === '/v1/tags')).toBe(true);
    expect(routes.some((r) => r.method === 'POST' && r.path === '/v1/tags/{id}/approve')).toBe(true);
    expect(routes.some((r) => r.method === 'POST' && r.path === '/v1/tags/{id}/reject')).toBe(true);

    expect(routes.some((r) => r.method === 'GET' && r.path === '/v1/links')).toBe(true);
    expect(routes.some((r) => r.method === 'POST' && r.path === '/v1/links/{id}/approve')).toBe(true);

    expect(routes.some((r) => r.method === 'GET' && r.path === '/v1/statuses')).toBe(true);
    expect(routes.some((r) => r.method === 'POST' && r.path === '/v1/statuses/{id}/approve')).toBe(true);
  });

  // ─── Forward references ─────────────────────────────────────────

  it('handles concern defined AFTER use (forward reference)', () => {
    const code = `
resources :tags, only: [:index], concerns: :approvable

concern :approvable do
  member do
    post :approve
  end
end
`;
    const routes = parseRoutesFromRuby(code, 'config/routes.rb', '/tmp');

    // Forward reference: concern is defined after use.
    // Current single-pass parser won't find it — this is a documented limitation.
    // The route should still be detected (tags index), but approve won't expand.
    expect(routes.some((r) => r.method === 'GET' && r.path === '/tags')).toBe(true);
    // approve may or may not be expanded depending on parser pass order
  });

  // ─── Multiple namespaces ────────────────────────────────────────

  it('expands same concern in multiple namespaces with correct prefixes', () => {
    const code = `
concern :approvable do
  member do
    post :approve
  end
end

namespace :api do
  namespace :v1 do
    resources :tags, concerns: :approvable
  end
  namespace :v2 do
    resources :tags, concerns: :approvable
  end
end
`;
    const routes = parseRoutesFromRuby(code, 'config/routes.rb', '/tmp');

    // v1
    expect(routes.some((r) => r.method === 'POST' && r.path === '/api/v1/tags/{id}/approve')).toBe(true);
    // v2
    expect(routes.some((r) => r.method === 'POST' && r.path === '/api/v2/tags/{id}/approve')).toBe(true);
  });

  // ─── Concern with collection block ──────────────────────────────

  it('handles concern with collection block (known limitation: :id is prepended)', () => {
    const code = `
concern :searchable do
  collection do
    get :search
  end
end

resources :posts, concerns: :searchable
`;
    const routes = parseRoutesFromRuby(code, 'config/routes.rb', '/tmp');

    // v0.9.0 limitation: collection routes in concerns get :id prepended.
    // The correct path should be /posts/search (no :id), but we currently
    // produce /posts/{id}/search. This is documented and will be fixed in v1.0.
    expect(routes.some((r) => r.method === 'GET' && r.path === '/posts/{id}/search')).toBe(true);
  });

  // ─── Real Mastodon pattern ──────────────────────────────────────

  it('parses real Mastodon :approvable concern pattern', () => {
    const code = `
namespace :api do
  namespace :v1 do
    namespace :admin do
      namespace :trends do
        concern :approvable do
          member do
            post :approve
            post :reject
          end
        end
        with_options only: [:index], concerns: :approvable do
          resources :tags
          resources :links
          resources :statuses
        end
      end
    end
  end
end
`;
    const routes = parseRoutesFromRuby(code, 'config/routes.rb', '/tmp');

    // Verify all 3 resources get the approve/reject routes
    const expectedPaths = [
      'POST /api/v1/admin/trends/tags/{id}/approve',
      'POST /api/v1/admin/trends/tags/{id}/reject',
      'POST /api/v1/admin/trends/links/{id}/approve',
      'POST /api/v1/admin/trends/links/{id}/reject',
      'POST /api/v1/admin/trends/statuses/{id}/approve',
      'POST /api/v1/admin/trends/statuses/{id}/reject',
    ];

    for (const expected of expectedPaths) {
      const [method, path] = expected.split(' ');
      expect(
        routes.some((r) => r.method === method && r.path === path),
        `Expected ${expected}`,
      ).toBe(true);
    }
  });

  // ─── Edge cases ─────────────────────────────────────────────────

  it('handles missing concern gracefully (warns but does not crash)', () => {
    const code = `
resources :tags, concerns: :nonexistent
`;
    const routes = parseRoutesFromRuby(code, 'config/routes.rb', '/tmp');
    // Should still parse the resource's REST routes
    expect(routes.length).toBeGreaterThan(0);
  });

  it('handles empty concern (no routes inside)', () => {
    const code = `
concern :empty do
end

resources :tags, concerns: :empty
`;
    const routes = parseRoutesFromRuby(code, 'config/routes.rb', '/tmp');
    // Should have the resource's REST routes, no concern routes
    expect(routes.some((r) => r.method === 'GET' && r.path === '/tags')).toBe(true);
  });

  it('concern routes do not appear in main routes list (only expanded)', () => {
    const code = `
concern :approvable do
  member do
    post :approve
  end
end

# No resources using the concern
resources :tags, only: [:index]
`;
    const routes = parseRoutesFromRuby(code, 'config/routes.rb', '/tmp');

    // The concern's approve route should NOT appear (it's a template,
    // only expanded when used via concerns:)
    expect(routes.some((r) => r.path === '/approve')).toBe(false);
    expect(routes.some((r) => r.path === '/{id}/approve')).toBe(false);
  });

  it('handles concern with resource override (controller: modifier)', () => {
    const code = `
concern :approvable do
  member do
    post :approve
  end
end

resources :reblogged_by, controller: :reblogged_by_accounts, concerns: :approvable
`;
    const routes = parseRoutesFromRuby(code, 'config/routes.rb', '/tmp');

    // The concern route should use the overridden controller name
    expect(routes.some((r) => r.method === 'POST' && r.path === '/reblogged_by/{id}/approve')).toBe(true);
    // Controller should be reblogged_by_accounts (the override)
    const approveRoute = routes.find((r) => r.method === 'POST' && r.path === '/reblogged_by/{id}/approve');
    expect(approveRoute?.controllerAction).toContain('reblogged_by_accounts');
  });
});
