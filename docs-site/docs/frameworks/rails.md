---
id: rails
title: Rails
sidebar_position: 6
description: shadowaudit scans Ruby on Rails routes via config/routes.rb parsing — detects namespace, scope, resources, member/collection blocks, devise_for, and cross-file auth via before_action.
---

# Rails scanner

shadowaudit's Rails scanner (v0.8.0+) parses `config/routes.rb` (and `config/routes/*.rb` subfiles loaded via `draw(:symbol)`) using a **block-aware parser** that tracks namespace/scope/resource context to compute full route paths.

## How it works

The scanner makes a single pass through `config/routes.rb`, maintaining a stack of "contexts" that track:

- **Path prefix** — accumulated from `namespace` and `scope path:` blocks
- **Module path** — accumulated from `namespace` and `scope module:` blocks (affects controller lookup, not URL)
- **Current resource** — if inside a `resources`/`resource` block, the resource name + param
- **Member/collection mode** — if inside a `member do`/`collection do` block

After parsing routes, it reads `app/controllers/**/*_controller.rb` in parallel and builds a controller→auth map by detecting `before_action :require_user!`, `before_action :authenticate_user!`, `protect_from_forgery with: :null_session`, etc.

## Detected patterns

### Pattern 1 — Basic get/post/put/delete/patch

```ruby
get '/health', to: 'health#show'
post '/users', to: 'users#create'
delete '/users/:id', to: 'users#destroy'
```

Detected as `GET /health`, `POST /users`, `DELETE /users/{id}`.

### Pattern 2 — `resources` macro (REST expansion)

```ruby
resources :users
```

Expands to 8 REST routes:
- `GET /users` → `users#index`
- `POST /users` → `users#create`
- `GET /users/new` → `users#new`
- `GET /users/{id}` → `users#show`
- `GET /users/{id}/edit` → `users#edit`
- `PATCH /users/{id}` → `users#update`
- `PUT /users/{id}` → `users#update`
- `DELETE /users/{id}` → `users#destroy`

### Pattern 3 — `resource` (singular) macro

```ruby
resource :session
```

Expands to 6 REST routes (no `:id` — singular resource):
- `GET /session/new`, `GET /session/edit`, `GET /session`
- `POST /session`, `PATCH /session`, `PUT /session`, `DELETE /session`

### Pattern 4 — `only:` / `except:` filters

```ruby
resources :users, only: [:index, :show]
resources :admin, except: :destroy
```

### Pattern 5 — `path:` and `param:` modifiers

```ruby
resources :accounts, path: 'users', param: :username, only: [:show]
```

→ `GET /users/{username}` (URL segment renamed, param renamed)

### Pattern 6 — `namespace` blocks

```ruby
namespace :api do
  namespace :v1 do
    resources :users, only: [:index, :show]
  end
end
```

→ `GET /api/v1/users`, `GET /api/v1/users/{id}`

Namespace ALSO adds to the controller module path (`Api::V1::UsersController` at `app/controllers/api/v1/users_controller.rb`).

### Pattern 7 — `scope` blocks

```ruby
scope path: '.well-known', module: :well_known do
  get 'host-meta', to: 'host_meta#show'
  get 'webfinger', to: 'webfinger#show'
end
```

→ `GET /.well-known/host-meta`, `GET /.well-known/webfinger`

`scope path:` adds to URL; `scope module:` adds to controller module path only.

### Pattern 8 — `member` / `collection` blocks

```ruby
resources :posts, only: [:show] do
  member do
    get :preview      # GET /posts/{id}/preview
    post :publish     # POST /posts/{id}/publish
  end
  collection do
    get :search       # GET /posts/search (no :id)
  end
end
```

Inline one-liner form: `member { get :preview }` and `collection { post :batch }`.

### Pattern 9 — Nested resources

```ruby
resources :accounts, only: [:show] do
  resources :statuses, only: [:show]
end
```

→ `GET /accounts/{id}/statuses/{id}` (parent's `:id` is part of the path)

### Pattern 10 — `match` with `via:`

```ruby
match 'userinfo', via: [:get, :post], to: 'userinfo#show'
```

→ `GET /userinfo` + `POST /userinfo`

### Pattern 11 — `root to:`

```ruby
root to: 'home#index'
```

→ `GET /`

### Pattern 12 — `devise_for` (Devise gem)

```ruby
devise_for :users, path: 'auth'
```

Expands to standard Devise auth routes:
- `GET /auth/sign_in`, `POST /auth/sign_in`, `DELETE /auth/sign_out`
- `GET /auth/sign_up`, `POST /auth/sign_up`
- `GET /auth/password/new`, `POST /auth/password`, `GET /auth/password/edit`, `PATCH /auth/password`
- `GET /auth/cancel`, `GET /auth/edit`, `PATCH /auth`, `PUT /auth`

### Pattern 13 — `mount` (engine mount)

```ruby
mount Sidekiq::Web, at: 'sidekiq'
mount PgHero::Engine, at: 'pghero'
```

Detected as `USE` routes (excluded from comparator, like Express middleware mounts).

### Pattern 14 — `draw(:symbol)` subfiles

```ruby
draw(:api)        # loads config/routes/api.rb
draw(:admin)      # loads config/routes/admin.rb
draw(:settings)   # loads config/routes/settings.rb
```

The scanner automatically reads and parses all `config/routes/*.rb` subfiles.

### Pattern 15 — Redirect routes (excluded)

```ruby
get '/old', to: redirect('/new')
get '/about/more', to: redirect('/about')
```

Redirect routes are detected but excluded from the final route list (they're not real handlers).

### Pattern 16 — `constraints` blocks (transparent)

```ruby
constraints(subdomain: 'api') do
  get '/health', to: 'health#show'
end
```

`constraints` blocks are treated as transparent scopes — inner routes inherit the parent's path prefix.

## Auth detection (cross-file)

The scanner reads every `app/controllers/**/*_controller.rb` file and checks for:

- `before_action :require_user!` / `:require_login` / `:require_admin` / `:require_staff` / `:require_moderator`
- `before_action :authenticate_user!` / `:authenticate_admin` (Devise)
- `before_action :authorize` / `:authorize_resource` / `:load_and_authorize_resource` (Pundit / CanCan)
- `before_action :verify_user` / `:check_auth` / `:ensure_login`
- `http_basic_authenticate_with name: ..., password: ...`
- `protect_from_forgery with: :null_session` (API mode marker)

### `skip_before_action` handling

```ruby
class PublicAPIController < ApplicationController
  before_action :require_user!
  skip_before_action :require_user!  # whole-controller skip
end
```

Whole-controller `skip_before_action` (no `only:`/`except:`) disables auth for that controller. Per-action `skip_before_action :require_user!, only: [:index]` is NOT honored (documented v0.8.0 limitation).

### Module path resolution

When a route's `to:` mapping is unqualified (e.g. `to: 'credentials#show'` inside `namespace :api do namespace :v1 do namespace :accounts do`), the scanner prepends the current module path:

- `to: 'credentials#show'` inside `namespace :api do namespace :v1 do namespace :accounts do`
- → controller = `api/v1/accounts/credentials`
- → looks up `app/controllers/api/v1/accounts/credentials_controller.rb`

## What's NOT supported (known limitations)

- **Per-action `skip_before_action`** — `skip_before_action :require_user!, only: [:index]` is not honored (whole-controller only)
- **Controller inheritance** — `before_action` in `ApplicationController` is NOT inherited by subclasses (each controller file is scanned independently). Workaround: add the `before_action` to each subclass, or use `protect_from_forgery with: :null_session` in a base controller.
- **`concern` / `concerns:` expansion** — concern definitions are parsed but `concerns: :name` usage does not re-expand them (v0.9.0 goal)
- **Custom route helpers** — `get '/path', to: redirect { |params| ... }` with block redirects are marked as redirects (excluded)
- **Rack mount** — `mount ->(env) { ... }, at: '/path'` (lambda mount) is not detected

## Auto-detection

shadowaudit auto-detects Rails projects by checking for a `Gemfile` or `Gemfile.lock` containing the `rails` gem. You can override with `--framework rails`:

```bash
shadowaudit --dir ./src --spec ./openapi.json --framework rails
```

## Real-world validation

The Rails scanner has been tested against the **Mastodon** codebase (50k stars, 743 routes):

- **743 routes detected** across `config/routes.rb` + 6 `draw(:subfile)` routes files
- **198 routes marked `[auth]`** via cross-file controller inspection
- All routing constructs parsed correctly: namespace, scope, resources, member/collection, devise_for, nested resources, concerns, constraints
- Auth detection via `before_action :require_user!`, `before_action :authenticate_user!`, `protect_from_forgery with: :null_session`

## CI integration

### GitHub Actions

```yaml
- uses: darkmaster0345/shadow-Audit@v1.0.5
  with:
    dir: '.'
    spec: './openapi.json'
    framework: 'rails'
    fail-on: 'critical'
```

### GitLab CI

```yaml
# .gitlab-ci.yml
shadowaudit:
  image: node:20
  script:
    - npm ci
    - npx shadowaudit --dir . --spec ./openapi.json --framework rails --fail-on critical
```

## Real-world Mastodon scan results

shadowaudit v0.8.0 was tested against the **Mastodon** codebase (50k stars, 743 routes) using the community-maintained [abraham/mastodon-openapi](https://github.com/abraham/mastodon-openapi) spec (174 paths).

### Results

| Metric | Count |
|---|---|
| Total routes in code | 743 |
| Documented in community spec | 142 |
| **Undocumented shadow routes** | **601** |
| CRITICAL (no auth + undocumented) | 505 |
| HIGH (has auth + undocumented) | 96 |

### Breakdown by path prefix

| Prefix | Shadow routes |
|---|---|
| `/api/*` | 182 |
| `/admin/*` | 123 |
| `/settings/*` | 72 |
| `/accounts/*` | 27 |
| `/trends/*` | 25 |
| `/auth/*` | 22 |

### Notable findings

- **`GET /api/v2/admin/accounts`** — admin endpoint with no auth detected (needs manual verification — may inherit from ApplicationController)
- **`/api/fasp/debug/v0/callback/responses`** — debug endpoint in production code
- **150 undocumented `/api/v1/` routes** — the community spec covers only a subset of the v1 API
- **123 admin routes** with no auth detected (likely false-positive on auth — see limitation below)

### Honest assessment

The 601 undocumented count is real — the community spec only covers the public REST API, not web/admin/settings routes. The 505 "CRITICAL" auth findings are likely inflated by a documented v0.8.0 limitation: the scanner doesn't walk controller inheritance chains (Mastodon's `ApplicationController` has `before_action :require_user!` that all controllers inherit). This will be fixed in v0.9.0.

To reproduce:

```bash
git clone https://github.com/mastodon/mastodon.git
git clone https://github.com/abraham/mastodon-openapi.git
shadowaudit --dir ./mastodon --framework rails --spec ./mastodon-openapi/dist/schema.json --format json
```
