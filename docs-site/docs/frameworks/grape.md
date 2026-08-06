---
id: grape
title: Grape API
sidebar_position: 7
description: shadowaudit scans Grape API routes via lib/api/*.rb parsing — detects resource blocks, route_param, before auth blocks, and mount cross-file resolution. Validated on GitLab (1,017 routes detected).
---

# Grape API scanner

shadowaudit's Grape scanner (v0.9.0+) parses Ruby Grape API files (`lib/api/*.rb`) to extract REST routes. Grape is used by **GitLab** (1,144+ API endpoints), Discourse, and hundreds of production Ruby APIs.

## How it works

The scanner works in two phases:

1. **Parse root API class** (`lib/api/api.rb`) — extracts `prefix`, `version`, and `mount ::API::Foo` declarations
2. **Parse each mounted API class** — walks `resource`, `namespace`, `route_param` blocks to extract routes

When a `lib/api/` directory exists, the Grape scanner runs automatically as a **second pass** after the Rails scanner. No new `--framework` flag needed — Grape routes are merged with Rails routes.

## Detected patterns

### Pattern 1 — Resource blocks with HTTP methods

```ruby
module API
  class Groups < ::API::Base
    resource :groups do
      get do
        # GET /groups (index)
      end

      post do
        # POST /groups (create)
      end

      get ':id' do
        # GET /groups/{id}
      end
    end
  end
end
```

### Pattern 2 — Route with string path + options (GitLab pattern)

```ruby
resource :groups do
  get ":id", feature_category: :groups_and_projects do
    # GET /groups/{id}
  end

  post ':id/archive', feature_category: :groups_and_projects do
    # POST /groups/{id}/archive
  end
end
```

### Pattern 3 — Route with no path (index action)

```ruby
resource :groups do
  get feature_category: :groups_and_projects do
    # GET /groups (options but no path = index)
  end
end
```

### Pattern 4 — Nested resource blocks

```ruby
resource :groups do
  resource ':id/members' do
    get do
      # GET /groups/{id}/members
    end
    delete ':user_id' do
      # DELETE /groups/{id}/members/{user_id}
    end
  end
end
```

### Pattern 5 — `route_param` blocks

```ruby
resource :groups do
  route_param :id do
    get do
      # GET /groups/{id}
    end

    resource :projects do
      get do
        # GET /groups/{id}/projects
      end
    end
  end
end
```

### Pattern 6 — `prefix` + `version` (root API class)

```ruby
module API
  class API < ::API::Base
    prefix :api
    version 'v4', using: :path
    mount ::API::Groups
  end
end
```

All routes from `API::Groups` get the `/api/v4` prefix: `GET /api/v4/groups`, `GET /api/v4/groups/{id}`, etc.

### Pattern 7 — Mount cross-file resolution

```ruby
# lib/api/api.rb
mount ::API::Groups           # → loads lib/api/groups.rb
mount ::API::Admin::Dictionary # → loads lib/api/admin/dictionary.rb
```

The scanner resolves Ruby class names to file paths, loads the file, and parses it with the correct prefix/version.

### Pattern 8 — Auth detection via `before` blocks

```ruby
class Groups < ::API::Base
  # Class-level auth (applies to ALL routes)
  before do
    authenticate!
  end

  resource :groups do
    # Resource-level auth (applies to inner routes only)
    before { authenticate_non_get! }

    get do
      # hasAuth = true (inherited from class + resource)
    end
  end

  resource :public do
    get do
      # hasAuth = true (inherited from class-level before)
    end
  end
end
```

Auth methods detected:
- `authenticate!` / `authenticate_non_get!`
- `authenticate_user!`
- `doorkeeper_authorize!`
- `guard!` (GitLab APIGuard)
- `authorize!` (Pundit)
- `require_user!` / `require_admin!`

### Pattern 9 — Multiple versions

```ruby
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
```

V3's catch-all route is excluded (like Express middleware). V4 routes are detected normally.

### Pattern 10 — Skipped blocks

The scanner correctly skips non-routing blocks:
- `helpers do ... end` — method definitions
- `params do ... end` — parameter validation
- `desc '...' do ... end` — documentation
- `route_setting :authorization, ...` — route metadata
- `include Helpers::GroupsHelpers` — module inclusion

Do/end balance tracking ensures nested blocks inside route handlers (e.g., `if ... end` inside `get do ... end`) don't corrupt the context stack.

## Real-world validation: GitLab

shadowaudit v0.9.0 was tested against the **GitLab** codebase (71k files, 1,423 web routes, 1,144 API routes):

| Metric | Result |
|---|---|
| Total routes detected | **2,449** |
| Rails web routes | 1,423 |
| Grape API routes (`/api/v4/`) | **1,017** |
| Routes with auth detected | 813 |
| Mount chain resolution | 80+ `mount ::API::*` declarations resolved |

### Reproduce

```bash
git clone https://github.com/gitlabhq/gitlabhq.git
shadowaudit --dir ./gitlabhq --framework rails --spec ./gitlabhq/doc/api/openapi/openapi_v2.yaml --format json
```

## What's NOT supported (known limitations)

- **Dynamic resource names**: `resource source_type.pluralize` — can't statically evaluate Ruby expressions
- **`desc` blocks with complex metadata**: `desc '...' do success API::Entities::Group end` — the `do ... end` is skipped entirely
- **`helpers` method definitions**: auth methods defined in helpers (e.g., `def authenticate!`) are not cross-referenced with `before` blocks
- **Grape entities**: response serialization classes are not parsed

## CI integration

### GitHub Actions

```yaml
- uses: darkmaster0345/shadow-Audit@v1.0.5
  with:
    dir: '.'
    spec: './doc/api/openapi/openapi_v2.yaml'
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
    - npx shadowaudit --dir . --spec ./doc/api/openapi/openapi_v2.yaml --framework rails --fail-on critical
```
