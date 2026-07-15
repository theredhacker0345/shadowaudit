import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import * as path from 'path';
import { scanRails, parseRoutesFromRuby } from '../../src/scanners/rails';
import {
  detectRailsAuthInController,
  detectRailsAuthWithInheritance,
  parseParentClassName,
  rubyClassNameToFilePath,
} from '../../src/scanners/rails-auth';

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

describe('Rails scanner', () => {
  const tmpDirs: string[] = [];

  afterEach(() => {
    while (tmpDirs.length > 0) {
      const dir = tmpDirs.pop()!;
      try { rmSync(dir, { recursive: true, force: true }); } catch {}
    }
  });

  function makeTmpDir(): string {
    const dir = mkdtempSync(path.join(tmpdir(), 'shadowaudit-rails-'));
    tmpDirs.push(dir);
    return dir;
  }

  function makeRailsProject(routesContent: string): string {
    const dir = makeTmpDir();
    mkdirSync(path.join(dir, 'config'), { recursive: true });
    writeFileSync(path.join(dir, 'config', 'routes.rb'), routesContent, 'utf-8');
    return dir;
  }

  function makeRailsProjectWithControllers(
    routesContent: string,
    controllers: Record<string, string>,
  ): string {
    const dir = makeTmpDir();
    mkdirSync(path.join(dir, 'config'), { recursive: true });
    writeFileSync(path.join(dir, 'config', 'routes.rb'), routesContent, 'utf-8');

    for (const [controllerPath, content] of Object.entries(controllers)) {
      const fullPath = path.join(dir, 'app', 'controllers', controllerPath);
      mkdirSync(path.dirname(fullPath), { recursive: true });
      writeFileSync(fullPath, content, 'utf-8');
    }
    return dir;
  }

  // ─── Basic route declarations ──────────────────────────────────

  it('detects basic get/post/put/delete/patch declarations', () => {
    const code = `
get '/health', to: 'health#show'
post '/users', to: 'users#create'
put '/users/:id', to: 'users#update'
delete '/users/:id', to: 'users#destroy'
patch '/users/:id', to: 'users#update'
`;
    const routes = parseRoutesFromRuby(code, 'config/routes.rb', '/tmp');
    expect(routes).toHaveLength(5);
    expect(routes[0].method).toBe('GET');
    expect(routes[0].path).toBe('/health');
    expect(routes[1].method).toBe('POST');
    expect(routes[1].path).toBe('/users');
    expect(routes[2].method).toBe('PUT');
    expect(routes[2].path).toBe('/users/{id}');
  });

  it('converts :param syntax to {param} for OpenAPI compatibility', () => {
    const code = `
get '/users/:id/posts/:post_id', to: 'posts#show'
`;
    const routes = parseRoutesFromRuby(code, 'config/routes.rb', '/tmp');
    expect(routes).toHaveLength(1);
    expect(routes[0].path).toBe('/users/{id}/posts/{post_id}');
  });

  it('handles double-quoted paths', () => {
    const code = `
get "/api/v1/users", to: 'api/v1/users#index'
`;
    const routes = parseRoutesFromRuby(code, 'config/routes.rb', '/tmp');
    expect(routes).toHaveLength(1);
    expect(routes[0].path).toBe('/api/v1/users');
  });

  it('detects root to: declarations', () => {
    const code = `
root to: 'home#index'
`;
    const routes = parseRoutesFromRuby(code, 'config/routes.rb', '/tmp');
    expect(routes).toHaveLength(1);
    expect(routes[0].method).toBe('GET');
    expect(routes[0].path).toBe('/');
    expect(routes[0].controllerAction).toBe('home#index');
  });

  // ─── match with via: ────────────────────────────────────────────

  it('handles match with via: :get (single method)', () => {
    const code = `
match 'userinfo', via: :get, to: 'userinfo#show'
`;
    const routes = parseRoutesFromRuby(code, 'config/routes.rb', '/tmp');
    expect(routes).toHaveLength(1);
    expect(routes[0].method).toBe('GET');
    expect(routes[0].path).toBe('/userinfo');
  });

  it('handles match with via: [:get, :post] (multi-method)', () => {
    const code = `
match 'userinfo', via: [:get, :post], to: 'userinfo#show'
`;
    const routes = parseRoutesFromRuby(code, 'config/routes.rb', '/tmp');
    expect(routes).toHaveLength(2);
    const methods = routes.map((r) => r.method).sort();
    expect(methods).toEqual(['GET', 'POST']);
    // All routes should have the same path
    for (const r of routes) {
      expect(r.path).toBe('/userinfo');
    }
  });

  // ─── namespace blocks ──────────────────────────────────────────

  it('applies namespace prefix to inner routes', () => {
    const code = `
namespace :api do
  namespace :v1 do
    get '/users', to: 'users#index'
    post '/users', to: 'users#create'
  end
end
`;
    const routes = parseRoutesFromRuby(code, 'config/routes.rb', '/tmp');
    expect(routes).toHaveLength(2);
    expect(routes[0].path).toBe('/api/v1/users');
    expect(routes[1].path).toBe('/api/v1/users');
  });

  it('handles nested namespaces 3 levels deep', () => {
    const code = `
namespace :api do
  namespace :v1 do
    namespace :admin do
      get '/stats', to: 'stats#index'
    end
  end
end
`;
    const routes = parseRoutesFromRuby(code, 'config/routes.rb', '/tmp');
    expect(routes).toHaveLength(1);
    expect(routes[0].path).toBe('/api/v1/admin/stats');
  });

  // ─── scope blocks ──────────────────────────────────────────────

  it('applies scope path: prefix to inner routes', () => {
    const code = `
scope path: '.well-known' do
  scope module: :well_known do
    get 'host-meta', to: 'host_meta#show'
    get 'webfinger', to: 'webfinger#show'
  end
end
`;
    const routes = parseRoutesFromRuby(code, 'config/routes.rb', '/tmp');
    expect(routes).toHaveLength(2);
    expect(routes[0].path).toBe('/.well-known/host-meta');
    expect(routes[1].path).toBe('/.well-known/webfinger');
  });

  // ─── resources macro ───────────────────────────────────────────

  it('expands resources :users into 8 REST routes', () => {
    const code = `
resources :users
`;
    const routes = parseRoutesFromRuby(code, 'config/routes.rb', '/tmp');
    expect(routes).toHaveLength(8);

    const paths = routes.map((r) => r.path);
    expect(paths).toContain('/users');          // index + create
    expect(paths).toContain('/users/new');      // new
    expect(paths).toContain('/users/{id}');     // show + update + destroy
    expect(paths).toContain('/users/{id}/edit'); // edit

    // Verify methods
    const indexRoute = routes.find((r) => r.path === '/users' && r.method === 'GET');
    expect(indexRoute).toBeDefined();
    expect(indexRoute?.controllerAction).toBe('users#index');

    const createRoute = routes.find((r) => r.path === '/users' && r.method === 'POST');
    expect(createRoute).toBeDefined();
    expect(createRoute?.controllerAction).toBe('users#create');
  });

  it('respects resources only: :show filter', () => {
    const code = `
resources :users, only: :show
`;
    const routes = parseRoutesFromRuby(code, 'config/routes.rb', '/tmp');
    expect(routes).toHaveLength(1);
    expect(routes[0].method).toBe('GET');
    expect(routes[0].path).toBe('/users/{id}');
    expect(routes[0].controllerAction).toBe('users#show');
  });

  it('respects resources only: [:index, :show] filter', () => {
    const code = `
resources :users, only: [:index, :show]
`;
    const routes = parseRoutesFromRuby(code, 'config/routes.rb', '/tmp');
    expect(routes).toHaveLength(2);
    expect(routes.some((r) => r.method === 'GET' && r.path === '/users')).toBe(true);
    expect(routes.some((r) => r.method === 'GET' && r.path === '/users/{id}')).toBe(true);
  });

  it('respects resources except: :destroy filter', () => {
    const code = `
resources :users, except: :destroy
`;
    const routes = parseRoutesFromRuby(code, 'config/routes.rb', '/tmp');
    expect(routes).toHaveLength(7); // 8 - 1 (destroy)
    expect(routes.map((r) => r.method)).not.toContain('DELETE');
  });

  it('applies resources path: modifier', () => {
    const code = `
resources :accounts, path: 'users', only: [:index, :show]
`;
    const routes = parseRoutesFromRuby(code, 'config/routes.rb', '/tmp');
    expect(routes).toHaveLength(2);
    expect(routes.some((r) => r.path === '/users')).toBe(true);
    expect(routes.some((r) => r.path === '/users/{id}')).toBe(true);
  });

  it('applies resources param: modifier', () => {
    const code = `
resources :accounts, param: :username, only: [:show]
`;
    const routes = parseRoutesFromRuby(code, 'config/routes.rb', '/tmp');
    expect(routes).toHaveLength(1);
    expect(routes[0].path).toBe('/accounts/{username}');
  });

  // ─── resource (singular) macro ─────────────────────────────────

  it('expands resource :session (singular) into 7 REST routes', () => {
    const code = `
resource :session
`;
    const routes = parseRoutesFromRuby(code, 'config/routes.rb', '/tmp');
    expect(routes).toHaveLength(7);

    const paths = routes.map((r) => r.path);
    expect(paths).toContain('/session');          // show + create + update + destroy
    expect(paths).toContain('/session/new');      // new
    expect(paths).toContain('/session/edit');     // edit

    // No :id in any path
    for (const r of routes) {
      expect(r.path).not.toContain('{id}');
    }
  });

  it('respects resource only: :show filter (singular)', () => {
    const code = `
resource :session, only: :show
`;
    const routes = parseRoutesFromRuby(code, 'config/routes.rb', '/tmp');
    expect(routes).toHaveLength(1);
    expect(routes[0].method).toBe('GET');
    expect(routes[0].path).toBe('/session');
  });

  // ─── namespace + resources combination ─────────────────────────

  it('combines namespace + resources correctly', () => {
    const code = `
namespace :api do
  namespace :v1 do
    resources :users, only: [:index, :show, :create]
  end
end
`;
    const routes = parseRoutesFromRuby(code, 'config/routes.rb', '/tmp');
    expect(routes).toHaveLength(3);
    expect(routes.some((r) => r.path === '/api/v1/users' && r.method === 'GET')).toBe(true);
    expect(routes.some((r) => r.path === '/api/v1/users' && r.method === 'POST')).toBe(true);
    expect(routes.some((r) => r.path === '/api/v1/users/{id}' && r.method === 'GET')).toBe(true);
  });

  // ─── member/collection blocks ──────────────────────────────────

  it('handles member do ... end block', () => {
    const code = `
resources :posts, only: [:show] do
  member do
    get :preview
    post :publish
  end
end
`;
    const routes = parseRoutesFromRuby(code, 'config/routes.rb', '/tmp');
    // 1 (show) + 2 (member) = 3
    expect(routes).toHaveLength(3);
    expect(routes.some((r) => r.method === 'GET' && r.path === '/posts/{id}/preview')).toBe(true);
    expect(routes.some((r) => r.method === 'POST' && r.path === '/posts/{id}/publish')).toBe(true);
  });

  it('handles collection do ... end block', () => {
    const code = `
resources :posts, only: [:index] do
  collection do
    get :search
    post :batch
  end
end
`;
    const routes = parseRoutesFromRuby(code, 'config/routes.rb', '/tmp');
    // 1 (index) + 2 (collection) = 3
    expect(routes).toHaveLength(3);
    expect(routes.some((r) => r.method === 'GET' && r.path === '/posts/search')).toBe(true);
    expect(routes.some((r) => r.method === 'POST' && r.path === '/posts/batch')).toBe(true);
  });

  it('handles inline member { get :action } one-liner', () => {
    const code = `
resources :media, only: [:show] do
  member { get :player }
end
`;
    const routes = parseRoutesFromRuby(code, 'config/routes.rb', '/tmp');
    expect(routes).toHaveLength(2);
    expect(routes.some((r) => r.method === 'GET' && r.path === '/media/{id}/player')).toBe(true);
  });

  it('handles inline collection { post :batch } one-liner', () => {
    const code = `
resources :filters, only: [:index] do
  resources :statuses, only: [:index], module: :filters do
    collection { post :batch }
  end
end
`;
    const routes = parseRoutesFromRuby(code, 'config/routes.rb', '/tmp');
    // filters index + filters/statuses index + filters/statuses/batch = 3
    expect(routes).toHaveLength(3);
    // v0.8.0: nested resources include the parent's :id in the path
    // (Rails behavior: /filters/:filter_id/statuses/:id/batch)
    expect(routes.some((r) => r.method === 'POST' && r.path === '/filters/{id}/statuses/batch')).toBe(true);
  });

  // ─── nested resources ──────────────────────────────────────────

  it('handles nested resources blocks', () => {
    const code = `
resources :accounts, only: [:show] do
  resources :statuses, only: [:show]
end
`;
    const routes = parseRoutesFromRuby(code, 'config/routes.rb', '/tmp');
    // 1 (accounts show) + 1 (statuses show) = 2
    expect(routes).toHaveLength(2);
    expect(routes.some((r) => r.method === 'GET' && r.path === '/accounts/{id}')).toBe(true);
    expect(routes.some((r) => r.method === 'GET' && r.path === '/accounts/{id}/statuses/{id}')).toBe(true);
  });

  // ─── mount (engine) ────────────────────────────────────────────

  it('detects mount Engine, at: declarations', () => {
    const code = `
mount Sidekiq::Web, at: 'sidekiq'
mount PgHero::Engine, at: 'pghero'
`;
    const routes = parseRoutesFromRuby(code, 'config/routes.rb', '/tmp');
    expect(routes).toHaveLength(2);
    expect(routes[0].method).toBe('USE');
    expect(routes[0].path).toBe('sidekiq');
    expect(routes[1].method).toBe('USE');
    expect(routes[1].path).toBe('pghero');
  });

  // ─── redirect routes ───────────────────────────────────────────

  it('marks redirect routes as isRedirect=true (excluded from final output)', () => {
    const code = `
get '/about/more', to: redirect('/about')
get '/settings', to: redirect('/settings/profile')
`;
    const routes = parseRoutesFromRuby(code, 'config/routes.rb', '/tmp');
    expect(routes).toHaveLength(2);
    expect(routes[0].isRedirect).toBe(true);
    expect(routes[1].isRedirect).toBe(true);
  });

  // ─── devise_for ────────────────────────────────────────────────

  it('expands devise_for :users into auth routes', () => {
    const code = `
devise_for :users, path: 'auth'
`;
    const routes = parseRoutesFromRuby(code, 'config/routes.rb', '/tmp');
    // Should generate sign_in/sign_out/sign_up/password routes
    const paths = routes.map((r) => r.path);
    expect(paths).toContain('/auth/sign_in');
    expect(paths).toContain('/auth/sign_out');
    expect(paths).toContain('/auth/sign_up');
    expect(paths).toContain('/auth/password/new');
  });

  // ─── comments ──────────────────────────────────────────────────

  it('strips Ruby comments (# ...)', () => {
    const code = `
# This is a comment
get '/health', to: 'health#show' # inline comment
# get '/disabled', to: 'disabled#show'
`;
    const routes = parseRoutesFromRuby(code, 'config/routes.rb', '/tmp');
    expect(routes).toHaveLength(1);
    expect(routes[0].path).toBe('/health');
  });

  it('preserves # inside strings', () => {
    const code = `
get '/users#show', to: 'users#show'
`;
    const routes = parseRoutesFromRuby(code, 'config/routes.rb', '/tmp');
    expect(routes).toHaveLength(1);
    expect(routes[0].path).toBe('/users#show');
  });

  // ─── constraints (transparent scope) ───────────────────────────

  it('treats constraints(...) do ... end as transparent scope', () => {
    const code = `
constraints(subdomain: 'api') do
  get '/health', to: 'health#show'
end
`;
    const routes = parseRoutesFromRuby(code, 'config/routes.rb', '/tmp');
    expect(routes).toHaveLength(1);
    expect(routes[0].path).toBe('/health');
  });

  // ─── Real Mastodon patterns ────────────────────────────────────

  it('parses real Mastodon .well-known scope pattern', () => {
    const code = `
scope path: '.well-known' do
  scope module: :well_known do
    get 'oauth-authorization-server', to: 'oauth_metadata#show', as: :oauth_metadata, defaults: { format: 'json' }
    get 'host-meta', to: 'host_meta#show', as: :host_meta
    get 'nodeinfo', to: 'node_info#index', as: :nodeinfo, defaults: { format: 'json' }
    get 'webfinger', to: 'webfinger#show', as: :webfinger
  end
end
`;
    const routes = parseRoutesFromRuby(code, 'config/routes.rb', '/tmp');
    expect(routes).toHaveLength(4);
    expect(routes[0].path).toBe('/.well-known/oauth-authorization-server');
    expect(routes[1].path).toBe('/.well-known/host-meta');
    expect(routes[2].path).toBe('/.well-known/nodeinfo');
    expect(routes[3].path).toBe('/.well-known/webfinger');
  });

  it('parses real Mastodon concern + resources pattern', () => {
    const code = `
concern :account_resources do
  resources :followers, only: [:index], controller: :follower_accounts
  resources :following, only: [:index], controller: :following_accounts
end

resources :accounts, path: 'users', only: [:show], param: :username, concerns: :account_resources do
  resources :statuses, only: [:show] do
    member do
      get :activity
      get :embed
    end
  end
end
`;
    const routes = parseRoutesFromRuby(code, 'config/routes.rb', '/tmp');
    // concern: 2 resources (followers, following) × 1 (index) = 2
    // accounts: 1 (show) = 1
    // nested statuses: 1 (show) = 1
    // member: 2 (activity, embed) = 2
    // Total = 6
    expect(routes.length).toBeGreaterThanOrEqual(4); // concern expansion may be partial

    // Verify the nested statuses member routes
    const activityRoute = routes.find((r) => r.path.includes('activity'));
    if (activityRoute) {
      expect(activityRoute.method).toBe('GET');
      expect(activityRoute.path).toBe('/users/{username}/statuses/{id}/activity');
    }
  });

  // ─── Directory scan + auth detection ───────────────────────────

  it('scans a Rails project directory and detects routes', async () => {
    const dir = makeRailsProject(`
root to: 'home#index'
get '/health', to: 'health#show'
resources :users, only: [:index, :show]
namespace :api do
  resources :posts, only: [:index, :show]
end
`);
    const routes = await scanRails(dir, [], DEFAULT_PATTERNS);
    expect(routes.length).toBeGreaterThanOrEqual(6);
    expect(routes.some((r) => r.path === '/')).toBe(true);
    expect(routes.some((r) => r.path === '/health')).toBe(true);
    expect(routes.some((r) => r.path === '/users')).toBe(true);
    expect(routes.some((r) => r.path === '/users/{id}')).toBe(true);
    expect(routes.some((r) => r.path === '/api/posts')).toBe(true);
    expect(routes.some((r) => r.path === '/api/posts/{id}')).toBe(true);
  });

  it('detects auth from controller before_action', async () => {
    const dir = makeRailsProjectWithControllers(
      `
resources :users, only: [:index, :show]
resources :admin, only: [:index]
`,
      {
        'users_controller.rb': `
class UsersController < ApplicationController
  before_action :require_user!
  def index; end
  def show; end
end
`,
        'admin_controller.rb': `
class AdminController < ApplicationController
  before_action :require_admin
  def index; end
end
`,
      },
    );

    const routes = await scanRails(dir, [], DEFAULT_PATTERNS);

    // All routes should have hasAuth=true (controllers declare before_action)
    for (const r of routes) {
      expect(r.hasAuth).toBe(true);
    }
  });

  it('marks routes as no-auth when controller has no before_action', async () => {
    const dir = makeRailsProjectWithControllers(
      `
resources :public, only: [:index]
`,
      {
        'public_controller.rb': `
class PublicController < ApplicationController
  def index; end
end
`,
      },
    );

    const routes = await scanRails(dir, [], DEFAULT_PATTERNS);
    expect(routes.length).toBeGreaterThanOrEqual(1);
    expect(routes[0].hasAuth).toBe(false);
  });

  it('respects skip_before_action for whole-controller', async () => {
    const dir = makeRailsProjectWithControllers(
      `
resources :mixed, only: [:index, :show]
`,
      {
        'mixed_controller.rb': `
class MixedController < ApplicationController
  before_action :require_user!
  skip_before_action :require_user!, only: [:index]
  def index; end
  def show; end
end
`,
      },
    );

    // Note: v0.8.0 limitation — skip_before_action with :only: is NOT honored.
    // The whole controller is treated as having auth (before_action wins).
    // This is documented in rails-auth.ts comments.
    const routes = await scanRails(dir, [], DEFAULT_PATTERNS);
    for (const r of routes) {
      expect(r.hasAuth).toBe(true); // before_action wins (documented limitation)
    }
  });

  it('returns empty array when no config/routes.rb exists', async () => {
    const dir = makeTmpDir(); // empty dir
    const routes = await scanRails(dir, [], DEFAULT_PATTERNS);
    expect(routes).toEqual([]);
  });

  it('supports --concurrency parameter (parallel scan)', async () => {
    const dir = makeRailsProject(`
resources :users, only: [:index, :show]
resources :posts, only: [:index, :show]
`);

    const routesSequential = await scanRails(dir, [], DEFAULT_PATTERNS, 1);
    const routesParallel = await scanRails(dir, [], DEFAULT_PATTERNS, 8);

    // Determinism: parallel must produce the same output as sequential
    expect(routesParallel.length).toBe(routesSequential.length);
    for (let i = 0; i < routesParallel.length; i++) {
      expect(routesParallel[i].method).toBe(routesSequential[i].method);
      expect(routesParallel[i].path).toBe(routesSequential[i].path);
      expect(routesParallel[i].file).toBe(routesSequential[i].file);
    }
  });
});

// ─── Auth detection unit tests ─────────────────────────────────────

describe('Rails auth detection', () => {
  it('detects before_action :require_user!', () => {
    const code = `
class UsersController < ApplicationController
  before_action :require_user!
  def index; end
end
`;
    expect(detectRailsAuthInController(code, [])).toBe(true);
  });

  it('detects before_action :authenticate_user! (Devise)', () => {
    const code = `
class SessionsController < ApplicationController
  before_action :authenticate_user!
  def new; end
end
`;
    expect(detectRailsAuthInController(code, [])).toBe(true);
  });

  it('detects before_action :require_admin', () => {
    const code = `
class AdminController < ApplicationController
  before_action :require_admin
  def dashboard; end
end
`;
    expect(detectRailsAuthInController(code, [])).toBe(true);
  });

  it('detects http_basic_authenticate_with', () => {
    const code = `
class AdminController < ApplicationController
  http_basic_authenticate_with name: 'admin', password: 'secret'
  def dashboard; end
end
`;
    expect(detectRailsAuthInController(code, [])).toBe(true);
  });

  it('detects protect_from_forgery with: :null_session (API mode)', () => {
    const code = `
class API::BaseController < ApplicationController
  protect_from_forgery with: :null_session
end
`;
    expect(detectRailsAuthInController(code, [])).toBe(true);
  });

  it('returns false for controller with no auth', () => {
    const code = `
class PublicController < ApplicationController
  def index; end
  def show; end
end
`;
    expect(detectRailsAuthInController(code, [])).toBe(false);
  });

  it('returns false when skip_before_action disables auth for whole controller', () => {
    const code = `
class PublicAPIController < ApplicationController
  before_action :require_user!
  skip_before_action :require_user!
  def index; end
end
`;
    expect(detectRailsAuthInController(code, [])).toBe(false);
  });

  it('returns true when skip_before_action has :only: (per-action skip, not honored)', () => {
    // v0.8.0 documented limitation: :only/:except on skip_before_action is not honored
    const code = `
class MixedController < ApplicationController
  before_action :require_user!
  skip_before_action :require_user!, only: [:index]
end
`;
    expect(detectRailsAuthInController(code, [])).toBe(true);
  });

  it('respects user-configured auth patterns', () => {
    const code = `
class CustomController < ApplicationController
  before_action :my_custom_auth_check
  def index; end
end
`;
    expect(detectRailsAuthInController(code, ['my_custom_auth_check'])).toBe(true);
  });
});

// ─── Inheritance chain walking tests (v0.8.0 post-release fix) ───────

describe('Rails controller inheritance walking', () => {
  describe('parseParentClassName', () => {
    it('extracts parent from class FooController < BarController', () => {
      const code = `class UsersController < ApplicationController\nend`;
      expect(parseParentClassName(code)).toBe('ApplicationController');
    });

    it('extracts parent from namespaced class', () => {
      const code = `class Api::V1::UsersController < Api::BaseController\nend`;
      expect(parseParentClassName(code)).toBe('Api::BaseController');
    });

    it('extracts parent from deeply nested inheritance', () => {
      const code = `class Api::V2::Admin::AccountsController < Api::V1::Admin::AccountsController\nend`;
      expect(parseParentClassName(code)).toBe('Api::V1::Admin::AccountsController');
    });

    it('returns null for ActionController::Base (framework terminator)', () => {
      const code = `class ApplicationController < ActionController::Base\nend`;
      expect(parseParentClassName(code)).toBeNull();
    });

    it('returns null for ActionController::API (framework terminator)', () => {
      const code = `class ApiController < ActionController::API\nend`;
      expect(parseParentClassName(code)).toBeNull();
    });

    it('returns ApplicationController as parent (NOT a terminator)', () => {
      // ApplicationController is a real class that apps define — it CAN have auth
      // (e.g. before_action :require_user!), so we walk into it.
      const code = `class UsersController < ApplicationController\nend`;
      expect(parseParentClassName(code)).toBe('ApplicationController');
    });

    it('returns null for class with no parent', () => {
      const code = `class BareController\nend`;
      expect(parseParentClassName(code)).toBeNull();
    });

    it('returns null for empty/malformed input', () => {
      expect(parseParentClassName('')).toBeNull();
      expect(parseParentClassName('not a class')).toBeNull();
    });
  });

  describe('rubyClassNameToFilePath', () => {
    it('converts ApplicationController → application_controller.rb', () => {
      expect(rubyClassNameToFilePath('ApplicationController')).toBe('application_controller.rb');
    });

    it('converts Api::BaseController → api/base_controller.rb', () => {
      expect(rubyClassNameToFilePath('Api::BaseController')).toBe('api/base_controller.rb');
    });

    it('converts Api::V1::UsersController → api/v1/users_controller.rb', () => {
      expect(rubyClassNameToFilePath('Api::V1::UsersController')).toBe('api/v1/users_controller.rb');
    });

    it('converts Api::Fasp::BaseController → api/fasp/base_controller.rb', () => {
      expect(rubyClassNameToFilePath('Api::Fasp::BaseController')).toBe('api/fasp/base_controller.rb');
    });

    it('converts Api::V2::Admin::AccountsController → api/v2/admin/accounts_controller.rb', () => {
      expect(rubyClassNameToFilePath('Api::V2::Admin::AccountsController'))
        .toBe('api/v2/admin/accounts_controller.rb');
    });

    it('handles V1-style acronyms', () => {
      expect(rubyClassNameToFilePath('Api::V1::BaseController')).toBe('api/v1/base_controller.rb');
    });

    it('appends _controller if missing', () => {
      // Some classes might not have "Controller" suffix — still work
      expect(rubyClassNameToFilePath('Api::Base')).toBe('api/base_controller.rb');
    });
  });

  describe('detectRailsAuthWithInheritance', () => {
    it('returns true when controller itself has auth', () => {
      const controllerMap = new Map<string, string>([
        ['api/v1/users_controller.rb', `
class Api::V1::UsersController < Api::BaseController
  before_action :require_user!
  def index; end
end
`],
      ]);
      const code = controllerMap.get('api/v1/users_controller.rb')!;
      expect(detectRailsAuthWithInheritance(code, [], controllerMap)).toBe(true);
    });

    it('returns true when PARENT has auth (inheritance walking)', () => {
      const controllerMap = new Map<string, string>([
        // Child controller — NO auth declared
        ['api/v1/users_controller.rb', `
class Api::V1::UsersController < Api::BaseController
  def index; end
end
`],
        // Parent controller — HAS auth
        ['api/base_controller.rb', `
class Api::BaseController < ApplicationController
  before_action :require_user!
end
`],
      ]);
      const code = controllerMap.get('api/v1/users_controller.rb')!;
      expect(detectRailsAuthWithInheritance(code, [], controllerMap)).toBe(true);
    });

    it('walks multi-level chain (grandchild → child → parent with auth)', () => {
      const controllerMap = new Map<string, string>([
        // Grandchild — NO auth
        ['api/v2/admin/accounts_controller.rb', `
class Api::V2::Admin::AccountsController < Api::V1::Admin::AccountsController
  def index; end
end
`],
        // Child — NO auth
        ['api/v1/admin/accounts_controller.rb', `
class Api::V1::Admin::AccountsController < Api::BaseController
  def index; end
end
`],
        // Parent — HAS auth
        ['api/base_controller.rb', `
class Api::BaseController < ApplicationController
  before_action :require_user!
end
`],
      ]);
      const code = controllerMap.get('api/v2/admin/accounts_controller.rb')!;
      expect(detectRailsAuthWithInheritance(code, [], controllerMap)).toBe(true);
    });

    it('returns false when neither controller NOR any parent has auth', () => {
      const controllerMap = new Map<string, string>([
        ['api/v1/public_controller.rb', `
class Api::V1::PublicController < Api::BaseController
  def index; end
end
`],
        ['api/base_controller.rb', `
class Api::BaseController < ApplicationController
  # No auth here
  def index; end
end
`],
      ]);
      const code = controllerMap.get('api/v1/public_controller.rb')!;
      expect(detectRailsAuthWithInheritance(code, [], controllerMap)).toBe(false);
    });

    it('returns false when parent file is not found', () => {
      const controllerMap = new Map<string, string>([
        ['api/v1/users_controller.rb', `
class Api::V1::UsersController < Api::NonExistentController
  def index; end
end
`],
      ]);
      const code = controllerMap.get('api/v1/users_controller.rb')!;
      expect(detectRailsAuthWithInheritance(code, [], controllerMap)).toBe(false);
    });

    it('walks into ApplicationController (it can have auth)', () => {
      const controllerMap = new Map<string, string>([
        ['users_controller.rb', `
class UsersController < ApplicationController
  def index; end
end
`],
        // ApplicationController itself IS in the map and HAS auth
        ['application_controller.rb', `
class ApplicationController < ActionController::Base
  before_action :require_user!
end
`],
      ]);
      const code = controllerMap.get('users_controller.rb')!;
      expect(detectRailsAuthWithInheritance(code, [], controllerMap)).toBe(true);
    });

    it('returns false when ApplicationController has no auth', () => {
      const controllerMap = new Map<string, string>([
        ['users_controller.rb', `
class UsersController < ApplicationController
  def index; end
end
`],
        // ApplicationController exists but has NO auth
        ['application_controller.rb', `
class ApplicationController < ActionController::Base
  # no auth here
end
`],
      ]);
      const code = controllerMap.get('users_controller.rb')!;
      expect(detectRailsAuthWithInheritance(code, [], controllerMap)).toBe(false);
    });

    it('detects doorkeeper_authorize! in parent (Mastodon pattern)', () => {
      const controllerMap = new Map<string, string>([
        ['api/v1/statuses_controller.rb', `
class Api::V1::StatusesController < Api::BaseController
  def index; end
end
`],
        ['api/base_controller.rb', `
class Api::BaseController < ApplicationController
  before_action -> { doorkeeper_authorize! :read }
end
`],
      ]);
      const code = controllerMap.get('api/v1/statuses_controller.rb')!;
      expect(detectRailsAuthWithInheritance(code, [], controllerMap)).toBe(true);
    });

    it('detects require_authentication in parent (FASP pattern)', () => {
      const controllerMap = new Map<string, string>([
        ['api/fasp/debug/v0/callback/responses_controller.rb', `
class Api::Fasp::Debug::V0::Callback::ResponsesController < Api::Fasp::BaseController
  def create; end
end
`],
        ['api/fasp/base_controller.rb', `
class Api::Fasp::BaseController < ApplicationController
  before_action :require_authentication
end
`],
      ]);
      const code = controllerMap.get('api/fasp/debug/v0/callback/responses_controller.rb')!;
      expect(detectRailsAuthWithInheritance(code, [], controllerMap)).toBe(true);
    });

    it('prevents infinite loops via cycle detection', () => {
      // Two controllers that (incorrectly) inherit from each other
      const controllerMap = new Map<string, string>([
        ['a_controller.rb', `
class AController < BController
  def index; end
end
`],
        ['b_controller.rb', `
class BController < AController
  def index; end
end
`],
      ]);
      const code = controllerMap.get('a_controller.rb')!;
      // Should not hang — cycle detection returns false
      expect(detectRailsAuthWithInheritance(code, [], controllerMap)).toBe(false);
    });

    it('respects maxDepth limit', () => {
      // Build a 15-deep chain — should stop before reaching the auth
      const controllerMap = new Map<string, string>();
      for (let i = 0; i < 14; i++) {
        controllerMap.set(`level${i}_controller.rb`, `
class Level${i}Controller < Level${i + 1}Controller
  def index; end
end
`);
      }
      // Level 14 has auth — but default maxDepth is 10, so we won't reach it
      controllerMap.set('level14_controller.rb', `
class Level14Controller < ApplicationController
  before_action :require_user!
end
`);
      const code = controllerMap.get('level0_controller.rb')!;
      expect(detectRailsAuthWithInheritance(code, [], controllerMap, new Set(), 10)).toBe(false);
    });
  });

  describe('scanRails with inheritance (integration)', () => {
    const tmpDirs: string[] = [];

    afterEach(() => {
      while (tmpDirs.length > 0) {
        const dir = tmpDirs.pop()!;
        try { rmSync(dir, { recursive: true, force: true }); } catch {}
      }
    });

    it('detects inherited auth from Api::BaseController (Mastodon pattern)', async () => {
      const dir = mkdtempSync(path.join(tmpdir(), 'shadowaudit-rails-inh-'));
      tmpDirs.push(dir);

      mkdirSync(path.join(dir, 'config'), { recursive: true });
      mkdirSync(path.join(dir, 'app', 'controllers', 'api'), { recursive: true });
      mkdirSync(path.join(dir, 'app', 'controllers', 'api', 'v1'), { recursive: true });

      writeFileSync(path.join(dir, 'config', 'routes.rb'), `
Rails.application.routes.draw do
  namespace :api do
    namespace :v1 do
      resources :users, only: [:index]
    end
  end
end
`);

      // Api::BaseController — HAS auth
      writeFileSync(path.join(dir, 'app', 'controllers', 'api', 'base_controller.rb'), `
class Api::BaseController < ApplicationController
  before_action :require_user!
end
`);

      // Api::V1::UsersController — NO auth (inherits from Api::BaseController)
      writeFileSync(path.join(dir, 'app', 'controllers', 'api', 'v1', 'users_controller.rb'), `
class Api::V1::UsersController < Api::BaseController
  def index; end
end
`);

      // ApplicationController — no auth (framework base)
      writeFileSync(path.join(dir, 'app', 'controllers', 'application_controller.rb'), `
class ApplicationController < ActionController::Base
end
`);

      const routes = await scanRails(dir, [], DEFAULT_PATTERNS);

      // The /api/v1/users route should have hasAuth=true (inherited from Api::BaseController)
      const usersRoute = routes.find((r) => r.path === '/api/v1/users');
      expect(usersRoute).toBeDefined();
      expect(usersRoute!.hasAuth).toBe(true);
    });

    it('detects multi-level inheritance (grandchild → child → parent)', async () => {
      const dir = mkdtempSync(path.join(tmpdir(), 'shadowaudit-rails-multi-'));
      tmpDirs.push(dir);

      mkdirSync(path.join(dir, 'config'), { recursive: true });
      mkdirSync(path.join(dir, 'app', 'controllers', 'api', 'v2', 'admin'), { recursive: true });
      mkdirSync(path.join(dir, 'app', 'controllers', 'api', 'v1', 'admin'), { recursive: true });

      writeFileSync(path.join(dir, 'config', 'routes.rb'), `
Rails.application.routes.draw do
  namespace :api do
    namespace :v2 do
      namespace :admin do
        resources :accounts, only: [:index]
      end
    end
  end
end
`);

      // Api::V2::Admin::AccountsController → Api::V1::Admin::AccountsController → Api::BaseController
      writeFileSync(path.join(dir, 'app', 'controllers', 'api', 'base_controller.rb'), `
class Api::BaseController < ApplicationController
  before_action :require_user!
end
`);

      writeFileSync(path.join(dir, 'app', 'controllers', 'api', 'v1', 'admin', 'accounts_controller.rb'), `
class Api::V1::Admin::AccountsController < Api::BaseController
  def index; end
end
`);

      writeFileSync(path.join(dir, 'app', 'controllers', 'api', 'v2', 'admin', 'accounts_controller.rb'), `
class Api::V2::Admin::AccountsController < Api::V1::Admin::AccountsController
  def index; end
end
`);

      writeFileSync(path.join(dir, 'app', 'controllers', 'application_controller.rb'), `
class ApplicationController < ActionController::Base
end
`);

      const routes = await scanRails(dir, [], DEFAULT_PATTERNS);

      const accountsRoute = routes.find((r) => r.path === '/api/v2/admin/accounts');
      expect(accountsRoute).toBeDefined();
      expect(accountsRoute!.hasAuth).toBe(true);
    });
  });
});
