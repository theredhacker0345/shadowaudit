import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import * as path from 'path';
import { spawnSync } from 'child_process';

/**
 * v3.0.1 regression tests — content-sniffing framework auto-detection.
 *
 * v3.0.0 shipped a first-run-breaking bug: detection only read marker FILES
 * (package.json, requirements.txt, Gemfile, pom.xml, …), so a project that
 * declares its framework only in source — a bare app.js with
 * require('express'), a main.py with `from fastapi import` — failed with
 * "Could not auto-detect framework" + exit 2 at the exact install→try moment.
 *
 * detectFrameworkSmart() now ends with a content sniff (after every
 * marker-file check), so the resolution order is:
 *   1. explicit --framework (always wins)
 *   2. marker files in the scan dir, ancestor chain (max 5), then cwd
 *   3. source sniff of the scan dir (first 200 files, 64KB each)
 *   4. exit 2 with the unchanged error when nothing is recognizable
 */
describe('v3.0.1 content-sniffing framework auto-detection fallback', () => {
  const tmpDirs: string[] = [];

  afterEach(() => {
    while (tmpDirs.length > 0) {
      const dir = tmpDirs.pop()!;
      try { rmSync(dir, { recursive: true, force: true }); } catch {}
    }
  });

  function makeTmpDir(): string {
    const dir = mkdtempSync(path.join(tmpdir(), 'shadowaudit-sniff-'));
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

  it('bare app.js with require("express") and no package.json auto-detects express', () => {
    const dir = makeTmpDir();
    writeFileSync(
      path.join(dir, 'app.js'),
      `const express = require('express');
const app = express();
app.get('/public/hello', (req, res) => res.json({}));
app.listen(3000);
`,
    );

    const result = runCLI('--dir . --format json', dir);
    expect(result.exitCode).toBe(0);
    const output = JSON.parse(result.stdout || '{}');
    expect(output.scanMeta?.framework).toBe('express');
    expect(output.scannedRoutes?.length).toBe(1);
    expect(output.scannedRoutes[0].path).toBe('/public/hello');
  });

  it('bare main.py with `from fastapi import` and no requirements.txt auto-detects fastapi', () => {
    const dir = makeTmpDir();
    writeFileSync(
      path.join(dir, 'main.py'),
      `from fastapi import FastAPI
app = FastAPI()

@app.get("/public/items")
def list_items():
    return []
`,
    );

    const result = runCLI('--dir . --format json', dir);
    expect(result.exitCode).toBe(0);
    const output = JSON.parse(result.stdout || '{}');
    expect(output.scanMeta?.framework).toBe('fastapi');
    expect(output.scannedRoutes?.length).toBe(1);
    expect(output.scannedRoutes[0].path).toBe('/public/items');
  });

  it('still exits 2 with the unchanged error when nothing is recognizable', () => {
    // A source file the sniff reads but finds no framework signature in —
    // the pre-v3.0.1 failure mode must be preserved verbatim.
    const dir = makeTmpDir();
    writeFileSync(path.join(dir, 'app.js'), '// plain script, no framework\nconsole.log(1);\n');

    const result = runCLI('--dir .', dir);
    expect(result.exitCode).toBe(2);
    expect(result.stderr + result.stdout).toContain(
      'Could not auto-detect framework. Use --framework express|fastapi|django|flask|nestjs|rails|grape|springboot',
    );
  });

  it('explicit --framework wins over source sniffing', () => {
    // The code says express, the operator says fastapi — the flag wins.
    const dir = makeTmpDir();
    writeFileSync(
      path.join(dir, 'app.js'),
      `const express = require('express');
const app = express();
app.get('/hello', (req, res) => res.json({}));
`,
    );

    const result = runCLI('--dir . --framework fastapi --format json', dir);
    expect(result.exitCode).toBe(0);
    const output = JSON.parse(result.stdout || '{}');
    expect(output.scanMeta?.framework).toBe('fastapi');
  });
});
