import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import * as path from 'path';
import { scanDjango, parseRoutesFromDjangoFile } from '../../src/scanners/django';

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

describe('Django scanner', () => {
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
    const dir = mkdtempSync(path.join(tmpdir(), 'shadowaudit-django-'));
    tmpDirs.push(dir);
    return dir;
  }

  it('detects basic path() routes', async () => {
    const code = `
from django.urls import path
from . import views

urlpatterns = [
    path('users/', views.UserList),
    path('products/', views.ProductList),
]
`;
    const routes = await parseRoutesFromDjangoFile(code, 'urls.py', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(2);
    expect(routes[0].method).toBe('GET');
    expect(routes[0].path).toBe('/users/');
    expect(routes[1].method).toBe('GET');
    expect(routes[1].path).toBe('/products/');
  });

  it('converts Django param syntax to OpenAPI {param}', async () => {
    const code = `
from django.urls import path
from . import views

urlpatterns = [
    path('users/<int:pk>/', views.UserDetail),
]
`;
    const routes = await parseRoutesFromDjangoFile(code, 'urls.py', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(1);
    expect(routes[0].path).toBe('/users/{pk}/');
  });

  it('handles re_path regex patterns', async () => {
    const code = `
from django.urls import re_path
from . import views

urlpatterns = [
    re_path(r'^api/items/$', views.ItemList),
]
`;
    const routes = await parseRoutesFromDjangoFile(code, 'urls.py', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(1);
    expect(routes[0].path).toBe('/api/items/');
  });

  it('detects DRF router.register and generates 6 standard routes', async () => {
    const code = `
from rest_framework.routers import DefaultRouter
from .views import ArticleViewSet

router = DefaultRouter()
router.register(r'articles', ArticleViewSet)

urlpatterns = router.urls
`;
    const routes = await parseRoutesFromDjangoFile(code, 'urls.py', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(6);
    const methods = routes.map((r) => r.method).sort();
    expect(methods).toEqual(['DELETE', 'GET', 'GET', 'PATCH', 'POST', 'PUT']);
    // List routes
    expect(routes.some((r) => r.method === 'GET' && r.path === '/articles/')).toBe(true);
    expect(routes.some((r) => r.method === 'POST' && r.path === '/articles/')).toBe(true);
    // Detail routes
    expect(routes.some((r) => r.method === 'GET' && r.path === '/articles/{pk}/')).toBe(true);
    expect(routes.some((r) => r.method === 'PUT' && r.path === '/articles/{pk}/')).toBe(true);
    expect(routes.some((r) => r.method === 'PATCH' && r.path === '/articles/{pk}/')).toBe(true);
    expect(routes.some((r) => r.method === 'DELETE' && r.path === '/articles/{pk}/')).toBe(true);
  });

  it('detects @login_required auth', async () => {
    const code = `
from django.urls import path
from django.contrib.auth.decorators import login_required

@login_required
def admin_view(request):
    pass

urlpatterns = [
    path('admin/', admin_view),
]
`;
    const routes = await parseRoutesFromDjangoFile(code, 'urls.py', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(1);
    expect(routes[0].hasAuth).toBe(true);
  });

  it('detects IsAuthenticated in view class', async () => {
    const code = `
from django.urls import path
from rest_framework.views import APIView
from rest_framework.permissions import IsAuthenticated

class SecureView(APIView):
    permission_classes = [IsAuthenticated]
    def get(self, request):
        pass

urlpatterns = [
    path('secure/', SecureView.as_view()),
]
`;
    const routes = await parseRoutesFromDjangoFile(code, 'urls.py', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(1);
    expect(routes[0].hasAuth).toBe(true);
  });

  it('public view has hasAuth false', async () => {
    const code = `
from django.urls import path
from django.http import HttpResponse

def public_view(request):
    return HttpResponse('ok')

urlpatterns = [
    path('public/', public_view),
]
`;
    const routes = await parseRoutesFromDjangoFile(code, 'urls.py', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(1);
    expect(routes[0].hasAuth).toBe(false);
  });

  it('normalizes path to start with /', async () => {
    const code = `
from django.urls import path
from . import views

urlpatterns = [
    path('api/users/', views.UserList),
]
`;
    const routes = await parseRoutesFromDjangoFile(code, 'urls.py', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(1);
    expect(routes[0].path).toBe('/api/users/');
    expect(routes[0].path.startsWith('/')).toBe(true);
  });

  it('excludes test urls files', async () => {
    const tmpDir = makeTmpDir();
    writeFileSync(
      path.join(tmpDir, 'urls.py'),
      `from django.urls import path\nfrom . import views\nurlpatterns = [path('real/', views.real)]\n`,
    );
    writeFileSync(
      path.join(tmpDir, 'test_urls.py'),
      `from django.urls import path\nfrom . import views\nurlpatterns = [path('test/', views.test)]\n`,
    );

    const routes = await scanDjango(tmpDir, [], DEFAULT_PATTERNS);

    // test_urls.py is excluded by the test_ prefix
    expect(routes).toHaveLength(1);
    expect(routes[0].path).toBe('/real/');
  });

  it('handles include() without crashing', async () => {
    const code = `
from django.urls import path, include
from . import views

urlpatterns = [
    path('api/', include('myapp.urls')),
    path('users/', views.UserList),
]
`;
    const routes = await parseRoutesFromDjangoFile(code, 'urls.py', DEFAULT_PATTERNS);

    // include() is skipped — only the direct path() is extracted
    expect(routes).toHaveLength(1);
    expect(routes[0].path).toBe('/users/');
  });

  // ─── v0.3.1: include() prefix application ─────────────────────────────

  it('applies include() prefix to routes in included file', async () => {
    const tmpDir = makeTmpDir();
    const myappDir = path.join(tmpDir, 'myapp');
    mkdirSync(myappDir, { recursive: true });

    // Root urls.py — includes myapp.urls with prefix 'api/'
    writeFileSync(
      path.join(tmpDir, 'urls.py'),
      `from django.urls import path, include
urlpatterns = [
    path('api/', include('myapp.urls')),
]
`,
    );

    // myapp/urls.py — defines routes without prefix
    writeFileSync(
      path.join(myappDir, 'urls.py'),
      `from django.urls import path
from . import views
urlpatterns = [
    path('users/', views.UserList),
    path('products/', views.ProductList),
]
`,
    );

    const routes = await scanDjango(tmpDir, [], DEFAULT_PATTERNS);

    expect(routes).toHaveLength(2);
    // Both routes should have /api prefix applied
    expect(routes.some((r) => r.path === '/api/users/')).toBe(true);
    expect(routes.some((r) => r.path === '/api/products/')).toBe(true);
  });

  // ─── v0.3.1: cross-file auth detection ───────────────────────────────

  it('detects auth in views.py via cross-file reference', async () => {
    const tmpDir = makeTmpDir();

    // urls.py — references views.SecureView
    writeFileSync(
      path.join(tmpDir, 'urls.py'),
      `from django.urls import path
from . import views
urlpatterns = [
    path('secure/', views.SecureView.as_view()),
]
`,
    );

    // views.py — has IsAuthenticated permission_classes
    writeFileSync(
      path.join(tmpDir, 'views.py'),
      `from rest_framework.views import APIView
from rest_framework.permissions import IsAuthenticated

class SecureView(APIView):
    permission_classes = [IsAuthenticated]
    def get(self, request):
        pass
`,
    );

    const routes = await scanDjango(tmpDir, [], DEFAULT_PATTERNS);

    expect(routes).toHaveLength(1);
    expect(routes[0].hasAuth).toBe(true);
  });

  it('detects @login_required in views.py via cross-file reference', async () => {
    const tmpDir = makeTmpDir();

    writeFileSync(
      path.join(tmpDir, 'urls.py'),
      `from django.urls import path
from . import views
urlpatterns = [
    path('admin/', views.admin_view),
]
`,
    );

    writeFileSync(
      path.join(tmpDir, 'views.py'),
      `from django.contrib.auth.decorators import login_required

@login_required
def admin_view(request):
    pass
`,
    );

    const routes = await scanDjango(tmpDir, [], DEFAULT_PATTERNS);

    expect(routes).toHaveLength(1);
    expect(routes[0].hasAuth).toBe(true);
  });
});
