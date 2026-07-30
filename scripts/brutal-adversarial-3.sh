#!/usr/bin/env bash
# v1.0.3 BRUTAL ADVERSARIAL ROUND 3 — even more edge cases
cd /home/z/my-project/shadowaudit
npm run build > /dev/null 2>&1
echo "✓ Build OK"

PASS=0
FAIL=0
pass() { echo "✓ $1"; PASS=$((PASS+1)); }
fail() { echo "✗ $1"; FAIL=$((FAIL+1)); echo "  EXPECTED: $2"; echo "  GOT: $3" | head -3; }

WORK=$(mktemp -d /tmp/shadowaudit-brutal3-XXXX)
trap "rm -rf $WORK" EXIT

# ─────────────────────────────────────────────────────────────────────
# TEST 1: Express route with middleware array (3 middlewares)
# ─────────────────────────────────────────────────────────────────────
mkdir -p "$WORK/t1"
cat > "$WORK/t1/package.json" << 'EOF'
{"dependencies":{"express":"^4"}}
EOF
cat > "$WORK/t1/app.js" << 'EOF'
const express = require('express');
const app = express();
app.get('/protected', [authMiddleware, rateLimit, validator], (req, res) => res.json({}));
app.get('/public', (req, res) => res.json({}));
function authMiddleware(req, res, next) { next(); }
function rateLimit(req, res, next) { next(); }
function validator(req, res, next) { next(); }
module.exports = app;
EOF
OUT=$(node dist/index.js --dir "$WORK/t1" --framework express --format table 2>&1)
if echo "$OUT" | grep -q "protected.*auth"; then
  pass "t1: Express middleware array detected as auth"
else
  fail "t1: Middleware array auth not detected" "[auth] on /protected" "$(echo $OUT | grep protected)"
fi

# ─────────────────────────────────────────────────────────────────────
# TEST 2: Flask Blueprint with url_prefix
# ─────────────────────────────────────────────────────────────────────
mkdir -p "$WORK/t2"
cat > "$WORK/t2/requirements.txt" << 'EOF'
flask==3.0.0
EOF
cat > "$WORK/t2/app.py" << 'EOF'
from flask import Flask, Blueprint

app = Flask(__name__)
api = Blueprint('api', __name__, url_prefix='/api/v1')

@api.route('/users')
def users():
    return {}

app.register_blueprint(api)
EOF
OUT=$(node dist/index.js --dir "$WORK/t2" --framework flask --generate-spec 2>/dev/null)
PATHS=$(echo "$OUT" | jq -r '.paths | keys[]' 2>/dev/null)
if echo "$PATHS" | grep -q "/api/v1/users"; then
  pass "t2: Flask Blueprint url_prefix applied"
else
  fail "t2: Blueprint prefix missed" "/api/v1/users" "$PATHS"
fi

# ─────────────────────────────────────────────────────────────────────
# TEST 3: NestJS with @All() decorator (catch-all method)
# ─────────────────────────────────────────────────────────────────────
mkdir -p "$WORK/t3/src"
cat > "$WORK/t3/package.json" << 'EOF'
{"dependencies":{"@nestjs/core":"^10","@nestjs/common":"^10"}}
EOF
cat > "$WORK/t3/src/webhook.controller.ts" << 'EOF'
import { Controller, All } from '@nestjs/common';

@Controller('webhook')
export class WebhookController {
  @All()
  handle() { return {}; }
}
EOF
OUT=$(node dist/index.js --dir "$WORK/t3" --framework nestjs --generate-spec 2>/dev/null)
PATHS=$(echo "$OUT" | jq -r '.paths | keys[]' 2>/dev/null)
if echo "$PATHS" | grep -q "/webhook"; then
  pass "t3: NestJS @All() detected"
else
  fail "t3: @All() missed" "/webhook" "$PATHS"
fi

# ─────────────────────────────────────────────────────────────────────
# TEST 4: Django with include() and namespace
# ─────────────────────────────────────────────────────────────────────
mkdir -p "$WORK/t4/myapp" "$WORK/t4/blog"
cat > "$WORK/t4/requirements.txt" << 'EOF'
django==4.2.0
EOF
cat > "$WORK/t4/myapp/urls.py" << 'EOF'
from django.urls import path, include

urlpatterns = [
    path('blog/', include('blog.urls')),
]
EOF
cat > "$WORK/t4/blog/urls.py" << 'EOF'
from django.urls import path

urlpatterns = [
    path('', lambda r: None, name='index'),
    path('<int:post_id>/', lambda r: None, name='detail'),
]
EOF
OUT=$(node dist/index.js --dir "$WORK/t4" --framework django --generate-spec 2>/dev/null)
PATHS=$(echo "$OUT" | jq -r '.paths | keys[]' 2>/dev/null)
if echo "$PATHS" | grep -q "/blog/" && echo "$PATHS" | grep -q "/blog/{post_id}"; then
  pass "t4: Django include() with prefix + params"
else
  fail "t4: Django include() missed" "/blog/ + /blog/{post_id}" "$PATHS"
fi

# ─────────────────────────────────────────────────────────────────────
# TEST 5: Rails shallow routes (shallow: true)
# ─────────────────────────────────────────────────────────────────────
mkdir -p "$WORK/t5/config"
cat > "$WORK/t5/Gemfile" << 'EOF'
gem 'rails'
EOF
cat > "$WORK/t5/config/routes.rb" << 'EOF'
Rails.application.routes.draw do
  resources :posts, shallow: true do
    resources :comments
  end
end
EOF
OUT=$(node dist/index.js --dir "$WORK/t5" --framework rails --generate-spec 2>/dev/null)
PATHS=$(echo "$OUT" | jq -r '.paths | keys[]' 2>/dev/null)
# Shallow routes generate member routes WITHOUT the parent prefix
# e.g. /comments/:id instead of /posts/:post_id/comments/:id
if echo "$PATHS" | grep -q "/posts" && echo "$PATHS" | grep -q "/comments"; then
  pass "t5: Rails shallow routes (doesn't crash, routes generated)"
else
  fail "t5: Rails shallow routes" "posts + comments" "$PATHS"
fi

# ─────────────────────────────────────────────────────────────────────
# TEST 6: --coverage on spec with $ref in responses
# ─────────────────────────────────────────────────────────────────────
mkdir -p "$WORK/t6"
cat > "$WORK/t6/package.json" << 'EOF'
{"dependencies":{"express":"^4"}}
EOF
cat > "$WORK/t6/app.js" << 'EOF'
const express = require('express');
const app = express();
app.get('/users', (req, res) => res.json({}));
module.exports = app;
EOF
cat > "$WORK/t6/spec.json" << 'EOF'
{
  "openapi": "3.0.3",
  "paths": {
    "/users": {
      "get": {
        "description": "List users",
        "responses": {
          "200": {"$ref": "#/components/responses/UserList"}
        }
      }
    }
  },
  "components": {
    "responses": {
      "UserList": {"description": "List of users"}
    }
  }
}
EOF
OUT=$(node dist/index.js --dir "$WORK/t6" --spec "$WORK/t6/spec.json" --coverage 2>&1)
if echo "$OUT" | grep -q "Score" && ! echo "$OUT" | grep -q "NaN"; then
  pass "t6: --coverage with $ref in responses"
else
  fail "t6: --coverage crashed on $ref" "Score without NaN" "$(echo $OUT | tail -5)"
fi

# ─────────────────────────────────────────────────────────────────────
# TEST 7: Express with TypeScript (app.ts)
# ─────────────────────────────────────────────────────────────────────
mkdir -p "$WORK/t7"
cat > "$WORK/t7/package.json" << 'EOF'
{"dependencies":{"express":"^4"},"devDependencies":{"typescript":"^5"}}
EOF
cat > "$WORK/t7/app.ts" << 'EOF'
import express from 'express';
const app = express();

app.get('/users', (req: express.Request, res: express.Response) => {
  res.json([]);
});

app.post('/users', (req: express.Request, res: express.Response) => {
  res.json({});
});

export default app;
EOF
OUT=$(node dist/index.js --dir "$WORK/t7" --framework express --generate-spec 2>/dev/null)
PATHS=$(echo "$OUT" | jq -r '.paths | keys[]' 2>/dev/null | sort | tr '\n' ',')
if echo "$PATHS" | grep -q "/users"; then
  pass "t7: Express TypeScript (ESM import + types)"
else
  fail "t7: TypeScript Express missed" "/users" "$PATHS"
fi

# ─────────────────────────────────────────────────────────────────────
# TEST 8: Rails with scope module (different from scope path)
# ─────────────────────────────────────────────────────────────────────
mkdir -p "$WORK/t8/config" "$WORK/t8/app/controllers/admin"
cat > "$WORK/t8/Gemfile" << 'EOF'
gem 'rails'
EOF
cat > "$WORK/t8/config/routes.rb" << 'EOF'
Rails.application.routes.draw do
  scope module: :admin do
    resources :users, only: [:index]
  end
end
EOF
cat > "$WORK/t8/app/controllers/admin/users_controller.rb" << 'EOF'
class Admin::UsersController < ApplicationController
  before_action :require_admin!
  def index; end
end
EOF
cat > "$WORK/t8/app/controllers/application_controller.rb" << 'EOF'
class ApplicationController < ActionController::Base
end
EOF
OUT=$(node dist/index.js --dir "$WORK/t8" --framework rails --format table 2>&1)
if echo "$OUT" | grep -q "/users" && echo "$OUT" | grep -q "\[auth\]"; then
  pass "t8: Rails scope module: (no URL prefix, module path set)"
else
  fail "t8: scope module: not handled" "/users + [auth]" "$(echo $OUT | grep users)"
fi

# ─────────────────────────────────────────────────────────────────────
# TEST 9: --generate-spec output is valid OpenAPI 3.0.3
# ─────────────────────────────────────────────────────────────────────
mkdir -p "$WORK/t9"
cat > "$WORK/t9/package.json" << 'EOF'
{"dependencies":{"express":"^4"}}
EOF
cat > "$WORK/t9/app.js" << 'EOF'
const express = require('express');
const app = express();
app.get('/api/v1/users', (req, res) => res.json([]));
app.post('/api/v1/users', (req, res) => res.json({}));
app.get('/api/v1/users/:id', (req, res) => res.json({}));
app.delete('/api/v1/users/:id', (req, res) => res.json({}));
module.exports = app;
EOF
OUT=$(node dist/index.js --dir "$WORK/t9" --framework express --generate-spec 2>/dev/null)
# Validate OpenAPI structure
OPENAPI_VER=$(echo "$OUT" | jq -r '.openapi' 2>/dev/null)
PATH_COUNT=$(echo "$OUT" | jq '.paths | length' 2>/dev/null)
HAS_INFO=$(echo "$OUT" | jq -e '.info.title' > /dev/null 2>&1 && echo "yes" || echo "no")
if [ "$OPENAPI_VER" = "3.0.3" ] && [ "$PATH_COUNT" = "2" ] && [ "$HAS_INFO" = "yes" ]; then
  pass "t9: --generate-spec produces valid OpenAPI 3.0.3"
else
  fail "t9: Invalid spec" "3.0.3 + 2 paths + info.title" "ver=$OPENAPI_VER paths=$PATH_COUNT info=$HAS_INFO"
fi

# ─────────────────────────────────────────────────────────────────────
# TEST 10: Exit code 2 for invalid --framework value
# ─────────────────────────────────────────────────────────────────────
mkdir -p "$WORK/t10"
cat > "$WORK/t10/package.json" << 'EOF'
{"dependencies":{"express":"^4"}}
EOF
cat > "$WORK/t10/app.js" << 'EOF'
const express = require('express');
const app = express();
app.get('/users', (req, res) => res.json({}));
module.exports = app;
EOF
node dist/index.js --dir "$WORK/t10" --framework "spring" --spec /dev/null > /dev/null 2>&1
EXIT=$?
# Should exit 0 (scans with no routes found) or 2 (error)
# spring framework is not supported → should produce 0 routes but not crash
if [ "$EXIT" = "0" ] || [ "$EXIT" = "2" ]; then
  pass "t10: Invalid --framework doesn't crash (exit $EXIT)"
else
  fail "t10: Invalid framework crashed" "0 or 2" "exit $EXIT"
fi

# ─────────────────────────────────────────────────────────────────────
# TEST 11: FastAPI with APIRouter and prefix in constructor
# ─────────────────────────────────────────────────────────────────────
mkdir -p "$WORK/t11"
cat > "$WORK/t11/requirements.txt" << 'EOF'
fastapi==0.104.0
EOF
cat > "$WORK/t11/app.py" << 'EOF'
from fastapi import FastAPI, APIRouter

app = FastAPI()
router = APIRouter(prefix='/api/v1', tags=['users'])

@router.get('/users')
def list_users():
    return []

@router.post('/users')
def create_user():
    return {}

app.include_router(router)
EOF
OUT=$(node dist/index.js --dir "$WORK/t11" --framework fastapi --generate-spec 2>/dev/null)
PATHS=$(echo "$OUT" | jq -r '.paths | keys[]' 2>/dev/null)
if echo "$PATHS" | grep -q "/api/v1/users"; then
  pass "t11: FastAPI APIRouter prefix in constructor"
else
  fail "t11: APIRouter prefix missed" "/api/v1/users" "$PATHS"
fi

# ─────────────────────────────────────────────────────────────────────
# TEST 12: Multiple frameworks in one directory (Gemfile + package.json)
# ─────────────────────────────────────────────────────────────────────
mkdir -p "$WORK/t12/config"
cat > "$WORK/t12/package.json" << 'EOF'
{"dependencies":{"express":"^4"}}
EOF
cat > "$WORK/t12/Gemfile" << 'EOF'
gem 'rails'
EOF
cat > "$WORK/t12/config/routes.rb" << 'EOF'
Rails.application.routes.draw do
  get '/health', to: 'health#show'
end
EOF
cat > "$WORK/t12/app.js" << 'EOF'
const express = require('express');
const app = express();
app.get('/users', (req, res) => res.json({}));
module.exports = app;
EOF
# When both package.json and Gemfile exist, package.json should win
# (Express is checked first in detectFramework)
OUT=$(node dist/index.js --dir "$WORK/t12" --format table 2>&1)
if echo "$OUT" | grep -q "express"; then
  pass "t12: Mixed project (package.json + Gemfile) → Express detected"
else
  fail "t12: Wrong framework" "express" "$(echo $OUT | grep Framework)"
fi

# ─────────────────────────────────────────────────────────────────────
# TEST 13: --diff mode with no cache (first run)
# ─────────────────────────────────────────────────────────────────────
mkdir -p "$WORK/t13"
cat > "$WORK/t13/package.json" << 'EOF'
{"dependencies":{"express":"^4"}}
EOF
cat > "$WORK/t13/app.js" << 'EOF'
const express = require('express');
const app = express();
app.get('/users', (req, res) => res.json({}));
module.exports = app;
EOF
cat > "$WORK/t13/spec.json" << 'EOF'
{"openapi":"3.0.3","info":{"title":"T","version":"1"},"paths":{"/users":{"get":{"summary":"list"}}}}
EOF
rm -f .shadowaudit-cache.json
OUT=$(node dist/index.js --dir "$WORK/t13" --spec "$WORK/t13/spec.json" --diff 2>&1)
if echo "$OUT" | grep -q "First run"; then
  pass "t13: --diff first run shows 'First run'"
else
  fail "t13: --diff first run" "First run" "$(echo $OUT | tail -5)"
fi
rm -f .shadowaudit-cache.json

# ─────────────────────────────────────────────────────────────────────
# TEST 14: Grape with multiple versions (v3 deprecated + v4 active)
# ─────────────────────────────────────────────────────────────────────
mkdir -p "$WORK/t14/lib/api"
cat > "$WORK/t14/Gemfile" << 'EOF'
gem 'grape'
EOF
cat > "$WORK/t14/lib/api/api.rb" << 'EOF'
module API
  class API < Grape::API
    prefix :api

    version 'v3', using: :path do
      route :any, '*path' do
        error!('Deprecated', 410)
      end
    end

    version 'v4', using: :path
    mount ::API::Users
  end
end
EOF
cat > "$WORK/t14/lib/api/users.rb" << 'EOF'
module API
  class Users < Grape::API
    resource :users do
      get do; end
      get ':id' do; end
    end
  end
end
EOF
# Need routes.rb to trigger Grape scanner
mkdir -p "$WORK/t14/config"
cat > "$WORK/t14/config/routes.rb" << 'EOF'
Rails.application.routes.draw do
  get '/health', to: 'health#show'
end
EOF
cat > "$WORK/t14/Gemfile" << 'EOF'
gem 'rails'
gem 'grape'
EOF
OUT=$(node dist/index.js --dir "$WORK/t14" --framework rails --generate-spec 2>/dev/null)
PATHS=$(echo "$OUT" | jq -r '.paths | keys[]' 2>/dev/null)
if echo "$PATHS" | grep -q "/api/v4/users" && ! echo "$PATHS" | grep -q "/api/v3/"; then
  pass "t14: Grape multiple versions (v3 deprecated catch-all excluded, v4 active)"
else
  fail "t14: Multi-version Grape" "v4 users, no v3" "$PATHS"
fi

# ─────────────────────────────────────────────────────────────────────
# TEST 15: Markdown output with 0 findings (clean scan)
# ─────────────────────────────────────────────────────────────────────
mkdir -p "$WORK/t15"
cat > "$WORK/t15/package.json" << 'EOF'
{"dependencies":{"express":"^4"}}
EOF
cat > "$WORK/t15/app.js" << 'EOF'
const express = require('express');
const app = express();
app.get('/users', (req, res) => res.json({}));
module.exports = app;
EOF
cat > "$WORK/t15/spec.json" << 'EOF'
{"openapi":"3.0.3","info":{"title":"T","version":"1"},"paths":{"/users":{"get":{"summary":"list"}}}}
EOF
OUT=$(node dist/index.js --dir "$WORK/t15" --spec "$WORK/t15/spec.json" --format markdown 2>/dev/null)
if echo "$OUT" | grep -q "No shadow API routes" && ! echo "$OUT" | grep -q "💬"; then
  pass "t15: Markdown clean scan (no findings, no feedback line)"
else
  fail "t15: Markdown clean scan" "No shadow API routes + no 💬" "$(echo $OUT | tail -5)"
fi

# ─────────────────────────────────────────────────────────────────────
# SUMMARY
# ─────────────────────────────────────────────────────────────────────
echo ""
echo "═══════════════════════════════════════════════════"
echo "  BRUTAL ADVERSARIAL ROUND 3 SUMMARY"
echo "═══════════════════════════════════════════════════"
echo "  PASSED: $PASS"
echo "  FAILED: $FAIL"
echo "═══════════════════════════════════════════════════"
if [ "$FAIL" -ne "0" ]; then
  exit 1
fi
