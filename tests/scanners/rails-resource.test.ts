import { describe, it, expect } from 'vitest';
import {
  expandPluralResource,
  expandSingularResource,
  parseOnlyExcept,
  getResourcePathSegment,
  PLURAL_RESOURCE_ROUTES,
  SINGULAR_RESOURCE_ROUTES,
} from '../../src/scanners/rails-resource';

/**
 * v0.8.0 tests for the Rails resource expansion helper.
 *
 * This is the most bug-prone part of the scanner — every route-table bug
 * traces back to here. We test every modifier combination.
 */
describe('Rails resource expansion', () => {
  describe('PLURAL_RESOURCE_ROUTES constant', () => {
    it('has 8 standard routes (7 actions, PATCH+PUT both map to update)', () => {
      expect(PLURAL_RESOURCE_ROUTES).toHaveLength(8);
    });

    it('includes all 7 standard REST actions', () => {
      const actions = new Set(PLURAL_RESOURCE_ROUTES.map((r) => r.action));
      expect(actions).toEqual(new Set([
        'index', 'create', 'new', 'show', 'edit', 'update', 'destroy',
      ]));
    });

    it('has correct methods for each action', () => {
      const indexRoute = PLURAL_RESOURCE_ROUTES.find((r) => r.action === 'index');
      expect(indexRoute?.method).toBe('GET');
      expect(indexRoute?.pathSuffix).toBe('');

      const showRoute = PLURAL_RESOURCE_ROUTES.find((r) => r.action === 'show');
      expect(showRoute?.method).toBe('GET');
      expect(showRoute?.pathSuffix).toBe('/:id');

      const destroyRoute = PLURAL_RESOURCE_ROUTES.find((r) => r.action === 'destroy');
      expect(destroyRoute?.method).toBe('DELETE');
      expect(destroyRoute?.pathSuffix).toBe('/:id');

      const updateRoutes = PLURAL_RESOURCE_ROUTES.filter((r) => r.action === 'update');
      expect(updateRoutes).toHaveLength(2);
      expect(updateRoutes.map((r) => r.method).sort()).toEqual(['PATCH', 'PUT']);
    });
  });

  describe('SINGULAR_RESOURCE_ROUTES constant', () => {
    it('has 7 standard routes (no index action — singular has no collection)', () => {
      expect(SINGULAR_RESOURCE_ROUTES).toHaveLength(7);
    });

    it('does NOT include index action', () => {
      const actions = SINGULAR_RESOURCE_ROUTES.map((r) => r.action);
      expect(actions).not.toContain('index');
    });

    it('has no :id in paths (singular has no identifier)', () => {
      for (const r of SINGULAR_RESOURCE_ROUTES) {
        expect(r.pathSuffix).not.toContain(':id');
      }
    });
  });

  describe('expandPluralResource', () => {
    it('expands resources :users into 8 routes by default', () => {
      const routes = expandPluralResource('users', '');
      expect(routes).toHaveLength(8);
    });

    it('applies only: :show filter', () => {
      const routes = expandPluralResource('users', 'only: :show');
      expect(routes).toHaveLength(1);
      expect(routes[0].action).toBe('show');
      expect(routes[0].method).toBe('GET');
    });

    it('applies only: [:show, :index] filter (array form)', () => {
      const routes = expandPluralResource('users', 'only: [:show, :index]');
      expect(routes).toHaveLength(2);
      const actions = routes.map((r) => r.action).sort();
      expect(actions).toEqual(['index', 'show']);
    });

    it('applies only: %i[show index] filter (percent-i form)', () => {
      const routes = expandPluralResource('users', 'only: %i[show index]');
      expect(routes).toHaveLength(2);
      const actions = routes.map((r) => r.action).sort();
      expect(actions).toEqual(['index', 'show']);
    });

    it('applies except: :update filter (removes PATCH+PUT)', () => {
      const routes = expandPluralResource('users', 'except: :update');
      expect(routes).toHaveLength(6); // 8 - 2 (PATCH+PUT both map to update)
      expect(routes.map((r) => r.action)).not.toContain('update');
    });

    it('applies path: modifier (renames URL segment)', () => {
      const routes = expandPluralResource('accounts', "path: 'users'");
      // _pathSegment should be 'users' not 'accounts'
      const segment = getResourcePathSegment(routes[0], 'accounts');
      expect(segment).toBe('users');
    });

    it('applies param: modifier (renames :id parameter)', () => {
      const routes = expandPluralResource('accounts', 'param: :username');
      const showRoute = routes.find((r) => r.action === 'show');
      expect(showRoute?.pathSuffix).toBe('/:username');

      const editRoute = routes.find((r) => r.action === 'edit');
      expect(editRoute?.pathSuffix).toBe('/:username/edit');
    });

    it('combines only: + path: + param: modifiers', () => {
      const routes = expandPluralResource('accounts', "only: [:show, :update], path: 'users', param: :username");
      expect(routes).toHaveLength(3); // show + PATCH update + PUT update

      const showRoute = routes.find((r) => r.action === 'show');
      expect(showRoute?.pathSuffix).toBe('/:username');

      const segment = getResourcePathSegment(routes[0], 'accounts');
      expect(segment).toBe('users');
    });

    it('handles empty string modifiers', () => {
      const routes = expandPluralResource('posts', '');
      expect(routes).toHaveLength(8);
      // No _pathSegment override — falls back to resource name
      const segment = getResourcePathSegment(routes[0], 'posts');
      expect(segment).toBe('posts');
    });
  });

  describe('expandSingularResource', () => {
    it('expands resource :session into 7 routes by default', () => {
      const routes = expandSingularResource('session', '');
      expect(routes).toHaveLength(7);
    });

    it('applies only: [:show, :create] filter', () => {
      const routes = expandSingularResource('session', 'only: [:show, :create]');
      expect(routes).toHaveLength(2);
      const actions = routes.map((r) => r.action).sort();
      expect(actions).toEqual(['create', 'show']);
    });

    it('applies except: :destroy filter', () => {
      const routes = expandSingularResource('session', 'except: :destroy');
      expect(routes).toHaveLength(6);
      expect(routes.map((r) => r.action)).not.toContain('destroy');
    });

    it('applies path: modifier', () => {
      const routes = expandSingularResource('instance_actor', "path: 'actor'");
      const segment = getResourcePathSegment(routes[0], 'instance_actor');
      expect(segment).toBe('actor');
    });

    it('does NOT add :id to paths (singular has no identifier)', () => {
      const routes = expandSingularResource('inbox', '');
      for (const r of routes) {
        expect(r.pathSuffix).not.toContain(':id');
      }
    });
  });

  describe('parseOnlyExcept', () => {
    it('parses only: :show (single symbol)', () => {
      const result = parseOnlyExcept('only: :show');
      expect(result?.only).toEqual(new Set(['show']));
      expect(result?.except).toBeUndefined();
    });

    it('parses only: [:show, :index] (array form)', () => {
      const result = parseOnlyExcept('only: [:show, :index]');
      expect(result?.only).toEqual(new Set(['show', 'index']));
    });

    it('parses only: %i[show index create] (percent-i form)', () => {
      const result = parseOnlyExcept('only: %i[show index create]');
      expect(result?.only).toEqual(new Set(['show', 'index', 'create']));
    });

    it('parses except: :destroy', () => {
      const result = parseOnlyExcept('except: :destroy');
      expect(result?.except).toEqual(new Set(['destroy']));
      expect(result?.only).toBeUndefined();
    });

    it('parses both only: and except: together', () => {
      const result = parseOnlyExcept('only: [:show, :index], except: :destroy');
      expect(result?.only).toEqual(new Set(['show', 'index']));
      expect(result?.except).toEqual(new Set(['destroy']));
    });

    it('returns null when no only/except present', () => {
      expect(parseOnlyExcept("path: 'users'")).toBeNull();
      expect(parseOnlyExcept('param: :username')).toBeNull();
      expect(parseOnlyExcept('')).toBeNull();
    });
  });

  describe('getResourcePathSegment', () => {
    it('returns resource name when no override', () => {
      const routes = expandPluralResource('users', '');
      expect(getResourcePathSegment(routes[0], 'users')).toBe('users');
    });

    it('returns overridden path segment', () => {
      const routes = expandPluralResource('accounts', "path: 'users'");
      expect(getResourcePathSegment(routes[0], 'accounts')).toBe('users');
    });
  });
});
