import { describe, it, expect } from 'vitest';
import { extractCBVRoutes } from '../../src/scanners/django';

describe('Django CBV (class-based views)', () => {
  it('ModelViewSet generates all 6 CRUD routes', () => {
    const code = `
from rest_framework import viewsets
from rest_framework.routers import DefaultRouter

class UserViewSet(viewsets.ModelViewSet):
    queryset = User.objects.all()

router = DefaultRouter()
router.register(r'users', UserViewSet)
`;
    const routes = extractCBVRoutes(code, 'urls.py');

    expect(routes).toHaveLength(6);
    const methods = routes.map(r => r.method).sort();
    expect(methods).toEqual(['DELETE', 'GET', 'GET', 'PATCH', 'POST', 'PUT']);
    // List routes
    expect(routes.some(r => r.method === 'GET' && r.path === '/users/')).toBe(true);
    expect(routes.some(r => r.method === 'POST' && r.path === '/users/')).toBe(true);
    // Detail routes
    expect(routes.some(r => r.method === 'GET' && r.path === '/users/{pk}/')).toBe(true);
    expect(routes.some(r => r.method === 'PUT' && r.path === '/users/{pk}/')).toBe(true);
    expect(routes.some(r => r.method === 'PATCH' && r.path === '/users/{pk}/')).toBe(true);
    expect(routes.some(r => r.method === 'DELETE' && r.path === '/users/{pk}/')).toBe(true);
  });

  it('ModelViewSet with permission_classes → hasAuth true', () => {
    const code = `
from rest_framework import viewsets
from rest_framework.permissions import IsAuthenticated

class UserViewSet(viewsets.ModelViewSet):
    queryset = User.objects.all()
    permission_classes = [IsAuthenticated]

router = DefaultRouter()
router.register(r'users', UserViewSet)
`;
    const routes = extractCBVRoutes(code, 'urls.py');

    expect(routes).toHaveLength(6);
    expect(routes.every(r => r.hasAuth === true)).toBe(true);
  });

  it('ModelViewSet with AllowAny → hasAuth false', () => {
    const code = `
from rest_framework import viewsets
from rest_framework.permissions import AllowAny

class PublicViewSet(viewsets.ModelViewSet):
    queryset = Public.objects.all()
    permission_classes = [AllowAny]

router = DefaultRouter()
router.register(r'public', PublicViewSet)
`;
    const routes = extractCBVRoutes(code, 'urls.py');

    expect(routes).toHaveLength(6);
    expect(routes.every(r => r.hasAuth === false)).toBe(true);
  });

  it('APIView with get+post methods detected', () => {
    const code = `
from rest_framework.views import APIView
from rest_framework.permissions import IsAuthenticated

class UserListView(APIView):
    permission_classes = [IsAuthenticated]
    
    def get(self, request):
        pass
    
    def post(self, request):
        pass

urlpatterns = [
    path('users/', UserListView.as_view()),
]
`;
    const routes = extractCBVRoutes(code, 'urls.py');

    expect(routes).toHaveLength(2);
    expect(routes[0].method).toBe('GET');
    expect(routes[0].path).toBe('/users/');
    expect(routes[0].hasAuth).toBe(true);
    expect(routes[1].method).toBe('POST');
    expect(routes[1].path).toBe('/users/');
    expect(routes[1].hasAuth).toBe(true);
  });

  it('ListCreateAPIView → GET+POST only', () => {
    const code = `
from rest_framework.generics import ListCreateAPIView

class ArticleListView(ListCreateAPIView):
    pass

urlpatterns = [
    path('articles/', ArticleListView.as_view()),
]
`;
    const routes = extractCBVRoutes(code, 'urls.py');

    expect(routes).toHaveLength(2);
    expect(routes.some(r => r.method === 'GET' && r.path === '/articles/')).toBe(true);
    expect(routes.some(r => r.method === 'POST' && r.path === '/articles/')).toBe(true);
  });

  it('RetrieveUpdateDestroyAPIView → 4 methods', () => {
    const code = `
from rest_framework.generics import RetrieveUpdateDestroyAPIView

class ArticleDetailView(RetrieveUpdateDestroyAPIView):
    pass

urlpatterns = [
    path('articles/<int:pk>/', ArticleDetailView.as_view()),
]
`;
    const routes = extractCBVRoutes(code, 'urls.py');

    expect(routes).toHaveLength(4);
    const methods = routes.map(r => r.method).sort();
    expect(methods).toEqual(['DELETE', 'GET', 'PATCH', 'PUT']);
    expect(routes.every(r => r.path === '/articles/{pk}/')).toBe(true);
  });

  it('CBV results merged with FBV results, no duplicates', async () => {
    const { parseRoutesFromDjangoFile } = await import('../../src/scanners/django');
    const code = `
from django.urls import path
from rest_framework import viewsets
from rest_framework.routers import DefaultRouter
from rest_framework.permissions import IsAuthenticated
from . import views

class UserViewSet(viewsets.ModelViewSet):
    permission_classes = [IsAuthenticated]

router = DefaultRouter()
router.register(r'users', UserViewSet)

urlpatterns = [
    path('health/', views.health_check),
] + router.urls
`;
    const routes = await parseRoutesFromDjangoFile(code, 'urls.py', []);

    // 6 from ModelViewSet + 1 from path() = 7 total
    expect(routes).toHaveLength(7);
    // The path() route should be there
    expect(routes.some(r => r.path === '/health/' && r.method === 'GET')).toBe(true);
    // The ViewSet routes should be there
    expect(routes.some(r => r.path === '/users/' && r.method === 'GET')).toBe(true);
    expect(routes.some(r => r.path === '/users/{pk}/' && r.method === 'DELETE')).toBe(true);
  });
});
