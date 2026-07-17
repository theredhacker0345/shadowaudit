import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import * as path from 'path';
import { scanGrape } from '../../src/scanners/grape';
import { detectGrapeAuth, extractBeforeBlockContent, GRAPE_AUTH_METHODS } from '../../src/scanners/grape-auth';

/**
 * v0.9.0 tests for the Grape API scanner.
 *
 * These tests use REAL patterns extracted from GitLab's lib/api/*.rb files.
 * Every test case is grounded in actual production code, not toy examples.
 */
describe('Grape scanner', () => {
  const tmpDirs: string[] = [];

  afterEach(() => {
    while (tmpDirs.length > 0) {
      const dir = tmpDirs.pop()!;
      try { rmSync(dir, { recursive: true, force: true }); } catch {}
    }
  });

  function makeTmpDir(): string {
    const dir = mkdtempSync(path.join(tmpdir(), 'shadowaudit-grape-'));
    tmpDirs.push(dir);
    return dir;
  }

  function makeGrapeProject(files: Record<string, string>): string {
    const dir = makeTmpDir();
    for (const [relPath, content] of Object.entries(files)) {
      const fullPath = path.join(dir, relPath);
      mkdirSync(path.dirname(fullPath), { recursive: true });
      writeFileSync(fullPath, content, 'utf-8');
    }
    return dir;
  }

  // ─── Basic route detection ──────────────────────────────────────

  it('detects basic get/post/put/delete inside resource block', async () => {
    const dir = makeGrapeProject({
      'lib/api/groups.rb': `
module API
  class Groups < ::API::Base
    resource :groups do
      get do
        # index
      end
      post do
        # create
      end
      get ':id' do
        # show
      end
      put ':id' do
        # update
      end
      delete ':id' do
        # destroy
      end
    end
  end
end
`,
    });

    const routes = await scanGrape(dir, [], []);
    expect(routes.length).toBeGreaterThanOrEqual(5);

    const paths = routes.map((r) => `${r.method} ${r.path}`);
    expect(paths).toContain('GET /groups');
    expect(paths).toContain('POST /groups');
    expect(paths).toContain('GET /groups/{id}');
    expect(paths).toContain('PUT /groups/{id}');
    expect(paths).toContain('DELETE /groups/{id}');
  });

  it('converts :param to {param} for OpenAPI compatibility', async () => {
    const dir = makeGrapeProject({
      'lib/api/groups.rb': `
module API
  class Groups < ::API::Base
    resource :groups do
      get ':id/members/:user_id' do
        # nested params
      end
    end
  end
end
`,
    });

    const routes = await scanGrape(dir, [], []);
    expect(routes).toHaveLength(1);
    expect(routes[0].path).toBe('/groups/{id}/members/{user_id}');
  });

  it('handles get with no path (index action)', async () => {
    const dir = makeGrapeProject({
      'lib/api/groups.rb': `
module API
  class Groups < ::API::Base
    resource :groups do
      get feature_category: :groups_and_projects do
        # index with options but no path
      end
    end
  end
end
`,
    });

    const routes = await scanGrape(dir, [], []);
    expect(routes).toHaveLength(1);
    expect(routes[0].method).toBe('GET');
    expect(routes[0].path).toBe('/groups');
  });

  it('handles get with symbol action name', async () => {
    const dir = makeGrapeProject({
      'lib/api/groups.rb': `
module API
  class Groups < ::API::Base
    resource :groups do
      get :archive do
        # GET /groups/archive
      end
    end
  end
end
`,
    });

    const routes = await scanGrape(dir, [], []);
    expect(routes).toHaveLength(1);
    expect(routes[0].method).toBe('GET');
    expect(routes[0].path).toBe('/groups/archive');
  });

  it('handles get with string path + options (GitLab pattern)', async () => {
    const dir = makeGrapeProject({
      'lib/api/groups.rb': `
module API
  class Groups < ::API::Base
    resource :groups do
      get ":id", feature_category: :groups_and_projects, urgency: :low do
        # GET /groups/:id
      end
      post ':id/archive', feature_category: :groups_and_projects do
        # POST /groups/:id/archive
      end
    end
  end
end
`,
    });

    const routes = await scanGrape(dir, [], []);
    expect(routes).toHaveLength(2);
    expect(routes.some((r) => r.method === 'GET' && r.path === '/groups/{id}')).toBe(true);
    expect(routes.some((r) => r.method === 'POST' && r.path === '/groups/{id}/archive')).toBe(true);
  });

  // ─── Nested blocks ──────────────────────────────────────────────

  it('handles nested resource blocks (resource inside resource)', async () => {
    const dir = makeGrapeProject({
      'lib/api/groups.rb': `
module API
  class Groups < ::API::Base
    resource :groups do
      resource ':id/members' do
        get do
          # GET /groups/:id/members
        end
        post do
          # POST /groups/:id/members
        end
        delete ':user_id' do
          # DELETE /groups/:id/members/:user_id
        end
      end
    end
  end
end
`,
    });

    const routes = await scanGrape(dir, [], []);
    expect(routes).toHaveLength(3);
    expect(routes.some((r) => r.method === 'GET' && r.path === '/groups/{id}/members')).toBe(true);
    expect(routes.some((r) => r.method === 'POST' && r.path === '/groups/{id}/members')).toBe(true);
    expect(routes.some((r) => r.method === 'DELETE' && r.path === '/groups/{id}/members/{user_id}')).toBe(true);
  });

  it('handles route_param blocks (Grape-specific)', async () => {
    const dir = makeGrapeProject({
      'lib/api/groups.rb': `
module API
  class Groups < ::API::Base
    resource :groups do
      route_param :id do
        get do
          # GET /groups/:id
        end
        resource :projects do
          get do
            # GET /groups/:id/projects
          end
        end
      end
    end
  end
end
`,
    });

    const routes = await scanGrape(dir, [], []);
    expect(routes).toHaveLength(2);
    expect(routes.some((r) => r.method === 'GET' && r.path === '/groups/{id}')).toBe(true);
    expect(routes.some((r) => r.method === 'GET' && r.path === '/groups/{id}/projects')).toBe(true);
  });

  it('handles namespace blocks (anonymous + named)', async () => {
    const dir = makeGrapeProject({
      'lib/api/groups.rb': `
module API
  class Groups < ::API::Base
    namespace :admin do
      resource :groups do
        get do
          # GET /admin/groups
        end
      end
    end

    namespace do
      get :health do
        # GET /health (anonymous namespace — no prefix)
      end
    end
  end
end
`,
    });

    const routes = await scanGrape(dir, [], []);
    expect(routes.length).toBeGreaterThanOrEqual(2);
    expect(routes.some((r) => r.method === 'GET' && r.path === '/admin/groups')).toBe(true);
    expect(routes.some((r) => r.method === 'GET' && r.path === '/health')).toBe(true);
  });

  // ─── prefix + version ───────────────────────────────────────────

  it('applies prefix and version from root API class', async () => {
    const dir = makeGrapeProject({
      'lib/api/api.rb': `
module API
  class API < ::API::Base
    prefix :api
    version 'v4', using: :path
    mount ::API::Groups
  end
end
`,
      'lib/api/groups.rb': `
module API
  class Groups < ::API::Base
    resource :groups do
      get do
        # GET /api/v4/groups
      end
      get ':id' do
        # GET /api/v4/groups/:id
      end
    end
  end
end
`,
    });

    const routes = await scanGrape(dir, [], []);
    expect(routes.length).toBeGreaterThanOrEqual(2);
    expect(routes.some((r) => r.method === 'GET' && r.path === '/api/v4/groups')).toBe(true);
    expect(routes.some((r) => r.method === 'GET' && r.path === '/api/v4/groups/{id}')).toBe(true);
  });

  // ─── Mount chaining ─────────────────────────────────────────────

  it('resolves mount ::API::Foo to lib/api/foo.rb', async () => {
    const dir = makeGrapeProject({
      'lib/api/api.rb': `
module API
  class API < ::API::Base
    prefix :api
    version 'v4', using: :path
    mount ::API::Groups
    mount ::API::Projects
  end
end
`,
      'lib/api/groups.rb': `
module API
  class Groups < ::API::Base
    resource :groups do
      get do
        # GET /api/v4/groups
      end
    end
  end
end
`,
      'lib/api/projects.rb': `
module API
  class Projects < ::API::Base
    resource :projects do
      get do
        # GET /api/v4/projects
      end
    end
  end
end
`,
    });

    const routes = await scanGrape(dir, [], []);
    expect(routes.length).toBeGreaterThanOrEqual(2);
    expect(routes.some((r) => r.method === 'GET' && r.path === '/api/v4/groups')).toBe(true);
    expect(routes.some((r) => r.method === 'GET' && r.path === '/api/v4/projects')).toBe(true);
  });

  it('handles mount with nested namespace (e.g. ::API::Admin::Dictionary)', async () => {
    const dir = makeGrapeProject({
      'lib/api/api.rb': `
module API
  class API < ::API::Base
    prefix :api
    version 'v4', using: :path
    mount ::API::Admin::Dictionary
  end
end
`,
      'lib/api/admin/dictionary.rb': `
module API
  class Admin::Dictionary < ::API::Base
    namespace :admin do
      resource :dictionary do
        get do
          # GET /api/v4/admin/dictionary
        end
      end
    end
  end
end
`,
    });

    const routes = await scanGrape(dir, [], []);
    expect(routes.length).toBeGreaterThanOrEqual(1);
    expect(routes.some((r) => r.method === 'GET' && r.path === '/api/v4/admin/dictionary')).toBe(true);
  });

  // ─── Auth detection ─────────────────────────────────────────────

  it('detects auth from before do ... end block (multiline)', async () => {
    const dir = makeGrapeProject({
      'lib/api/groups.rb': `
module API
  class Groups < ::API::Base
    before do
      authenticate!
    end

    resource :groups do
      get do
        # should have auth
      end
    end
  end
end
`,
    });

    const routes = await scanGrape(dir, [], []);
    expect(routes).toHaveLength(1);
    expect(routes[0].hasAuth).toBe(true);
  });

  it('detects auth from before { ... } inline lambda', async () => {
    const dir = makeGrapeProject({
      'lib/api/groups.rb': `
module API
  class Groups < ::API::Base
    before { authenticate_non_get! }

    resource :groups do
      get do
        # should have auth (authenticate_non_get! detected)
      end
    end
  end
end
`,
    });

    const routes = await scanGrape(dir, [], []);
    expect(routes).toHaveLength(1);
    expect(routes[0].hasAuth).toBe(true);
  });

  it('detects auth from before do with authenticate! on same line', async () => {
    const dir = makeGrapeProject({
      'lib/api/groups.rb': `
module API
  class Groups < ::API::Base
    before do authenticate! end

    resource :groups do
      get do
        # should have auth
      end
    end
  end
end
`,
    });

    const routes = await scanGrape(dir, [], []);
    expect(routes).toHaveLength(1);
    expect(routes[0].hasAuth).toBe(true);
  });

  it('inherits auth from class-level before to nested routes', async () => {
    const dir = makeGrapeProject({
      'lib/api/groups.rb': `
module API
  class Groups < ::API::Base
    before do
      authenticate!
    end

    resource :groups do
      route_param :id do
        resource :members do
          get do
            # deeply nested — should still have auth
          end
        end
      end
    end
  end
end
`,
    });

    const routes = await scanGrape(dir, [], []);
    expect(routes).toHaveLength(1);
    expect(routes[0].hasAuth).toBe(true);
  });

  it('detects resource-level auth (before inside resource)', async () => {
    const dir = makeGrapeProject({
      'lib/api/groups.rb': `
module API
  class Groups < ::API::Base
    resource :groups do
      before do
        authenticate!
      end

      get do
        # has auth
      end
    end

    resource :public do
      get do
        # NO auth (different resource block)
      end
    end
  end
end
`,
    });

    const routes = await scanGrape(dir, [], []);
    expect(routes).toHaveLength(2);
    const groupsRoute = routes.find((r) => r.path === '/groups');
    const publicRoute = routes.find((r) => r.path === '/public');
    expect(groupsRoute?.hasAuth).toBe(true);
    expect(publicRoute?.hasAuth).toBe(false);
  });

  // ─── Skip blocks (helpers, params, desc) ────────────────────────

  it('skips helpers do ... end blocks (not routes)', async () => {
    const dir = makeGrapeProject({
      'lib/api/groups.rb': `
module API
  class Groups < ::API::Base
    helpers do
      def find_group!
        Group.find(params[:id])
      end

      def authenticate!
        unauthorized! unless current_user
      end
    end

    resource :groups do
      get do
        # route
      end
    end
  end
end
`,
    });

    const routes = await scanGrape(dir, [], []);
    // Should only detect the actual route, not the helper methods
    expect(routes).toHaveLength(1);
    expect(routes[0].method).toBe('GET');
    expect(routes[0].path).toBe('/groups');
  });

  it('skips params do ... end blocks (param validation, not routes)', async () => {
    const dir = makeGrapeProject({
      'lib/api/groups.rb': `
module API
  class Groups < ::API::Base
    resource :groups do
      params do
        requires :id, type: Integer
        optional :name, type: String
      end
      get ':id' do
        # route
      end
    end
  end
end
`,
    });

    const routes = await scanGrape(dir, [], []);
    expect(routes).toHaveLength(1);
    expect(routes[0].path).toBe('/groups/{id}');
  });

  it('skips desc blocks (documentation, not routes)', async () => {
    const dir = makeGrapeProject({
      'lib/api/groups.rb': `
module API
  class Groups < ::API::Base
    resource :groups do
      desc 'List all groups' do
        detail 'Returns all groups'
        success ::API::Entities::Group
        is_array true
      end
      get do
        # route
      end
    end
  end
end
`,
    });

    const routes = await scanGrape(dir, [], []);
    expect(routes).toHaveLength(1);
    expect(routes[0].method).toBe('GET');
    expect(routes[0].path).toBe('/groups');
  });

  it('skips route_setting and allow_access_with_scope statements', async () => {
    const dir = makeGrapeProject({
      'lib/api/groups.rb': `
module API
  class Groups < ::API::Base
    allow_access_with_scope :api
    resource :groups do
      route_setting :authorization, permissions: :read_group, boundary_type: :group
      get do
        # route
      end
    end
  end
end
`,
    });

    const routes = await scanGrape(dir, [], []);
    expect(routes).toHaveLength(1);
    expect(routes[0].method).toBe('GET');
    expect(routes[0].path).toBe('/groups');
  });

  // ─── Multiple versions ──────────────────────────────────────────

  it('handles multiple version blocks (v3 + v4)', async () => {
    const dir = makeGrapeProject({
      'lib/api/api.rb': `
module API
  class API < ::API::Base
    prefix :api

    version 'v3', using: :path do
      route :any, '*path' do
        error!('API V3 is no longer supported.', 410)
      end
    end

    version 'v4', using: :path
    mount ::API::Groups
  end
end
`,
      'lib/api/groups.rb': `
module API
  class Groups < ::API::Base
    resource :groups do
      get do
        # GET /api/v4/groups
      end
    end
  end
end
`,
    });

    const routes = await scanGrape(dir, [], []);
    // v3 has a catch-all (excluded), v4 has the groups route
    expect(routes.some((r) => r.method === 'GET' && r.path === '/api/v4/groups')).toBe(true);
  });

  // ─── Edge cases ─────────────────────────────────────────────────

  it('returns empty array when no lib/api/ directory exists', async () => {
    const dir = makeTmpDir();
    const routes = await scanGrape(dir, [], []);
    expect(routes).toEqual([]);
  });

  it('handles empty lib/api/ directory', async () => {
    const dir = makeGrapeProject({});
    const routes = await scanGrape(dir, [], []);
    expect(routes).toEqual([]);
  });

  it('handles malformed Ruby (missing end) without crashing', async () => {
    const dir = makeGrapeProject({
      'lib/api/groups.rb': `
module API
  class Groups < ::API::Base
    resource :groups do
      get do
        # missing end!
`,
    });

    const routes = await scanGrape(dir, [], []);
    // Should not crash — may return partial results or empty
    expect(Array.isArray(routes)).toBe(true);
  });

  it('handles route with wildcard path (*path)', async () => {
    const dir = makeGrapeProject({
      'lib/api/api.rb': `
module API
  class API < ::API::Base
    prefix :api
    version 'v3', using: :path do
      route :any, '*path' do
        error!('Deprecated', 410)
      end
    end
  end
end
`,
    });

    const routes = await scanGrape(dir, [], []);
    // Catch-all routes are excluded from output (like Express USE middleware)
    expect(routes).toHaveLength(0);
  });

  // ─── Determinism ────────────────────────────────────────────────

  it('produces deterministic output regardless of concurrency', async () => {
    const dir = makeGrapeProject({
      'lib/api/api.rb': `
module API
  class API < ::API::Base
    prefix :api
    version 'v4', using: :path
    mount ::API::Groups
    mount ::API::Projects
  end
end
`,
      'lib/api/groups.rb': `
module API
  class Groups < ::API::Base
    resource :groups do
      get do; end
      post do; end
    end
  end
end
`,
      'lib/api/projects.rb': `
module API
  class Projects < ::API::Base
    resource :projects do
      get do; end
      post do; end
    end
  end
end
`,
    });

    const routes1 = await scanGrape(dir, [], [], 1);
    const routes2 = await scanGrape(dir, [], [], 8);

    expect(routes1.length).toBe(routes2.length);
    for (let i = 0; i < routes1.length; i++) {
      expect(routes1[i].method).toBe(routes2[i].method);
      expect(routes1[i].path).toBe(routes2[i].path);
    }
  });
});

// ─── Grape auth detection unit tests ─────────────────────────────

describe('Grape auth detection', () => {
  it('detects authenticate! method', () => {
    expect(detectGrapeAuth('authenticate!')).toBe(true);
  });

  it('detects authenticate_non_get! method', () => {
    expect(detectGrapeAuth('authenticate_non_get!')).toBe(true);
  });

  it('detects doorkeeper_authorize! method', () => {
    expect(detectGrapeAuth('doorkeeper_authorize!')).toBe(true);
  });

  it('detects guard! method (GitLab APIGuard)', () => {
    expect(detectGrapeAuth('guard!')).toBe(true);
  });

  it('detects authorize! method (Pundit)', () => {
    expect(detectGrapeAuth('authorize!')).toBe(true);
  });

  it('returns false for non-auth content', () => {
    expect(detectGrapeAuth('set_current_organization')).toBe(false);
    expect(detectGrapeAuth('render json: {}')).toBe(false);
    expect(detectGrapeAuth('')).toBe(false);
  });

  it('detects auth in conditional expression', () => {
    expect(detectGrapeAuth('authenticate! unless current_user')).toBe(true);
    expect(detectGrapeAuth('authenticate_non_get! if request.post?')).toBe(true);
  });

  it('extracts before block content (inline lambda)', () => {
    expect(extractBeforeBlockContent('before { authenticate! }')).toBe(' authenticate! ');
  });

  it('extracts before block content (do on same line)', () => {
    expect(extractBeforeBlockContent('before do authenticate! end')).toBe('authenticate! end');
  });

  it('returns null for non-before lines', () => {
    expect(extractBeforeBlockContent('get do')).toBeNull();
    expect(extractBeforeBlockContent('resource :groups do')).toBeNull();
  });

  it('GRAPE_AUTH_METHODS includes all expected methods', () => {
    expect(GRAPE_AUTH_METHODS).toContain('authenticate!');
    expect(GRAPE_AUTH_METHODS).toContain('authenticate_non_get!');
    expect(GRAPE_AUTH_METHODS).toContain('authenticate_user!');
    expect(GRAPE_AUTH_METHODS).toContain('doorkeeper_authorize!');
    expect(GRAPE_AUTH_METHODS).toContain('guard!');
    expect(GRAPE_AUTH_METHODS).toContain('authorize!');
  });
});
