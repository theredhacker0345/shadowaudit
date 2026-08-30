import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import * as path from 'path';
import { spawnSync } from 'child_process';

/**
 * v1.9.1 regression tests — ancestor-aware framework auto-detection.
 *
 * v1.9.0 shipped a quickstart-breaking bug: detectFramework() only checked
 * the --dir itself, so `shadowaudit --dir ./src` on a standard layout
 * (package.json at the repo ROOT) failed with "Could not auto-detect
 * framework" + exit 2. The README's own 30-second quickstart was broken.
 *
 * detectFrameworkSmart() (v1.9.1) resolves the framework by:
 *   1. scan dir itself (nearest marker wins)
 *   2. ancestor chain, nearest-first, max 5 levels
 *   3. cwd fallback
 */
describe('v1.9.1 ancestor-aware framework auto-detection', () => {
  const tmpDirs: string[] = [];

  afterEach(() => {
    while (tmpDirs.length > 0) {
      const dir = tmpDirs.pop()!;
      try { rmSync(dir, { recursive: true, force: true }); } catch {}
    }
  });

  function makeTmpDir(): string {
    const dir = mkdtempSync(path.join(tmpdir(), 'shadowaudit-detect-'));
    tmpDirs.push(dir);
    return dir;
  }

  function runCLI(args: string, cwd: string): { stdout: string; stderr: string; exitCode: number } {
    const distPath = path.resolve(__dirname, '../dist/index.js');
    const result = spawnSync(`node "${distPath}" ${args}`, {
      cwd,
      encoding: 'utf-8',
      timeout: 30000,
      shell: true,
    });
    return {
      stdout: result.stdout || '',
      stderr: result.stderr || '',
      exitCode: result.status ?? 1,
    };
  }

  it('README quickstart: --dir ./src with package.json at repo root auto-detects express', () => {
    // Standard layout: package.json + openapi at root, sources in ./src.
    const root = makeTmpDir();
    mkdirSync(path.join(root, 'src'));
    writeFileSync(
      path.join(root, 'package.json'),
      '{"name":"fixture","dependencies":{"express":"^4.18.0"}}',
    );
    writeFileSync(
      path.join(root, 'src', 'routes.js'),
      `const express = require('express');
const router = express.Router();
router.get('/public/products', (req, res) => res.json([]));
router.get('/admin/debug', (req, res) => res.json({}));
module.exports = router;
`,
    );

    // v1.9.0: exit 2 "Could not auto-detect framework". v1.9.1: works.
    const result = runCLI('--dir ./src --format json', root);
    expect(result.exitCode).toBe(0);
    const output = JSON.parse(result.stdout || '{}');
    expect(output.scanMeta?.framework).toBe('express');
    expect(output.scannedRoutes?.length).toBe(2);
  });

  it('monorepo: nested package marker wins over root marker (NestJS over Express)', () => {
    // Root declares express (e.g. tooling), packages/api declares @nestjs/core.
    // Scanning packages/api/src must resolve nestjs — nearest marker wins.
    const root = makeTmpDir();
    mkdirSync(path.join(root, 'packages', 'api', 'src'), { recursive: true });
    writeFileSync(
      path.join(root, 'package.json'),
      '{"name":"monorepo","dependencies":{"express":"^4"}}',
    );
    writeFileSync(
      path.join(root, 'packages', 'api', 'package.json'),
      '{"name":"api","dependencies":{"@nestjs/core":"^10"}}',
    );
    writeFileSync(
      path.join(root, 'packages', 'api', 'src', 'app.controller.ts'),
      `import { Controller, Get } from '@nestjs/common';
@Controller('cats')
export class CatsController {
  @Get()
  findAll() { return []; }
}
`,
    );

    const result = runCLI('--dir ./packages/api/src --format json', root);
    expect(result.exitCode).toBe(0);
    const output = JSON.parse(result.stdout || '{}');
    expect(output.scanMeta?.framework).toBe('nestjs');
    expect(output.scannedRoutes?.length).toBe(1);
    expect(output.scannedRoutes[0].path).toBe('/cats');
  });

  it('python project: --dir ./app with requirements.txt at repo root auto-detects fastapi', () => {
    const root = makeTmpDir();
    mkdirSync(path.join(root, 'app'));
    writeFileSync(path.join(root, 'requirements.txt'), 'fastapi==0.110.0\nuvicorn\n');
    writeFileSync(
      path.join(root, 'app', 'main.py'),
      `from fastapi import FastAPI
app = FastAPI()

@app.get("/public/items")
def list_items():
    return []

@app.get("/admin/secret")
def secret():
    return {}
`,
    );

    const result = runCLI('--dir ./app --format json', root);
    expect(result.exitCode).toBe(0);
    const output = JSON.parse(result.stdout || '{}');
    expect(output.scanMeta?.framework).toBe('fastapi');
    expect(output.scannedRoutes?.length).toBe(2);
  });

  it('cwd fallback: scan dir outside cwd resolves markers from cwd', () => {
    // cwd has the package.json; the scan dir is a sibling with no markers
    // anywhere in its own ancestor chain (under os.tmpdir()).
    const workdir = makeTmpDir();
    const scanDir = makeTmpDir();
    writeFileSync(
      path.join(workdir, 'package.json'),
      '{"name":"cwd-fallback","dependencies":{"express":"^4"}}',
    );
    writeFileSync(
      path.join(scanDir, 'routes.js'),
      `const express = require('express');
const router = express.Router();
router.get('/things', (req, res) => res.json([]));
module.exports = router;
`,
    );

    const result = runCLI(`--dir ${scanDir} --format json`, workdir);
    expect(result.exitCode).toBe(0);
    const output = JSON.parse(result.stdout || '{}');
    expect(output.scanMeta?.framework).toBe('express');
  });

  it('still exits 2 with a clear error when NO markers exist anywhere', () => {
    // No package.json/requirements/Gemfile/pom in scan dir, its ancestors,
    // or cwd → the pre-v1.9.1 failure mode must be preserved (exit 2).
    const cwd = makeTmpDir();
    const scanDir = makeTmpDir();
    writeFileSync(path.join(scanDir, 'routes.js'), '// no framework markers\n');

    const result = runCLI(`--dir ${scanDir}`, cwd);
    expect(result.exitCode).toBe(2);
    expect(result.stderr + result.stdout).toContain('Could not auto-detect framework');
  });
});
