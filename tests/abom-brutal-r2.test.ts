import { describe, it, expect } from 'vitest';
import { generateABOM, diffABOMs, signABOM, verifyABOM } from '../src/abom';
import { Route, Finding } from '../src/types';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const BASE_OPTS = {
  framework: 'express',
  directory: './src',
  specFile: null as string | null,
  toolVersion: '1.4.0',
  documentedPaths: new Set<string>(),
};

function genKey(): string {
  const { privateKey } = crypto.generateKeyPairSync('ed25519');
  const keyPath = path.join(os.tmpdir(), `abom-r2-${Date.now()}-${Math.random().toString(36).slice(2)}.pem`);
  fs.writeFileSync(keyPath, privateKey.export({ type: 'pkcs8', format: 'pem' }));
  return keyPath;
}

describe('ABOM — BRUTAL QA Round 2 (v1.4.0)', () => {

  it('R2-01: findings filtered to only surviving routes (FIXED)', () => {
    const routes: Route[] = [
      { method: 'GET', path: '/api/users', file: 'vuln.js', line: 1, hasAuth: false },
      { method: 'GET', path: '/api/users', file: 'real.js', line: 2, hasAuth: true },
    ];
    const findings: Finding[] = [
      { route: routes[0], severity: 'CRITICAL', reason: 'no auth' },
    ];
    const manifest = generateABOM(routes, findings, BASE_OPTS);
    expect(manifest.routes.length).toBe(1);
    expect(manifest.routes[0].file).toBe('real.js');
    expect(manifest.findings.length).toBe(1);
    expect(manifest.findings[0].hasAuth).toBe(true);
  });

  it('R2-02: finding riskScore uses correct documented status (FIXED)', () => {
    const route: Route = { method: 'GET', path: '/api/users', file: 'r.js', line: 1, hasAuth: true };
    const findings: Finding[] = [{ route, severity: 'HIGH', reason: 'test' }];
    const manifest = generateABOM([route], findings, {
      ...BASE_OPTS,
      documentedPaths: new Set(['/api/users']),
    });
    expect(manifest.routes[0].riskScore).toBe(0);
    expect(manifest.findings[0].riskScore).toBe(0);
  });

  it('R2-03: raw path syntax change (:id → {id}) silently absorbed in diff (KNOWN LIMITATION)', () => {
    const oldM = generateABOM(
      [{ method: 'GET', path: '/users/:id', file: 'r.js', line: 1, hasAuth: true }],
      [], BASE_OPTS,
    );
    const newM = generateABOM(
      [{ method: 'GET', path: '/users/{id}', file: 'r.js', line: 1, hasAuth: true }],
      [], BASE_OPTS,
    );
    const diff = diffABOMs(oldM, newM);
    expect(diff.added.length).toBe(0);
    expect(diff.removed.length).toBe(0);
    expect(oldM.routes[0].path).not.toBe(newM.routes[0].path);
  });

  it('R2-04: ANY method routes pass through ABOM filter (KNOWN LIMITATION)', () => {
    const route: Route = { method: 'ANY', path: '/api/admin', file: 'r.js', line: 1, hasAuth: false };
    const manifest = generateABOM([route], [], BASE_OPTS);
    expect(manifest.routes.length).toBe(1);
    expect(manifest.routes[0].method).toBe('ANY');
  });

  it('R2-05: ANY and GET on same path are NOT deduplicated (KNOWN LIMITATION)', () => {
    const routes: Route[] = [
      { method: 'ANY', path: '/api/users', file: 'r.js', line: 1, hasAuth: false },
      { method: 'GET', path: '/api/users', file: 'r.js', line: 2, hasAuth: true },
    ];
    const manifest = generateABOM(routes, [], BASE_OPTS);
    expect(manifest.routes.length).toBe(2);
  });

  it('R2-06: route ID changes when dedup replaces a route (KNOWN LIMITATION — ID includes file:line)', () => {
    const routeA: Route = { method: 'GET', path: '/api/users', file: 'vuln.js', line: 1, hasAuth: false };
    const routeB: Route = { method: 'GET', path: '/api/users', file: 'real.js', line: 2, hasAuth: true };
    const oldM = generateABOM([routeA], [], BASE_OPTS);
    const newM = generateABOM([routeA, routeB], [], BASE_OPTS);
    expect(oldM.routes[0].id).not.toBe(newM.routes[0].id);
  });

  it('R2-07: signABOM now signs tool and toolVersion (FIXED)', () => {
    const keyPath = genKey();
    let manifest = generateABOM(
      [{ method: 'GET', path: '/x', file: 'r.js', line: 1, hasAuth: true }],
      [], { ...BASE_OPTS, toolVersion: '1.4.0' },
    );
    manifest = signABOM(manifest, keyPath);
    expect(verifyABOM(manifest)).toBe(true);
    const tampered = JSON.parse(JSON.stringify(manifest));
    tampered.toolVersion = '9.9.9';
    expect(verifyABOM(tampered)).toBe(false);
    fs.unlinkSync(keyPath);
  });

  it('R2-08: method casing change (get → GET) produces 0 diff changes (KNOWN LIMITATION)', () => {
    const oldM = generateABOM(
      [{ method: 'get', path: '/users', file: 'r.js', line: 1, hasAuth: true }],
      [], BASE_OPTS,
    );
    const newM = generateABOM(
      [{ method: 'GET', path: '/users', file: 'r.js', line: 1, hasAuth: true }],
      [], BASE_OPTS,
    );
    const diff = diffABOMs(oldM, newM);
    expect(diff.added.length).toBe(0);
    expect(diff.removed.length).toBe(0);
  });

  it('R2-09: both hasAuth:false → first wins, stale file:line reported (KNOWN LIMITATION)', () => {
    const routes: Route[] = [
      { method: 'GET', path: '/api/users', file: 'old.js', line: 1, hasAuth: false },
      { method: 'GET', path: '/api/users', file: 'new.js', line: 50, hasAuth: false },
    ];
    const manifest = generateABOM(routes, [], BASE_OPTS);
    expect(manifest.routes.length).toBe(1);
    expect(manifest.routes[0].file).toBe('old.js');
  });

  it('R2-10: documented status no longer depends on which route wins dedup (FIXED)', () => {
    const documentedPaths = new Set(['/users/']);
    const routes: Route[] = [
      { method: 'GET', path: '/users/', file: 'vuln.js', line: 1, hasAuth: false },
      { method: 'GET', path: '/users', file: 'real.js', line: 2, hasAuth: true },
    ];
    const manifest = generateABOM(routes, [], { ...BASE_OPTS, documentedPaths });
    expect(manifest.routes.length).toBe(1);
    expect(manifest.routes[0].file).toBe('real.js');
    expect(manifest.routes[0].documented).toBe(true);
  });
});
