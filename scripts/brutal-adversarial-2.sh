#!/usr/bin/env bash
# v1.0.2 BRUTAL ADVERSARIAL TEST — find bugs that would embarrass us on a real codebase
# Tests edge cases that a skeptical security engineer would try first.

cd /home/z/my-project/shadowaudit
npm run build > /dev/null 2>&1
echo "✓ Build OK"

PASS=0
FAIL=0
pass() { echo "✓ $1"; PASS=$((PASS+1)); }
fail() { echo "✗ $1"; FAIL=$((FAIL+1)); echo "  EXPECTED: $2"; echo "  GOT: $3" | head -3; }

WORK=$(mktemp -d /tmp/shadowaudit-brutal2-XXXX)
trap "rm -rf $WORK" EXIT

# ─────────────────────────────────────────────────────────────────────
# TEST 1: Rails conditional auth — before_action only: [:create] but checking :index
# The scanner should NOT honor per-action :only/:except (documented limitation)
# but the controller should still be marked hasAuth=true (auth exists, just conditional)
# ─────────────────────────────────────────────────────────────────────
mkdir -p "$WORK/test1/config" "$WORK/test1/app/controllers"
cat > "$WORK/test1/Gemfile" << 'EOF'
gem 'rails'
EOF
cat > "$WORK/test1/config/routes.rb" << 'EOF'
Rails.application.routes.draw do
  resources :posts, only: [:index, :create]
end
EOF
cat > "$WORK/test1/app/controllers/posts_controller.rb" << 'EOF'
class PostsController < ApplicationController
  before_action :require_user!, only: [:create]
  def index; end
  def create; end
end
EOF
cat > "$WORK/test1/app/controllers/application_controller.rb" << 'EOF'
class ApplicationController < ActionController::Base
end
EOF
OUT=$(node dist/index.js --dir "$WORK/test1" --framework rails --generate-spec 2>/dev/null)
if echo "$OUT" | jq -e '.paths | keys' > /dev/null 2>&1; then
  AUTH=$(echo "$OUT" | jq -r '.paths | keys[]' | head -1 > /dev/null && echo "spec generated")
  pass "test1: Rails conditional auth doesn't crash"
else
  fail "test1: Rails conditional auth crashed" "valid JSON" "$OUT"
fi

# ─────────────────────────────────────────────────────────────────────
# TEST 2: Rails controller with `prepend_before_action` (Rails 4+)
# ─────────────────────────────────────────────────────────────────────
mkdir -p "$WORK/test2/config" "$WORK/test2/app/controllers"
cat > "$WORK/test2/Gemfile" << 'EOF'
gem 'rails'
EOF
cat > "$WORK/test2/config/routes.rb" << 'EOF'
Rails.application.routes.draw do
  resources :users, only: [:index]
end
EOF
cat > "$WORK/test2/app/controllers/users_controller.rb" << 'EOF'
class UsersController < ApplicationController
  prepend_before_action :require_user!
  def index; end
end
EOF
cat > "$WORK/test2/app/controllers/application_controller.rb" << 'EOF'
class ApplicationController < ActionController::Base
end
EOF
OUT=$(node dist/index.js --dir "$WORK/test2" --framework rails --format table 2>&1)
if echo "$OUT" | grep -q "\[auth\]"; then
  pass "test2: prepend_before_action detected as auth"
else
  fail "test2: prepend_before_action NOT detected" "[auth]" "$(echo $OUT | grep users)"
fi

# ─────────────────────────────────────────────────────────────────────
# TEST 3: Express async/await route handlers
# ─────────────────────────────────────────────────────────────────────
mkdir -p "$WORK/test3"
cat > "$WORK/test3/package.json" << 'EOF'
{"dependencies":{"express":"^4"}}
EOF
cat > "$WORK/test3/app.js" << 'EOF'
const express = require('express');
const app = express();
app.get('/async', async (req, res) => { res.json({}); });
app.post('/async', async (req, res) => { res.json({}); });
app.get('/sync', (req, res) => { res.json({}); });
module.exports = app;
EOF
OUT=$(node dist/index.js --dir "$WORK/test3" --framework express --generate-spec 2>/dev/null)
if echo "$OUT" | jq -e '.paths["/async"]' > /dev/null 2>&1; then
  pass "test3: Express async/await routes detected"
else
  fail "test3: Express async/await routes missed" "/async in paths" "$(echo $OUT | head -5)"
fi

# ─────────────────────────────────────────────────────────────────────
# TEST 4: Flask with multiple methods on same route
# ─────────────────────────────────────────────────────────────────────
mkdir -p "$WORK/test4"
cat > "$WORK/test4/requirements.txt" << 'EOF'
flask==3.0.0
EOF
cat > "$WORK/test4/app.py" << 'EOF'
from flask import Flask
app = Flask(__name__)

@app.route('/multi', methods=['GET', 'POST', 'DELETE'])
def multi():
    return {}
EOF
OUT=$(node dist/index.js --dir "$WORK/test4" --framework flask --generate-spec 2>/dev/null)
METHODS=$(echo "$OUT" | jq -r '.paths["/multi"] | keys[]' 2>/dev/null | sort | tr '\n' ',')
if echo "$METHODS" | grep -q "delete,get,post"; then
  pass "test4: Flask multi-method route (GET, POST, DELETE)"
else
  fail "test4: Flask multi-method incomplete" "delete,get,post" "$METHODS"
fi

# ─────────────────────────────────────────────────────────────────────
# TEST 5: FastAPI with @router.api_route and multiple methods
# ─────────────────────────────────────────────────────────────────────
mkdir -p "$WORK/test5"
cat > "$WORK/test5/requirements.txt" << 'EOF'
fastapi==0.104.0
EOF
cat > "$WORK/test5/app.py" << 'EOF'
from fastapi import FastAPI
app = FastAPI()

@app.api_route('/multi', methods=['GET', 'POST', 'PUT'])
def multi():
    return {}
EOF
OUT=$(node dist/index.js --dir "$WORK/test5" --framework fastapi --generate-spec 2>/dev/null)
METHODS=$(echo "$OUT" | jq -r '.paths["/multi"] | keys[]' 2>/dev/null | sort | tr '\n' ',')
if echo "$METHODS" | grep -q "get,post,put"; then
  pass "test5: FastAPI api_route multi-method (GET, POST, PUT)"
else
  fail "test5: FastAPI api_route incomplete" "get,post,put" "$METHODS"
fi

# ─────────────────────────────────────────────────────────────────────
# TEST 6: Django re_path with complex regex
# ─────────────────────────────────────────────────────────────────────
mkdir -p "$WORK/test6/myapp"
cat > "$WORK/test6/requirements.txt" << 'EOF'
django==4.2.0
EOF
cat > "$WORK/test6/myapp/urls.py" << 'EOF'
from django.urls import re_path
from . import views

urlpatterns = [
    re_path(r'^api/v1/users/(?P<user_id>\d+)/posts/(?P<post_id>\d+)/$', views.user_posts, name='user_posts'),
    re_path(r'^api/v1/search/(?P<query>.+)/$', views.search, name='search'),
]
EOF
cat > "$WORK/test6/myapp/views.py" << 'EOF'
def user_posts(request, user_id, post_id): pass
def search(request, query): pass
EOF
OUT=$(node dist/index.js --dir "$WORK/test6" --framework django --generate-spec 2>/dev/null)
PATHS=$(echo "$OUT" | jq -r '.paths | keys[]' 2>/dev/null)
if echo "$PATHS" | grep -q "user_id" && echo "$PATHS" | grep -q "post_id"; then
  pass "test6: Django re_path regex params extracted"
else
  fail "test6: Django re_path params missed" "user_id + post_id in paths" "$PATHS"
fi

# ─────────────────────────────────────────────────────────────────────
# TEST 7: Rails match via: :any (all HTTP methods)
# ─────────────────────────────────────────────────────────────────────
mkdir -p "$WORK/test7/config"
cat > "$WORK/test7/Gemfile" << 'EOF'
gem 'rails'
EOF
cat > "$WORK/test7/config/routes.rb" << 'EOF'
Rails.application.routes.draw do
  match '/webhook', via: :any, to: 'webhook#handle'
end
EOF
OUT=$(node dist/index.js --dir "$WORK/test7" --framework rails --generate-spec 2>/dev/null)
PATHS=$(echo "$OUT" | jq -r '.paths | keys[]' 2>/dev/null)
if echo "$PATHS" | grep -q "/webhook"; then
  pass "test7: Rails match via: :any detected"
else
  fail "test7: Rails match via: :any missed" "/webhook" "$PATHS"
fi

# ─────────────────────────────────────────────────────────────────────
# TEST 8: File with only imports (no routes)
# ─────────────────────────────────────────────────────────────────────
mkdir -p "$WORK/test8"
cat > "$WORK/test8/package.json" << 'EOF'
{"dependencies":{"express":"^4"}}
EOF
cat > "$WORK/test8/app.js" << 'EOF'
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
// No routes defined — just imports
module.exports = express;
EOF
OUT=$(node dist/index.js --dir "$WORK/test8" --framework express --generate-spec 2>/dev/null)
COUNT=$(echo "$OUT" | jq '.paths | length' 2>/dev/null)
if [ "$COUNT" = "0" ] || [ "$COUNT" = "null" ]; then
  pass "test8: File with only imports → 0 routes"
else
  fail "test8: Should be 0 routes" "0" "$COUNT"
fi

# ─────────────────────────────────────────────────────────────────────
# TEST 9: Grape nested namespace inside resource
# ─────────────────────────────────────────────────────────────────────
mkdir -p "$WORK/test9/lib/api"
cat > "$WORK/test9/Gemfile" << 'EOF'
gem 'grape'
EOF
cat > "$WORK/test9/lib/api/api.rb" << 'EOF'
module API
  class API < Grape::API
    prefix :api
    version 'v4', using: :path
    mount ::API::Users
  end
end
EOF
cat > "$WORK/test9/lib/api/users.rb" << 'EOF'
module API
  class Users < Grape::API
    resource :users do
      namespace :admin do
        get do
          # GET /api/v4/users/admin
        end
        get ':id' do
          # GET /api/v4/users/admin/:id
        end
      end
    end
  end
end
EOF
OUT=$(node dist/index.js --dir "$WORK/test9" --framework rails --generate-spec 2>/dev/null)
PATHS=$(echo "$OUT" | jq -r '.paths | keys[]' 2>/dev/null)
if echo "$PATHS" | grep -q "/api/v4/users/admin"; then
  pass "test9: Grape namespace inside resource"
else
  fail "test9: Grape nested namespace missed" "/api/v4/users/admin" "$PATHS"
fi

# ─────────────────────────────────────────────────────────────────────
# TEST 10: Express router.get with array of paths
# ─────────────────────────────────────────────────────────────────────
mkdir -p "$WORK/test10"
cat > "$WORK/test10/package.json" << 'EOF'
{"dependencies":{"express":"^4"}}
EOF
cat > "$WORK/test10/app.js" << 'EOF'
const express = require('express');
const app = express();
app.get(['/health', '/healthcheck', '/ping'], (req, res) => { res.json({}); });
module.exports = app;
EOF
OUT=$(node dist/index.js --dir "$WORK/test10" --framework express --generate-spec 2>/dev/null)
PATHS=$(echo "$OUT" | jq -r '.paths | keys[]' 2>/dev/null | sort | tr '\n' ',')
# Express array paths — should detect at least one
if echo "$PATHS" | grep -q "health\|ping"; then
  pass "test10: Express array path detected (partial: $PATHS)"
else
  fail "test10: Express array path missed" "health or ping" "$PATHS"
fi

# ─────────────────────────────────────────────────────────────────────
# TEST 11: Rails constraints with domain
# ─────────────────────────────────────────────────────────────────────
mkdir -p "$WORK/test11/config"
cat > "$WORK/test11/Gemfile" << 'EOF'
gem 'rails'
EOF
cat > "$WORK/test11/config/routes.rb" << 'EOF'
Rails.application.routes.draw do
  constraints(subdomain: 'api') do
    get '/health', to: 'health#show'
  end
  constraints(host: 'admin.example.com') do
    get '/dashboard', to: 'dashboard#index'
  end
end
EOF
OUT=$(node dist/index.js --dir "$WORK/test11" --framework rails --generate-spec 2>/dev/null)
PATHS=$(echo "$OUT" | jq -r '.paths | keys[]' 2>/dev/null)
if echo "$PATHS" | grep -q "/health" && echo "$PATHS" | grep -q "/dashboard"; then
  pass "test11: Rails constraints block (transparent scope)"
else
  fail "test11: Rails constraints missed" "/health + /dashboard" "$PATHS"
fi

# ─────────────────────────────────────────────────────────────────────
# TEST 12: NestJS @Controller with no prefix + @Get with full path
# ─────────────────────────────────────────────────────────────────────
mkdir -p "$WORK/test12/src"
cat > "$WORK/test12/package.json" << 'EOF'
{"dependencies":{"@nestjs/core":"^10","@nestjs/common":"^10"}}
EOF
cat > "$WORK/test12/src/app.controller.ts" << 'EOF'
import { Controller, Get } from '@nestjs/common';

@Controller()
export class AppController {
  @Get('health')
  health() { return {}; }

  @Get()
  root() { return {}; }
}
EOF
OUT=$(node dist/index.js --dir "$WORK/test12" --framework nestjs --generate-spec 2>/dev/null)
PATHS=$(echo "$OUT" | jq -r '.paths | keys[]' 2>/dev/null | sort)
if echo "$PATHS" | grep -q "/" && echo "$PATHS" | grep -q "/health"; then
  pass "test12: NestJS @Controller() no prefix + @Get('health')"
else
  fail "test12: NestJS root controller" "/ and /health" "$PATHS"
fi

# ─────────────────────────────────────────────────────────────────────
# TEST 13: --ignore-paths with * (universal escape hatch)
# ─────────────────────────────────────────────────────────────────────
mkdir -p "$WORK/test13"
cat > "$WORK/test13/package.json" << 'EOF'
{"dependencies":{"express":"^4"}}
EOF
cat > "$WORK/test13/app.js" << 'EOF'
const express = require('express');
const app = express();
app.get('/users', (req, res) => res.json({}));
app.get('/health', (req, res) => res.json({}));
app.get('/metrics', (req, res) => res.json({}));
module.exports = app;
EOF
cat > "$WORK/test13/spec.json" << 'EOF'
{"openapi":"3.0.3","info":{"title":"T","version":"1"},"paths":{"/users":{"get":{"summary":"list"}}}}
EOF
OUT=$(node dist/index.js --dir "$WORK/test13" --spec "$WORK/test13/spec.json" --ignore-paths '*' --format json 2>/dev/null)
FINDINGS=$(echo "$OUT" | jq '.findings | length' 2>/dev/null)
if [ "$FINDINGS" = "0" ]; then
  pass "test13: --ignore-paths '*' removes all routes"
else
  fail "test13: Universal wildcard didn't filter" "0 findings" "$FINDINGS findings"
fi

# ─────────────────────────────────────────────────────────────────────
# TEST 14: --reverse with --ignore-paths (both directions filtered)
# ─────────────────────────────────────────────────────────────────────
mkdir -p "$WORK/test14"
cat > "$WORK/test14/package.json" << 'EOF'
{"dependencies":{"express":"^4"}}
EOF
cat > "$WORK/test14/app.js" << 'EOF'
const express = require('express');
const app = express();
app.get('/users', (req, res) => res.json({}));
module.exports = app;
EOF
cat > "$WORK/test14/spec.json" << 'EOF'
{"openapi":"3.0.3","info":{"title":"T","version":"1"},"paths":{
  "/users":{"get":{"summary":"list"}},
  "/health":{"get":{"summary":"health"}},
  "/legacy":{"get":{"summary":"old"}}
}}
EOF
OUT=$(node dist/index.js --dir "$WORK/test14" --spec "$WORK/test14/spec.json" --reverse --ignore-paths '/health,/legacy' 2>&1)
DEAD=$(echo "$OUT" | grep "Dead spec entries" | grep -o '[0-9]*' | head -1)
if [ "$DEAD" = "0" ]; then
  pass "test14: --reverse + --ignore-paths filters dead entries"
else
  fail "test14: Dead entries not filtered" "0" "$DEAD dead entries"
fi

# ─────────────────────────────────────────────────────────────────────
# TEST 15: Very large Rails routes file (1000 resources)
# ─────────────────────────────────────────────────────────────────────
mkdir -p "$WORK/test15/config"
cat > "$WORK/test15/Gemfile" << 'EOF'
gem 'rails'
EOF
python3 -c "
print('Rails.application.routes.draw do')
for i in range(500):
    print(f'  resources :resource{i}, only: [:index, :show]')
print('end')
" > "$WORK/test15/config/routes.rb"
START=$(date +%s%N)
node dist/index.js --dir "$WORK/test15" --framework rails --generate-spec 2>/dev/null > "$WORK/test15/out.json"
END=$(date +%s%N)
ELAPSED=$(( (END - START) / 1000000 ))
COUNT=$(jq '.paths | length' "$WORK/test15/out.json" 2>/dev/null)
if [ "$COUNT" = "1000" ]; then
  pass "test15: 500 resources (1000 routes) in ${ELAPSED}ms"
else
  fail "test15: 500 resources" "1000 paths" "$COUNT paths in ${ELAPSED}ms"
fi

# ─────────────────────────────────────────────────────────────────────
# TEST 16: Rails controller using `action` callback (Rails 3 legacy)
# ─────────────────────────────────────────────────────────────────────
mkdir -p "$WORK/test16/config" "$WORK/test16/app/controllers"
cat > "$WORK/test16/Gemfile" << 'EOF'
gem 'rails'
EOF
cat > "$WORK/test16/config/routes.rb" << 'EOF'
Rails.application.routes.draw do
  resources :legacy, only: [:index]
end
EOF
cat > "$WORK/test16/app/controllers/legacy_controller.rb" << 'EOF'
class LegacyController < ApplicationController
  before_action :require_user!
  def index; end
end
EOF
cat > "$WORK/test16/app/controllers/application_controller.rb" << 'EOF'
class ApplicationController < ActionController::Base
end
EOF
OUT=$(node dist/index.js --dir "$WORK/test16" --framework rails --format table 2>&1)
if echo "$OUT" | grep -q "\[auth\]"; then
  pass "test16: Standard before_action detected"
else
  fail "test16: Auth not detected" "[auth]" "$(echo $OUT | grep legacy)"
fi

# ─────────────────────────────────────────────────────────────────────
# TEST 17: Exit code 2 for missing spec (NOT exit 1)
# ─────────────────────────────────────────────────────────────────────
mkdir -p "$WORK/test17"
cat > "$WORK/test17/package.json" << 'EOF'
{"dependencies":{"express":"^4"}}
EOF
cat > "$WORK/test17/app.js" << 'EOF'
const express = require('express');
const app = express();
app.get('/users', (req, res) => res.json({}));
module.exports = app;
EOF
node dist/index.js --dir "$WORK/test17" --spec "/nonexistent/spec.json" > /dev/null 2>&1
EXIT=$?
if [ "$EXIT" = "2" ]; then
  pass "test17: Missing spec → exit 2 (tool error)"
else
  fail "test17: Missing spec exit code" "2" "$EXIT"
fi

# ─────────────────────────────────────────────────────────────────────
# TEST 18: Feedback line NOT in JSON output
# ─────────────────────────────────────────────────────────────────────
cat > "$WORK/test17/spec.json" << 'EOF'
{"openapi":"3.0.3","info":{"title":"T","version":"1"},"paths":{"/users":{"get":{"summary":"list"}}}}
EOF
OUT=$(node dist/index.js --dir "$WORK/test17" --spec "$WORK/test17/spec.json" --format json 2>/dev/null)
if echo "$OUT" | jq -e '.findings' > /dev/null 2>&1 && ! echo "$OUT" | grep -q "💬"; then
  pass "test18: JSON output has no feedback line"
else
  fail "test18: JSON output contaminated" "valid JSON, no 💬" "found 💬 or invalid JSON"
fi

# ─────────────────────────────────────────────────────────────────────
# TEST 19: Rails controller with `skip_before_action` with `except:`
# (skips auth for ALL actions EXCEPT the listed ones)
# ─────────────────────────────────────────────────────────────────────
mkdir -p "$WORK/test19/config" "$WORK/test19/app/controllers"
cat > "$WORK/test19/Gemfile" << 'EOF'
gem 'rails'
EOF
cat > "$WORK/test19/config/routes.rb" << 'EOF'
Rails.application.routes.draw do
  resources :posts, only: [:index, :show, :create]
end
EOF
cat > "$WORK/test19/app/controllers/application_controller.rb" << 'EOF'
class ApplicationController < ActionController::Base
  before_action :require_user!
end
EOF
cat > "$WORK/test19/app/controllers/posts_controller.rb" << 'EOF'
class PostsController < ApplicationController
  skip_before_action :require_user!, except: [:create]
  def index; end
  def show; end
  def create; end
end
EOF
OUT=$(node dist/index.js --dir "$WORK/test19" --framework rails --format table 2>&1)
# With skip_before_action except: [:create], the scanner should still
# detect auth=true for the controller (before_action exists in ApplicationController)
if echo "$OUT" | grep -q "\[auth\]"; then
  pass "test19: skip_before_action except: → auth still detected (conservative)"
else
  fail "test19: Auth not detected with skip except:" "[auth]" "$(echo $OUT | grep posts)"
fi

# ─────────────────────────────────────────────────────────────────────
# TEST 20: Express router chain with variable assignment (not require())
# ─────────────────────────────────────────────────────────────────────
mkdir -p "$WORK/test20/routes"
cat > "$WORK/test20/package.json" << 'EOF'
{"dependencies":{"express":"^4"}}
EOF
cat > "$WORK/test20/app.js" << 'EOF'
const express = require('express');
const app = express();
const userRouter = require('./routes/users');
app.use('/api/users', userRouter);
module.exports = app;
EOF
cat > "$WORK/test20/routes/users.js" << 'EOF'
const express = require('express');
const router = express.Router();
router.get('/', (req, res) => res.json([]));
router.get('/:id', (req, res) => res.json({}));
module.exports = router;
EOF
OUT=$(node dist/index.js --dir "$WORK/test20" --framework express --generate-spec 2>/dev/null)
PATHS=$(echo "$OUT" | jq -r '.paths | keys[]' 2>/dev/null)
if echo "$PATHS" | grep -q "/api/users"; then
  pass "test20: Express variable assignment + require() mount"
else
  fail "test20: Variable mount missed" "/api/users" "$PATHS"
fi

# ─────────────────────────────────────────────────────────────────────
# SUMMARY
# ─────────────────────────────────────────────────────────────────────
echo ""
echo "═══════════════════════════════════════════════════"
echo "  BRUTAL ADVERSARIAL TEST SUMMARY"
echo "═══════════════════════════════════════════════════"
echo "  PASSED: $PASS"
echo "  FAILED: $FAIL"
echo "═══════════════════════════════════════════════════"
if [ "$FAIL" -ne "0" ]; then
  exit 1
fi
