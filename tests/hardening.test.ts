import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import * as path from 'path';
import { execSync, spawnSync } from 'child_process';

/**
 * v1.0.1 hardening tests — exit codes, spec validation, --ignore-paths,
 * NestJS @Version(), Express deep router chains.
 *
 * These are integration tests that run the actual CLI binary.
 */
describe('v1.0.1 hardening: exit codes + spec validation', () => {
  const tmpDirs: string[] = [];

  afterEach(() => {
    while (tmpDirs.length > 0) {
      const dir = tmpDirs.pop()!;
      try { rmSync(dir, { recursive: true, force: true }); } catch {}
    }
  });

  function makeTmpDir(): string {
    const dir = mkdtempSync(path.join(tmpdir(), 'shadowaudit-hardening-'));
    tmpDirs.push(dir);
    return dir;
  }

  function runCLI(args: string, cwd?: string): { stdout: string; stderr: string; exitCode: number } {
    const distPath = path.resolve(__dirname, '../dist/index.js');
    const projectRoot = path.resolve(__dirname, '..');
    const result = spawnSync(`node "${distPath}" ${args}`, {
      cwd: cwd || projectRoot,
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

  // ─── Exit code 2 for tool errors ────────────────────────────────

  it('exits 2 when spec file does not exist', () => {
    const dir = makeTmpDir();
    mkdirSync(path.join(dir, 'routes'), { recursive: true });
    writeFileSync(path.join(dir, 'package.json'), '{"dependencies":{"express":"^4"}}');
    writeFileSync(path.join(dir, 'app.js'), 'const express=require("express");const app=express();app.get("/users",(r,s)=>s.json({}));module.exports=app;');

    const result = runCLI(`--dir ${dir} --spec /nonexistent/spec.json --format json`, dir);
    expect(result.exitCode).toBe(2);
    expect(result.stderr + result.stdout).toContain('Spec file not found');
  });

  it('exits 2 when spec file is invalid JSON', () => {
    const dir = makeTmpDir();
    mkdirSync(path.join(dir, 'routes'), { recursive: true });
    writeFileSync(path.join(dir, 'package.json'), '{"dependencies":{"express":"^4"}}');
    writeFileSync(path.join(dir, 'app.js'), 'const express=require("express");const app=express();app.get("/users",(r,s)=>s.json({}));module.exports=app;');
    writeFileSync(path.join(dir, 'bad.json'), '{broken json');

    const result = runCLI(`--dir ${dir} --spec ${dir}/bad.json --format json`, dir);
    expect(result.exitCode).toBe(2);
    expect(result.stderr + result.stdout).toContain('Could not parse spec');
  });

  it('exits 2 when spec has no paths key', () => {
    const dir = makeTmpDir();
    mkdirSync(path.join(dir, 'routes'), { recursive: true });
    writeFileSync(path.join(dir, 'package.json'), '{"dependencies":{"express":"^4"}}');
    writeFileSync(path.join(dir, 'app.js'), 'const express=require("express");const app=express();app.get("/users",(r,s)=>s.json({}));module.exports=app;');
    writeFileSync(path.join(dir, 'no-paths.json'), '{"openapi":"3.0.3","info":{"title":"T","version":"1"}}');

    const result = runCLI(`--dir ${dir} --spec ${dir}/no-paths.json --format json`, dir);
    expect(result.exitCode).toBe(2);
    expect(result.stderr + result.stdout).toContain("no 'paths'");
  });

  it('exits 2 when framework cannot be detected', () => {
    const dir = makeTmpDir();
    writeFileSync(path.join(dir, 'README.md'), '# empty project');

    const result = runCLI(`--dir ${dir} --format json`, dir);
    expect(result.exitCode).toBe(2);
  });

  it('exits 0 when no shadow routes found (clean scan)', () => {
    const dir = makeTmpDir();
    writeFileSync(path.join(dir, 'package.json'), '{"dependencies":{"express":"^4"}}');
    writeFileSync(path.join(dir, 'app.js'), 'const express=require("express");const app=express();app.get("/users",(r,s)=>s.json({}));module.exports=app;');
    writeFileSync(path.join(dir, 'spec.json'), '{"openapi":"3.0.3","info":{"title":"T","version":"1"},"paths":{"/users":{"get":{"summary":"list"}}}}');

    const result = runCLI(`--dir ${dir} --spec ${dir}/spec.json --format json`, dir);
    expect(result.exitCode).toBe(0);
  });

  it('exits 1 when shadow routes found (findings)', () => {
    const dir = makeTmpDir();
    writeFileSync(path.join(dir, 'package.json'), '{"dependencies":{"express":"^4"}}');
    writeFileSync(path.join(dir, 'app.js'), 'const express=require("express");const app=express();app.get("/secret",(r,s)=>s.json({}));module.exports=app;');
    writeFileSync(path.join(dir, 'spec.json'), '{"openapi":"3.0.3","info":{"title":"T","version":"1"},"paths":{}}');

    const result = runCLI(`--dir ${dir} --spec ${dir}/spec.json --format json`, dir);
    expect(result.exitCode).toBe(1);
  });

  // ─── --coverage NaN fix ─────────────────────────────────────────

  it('--coverage does not output NaN for empty spec', () => {
    const dir = makeTmpDir();
    writeFileSync(path.join(dir, 'package.json'), '{"dependencies":{"express":"^4"}}');
    writeFileSync(path.join(dir, 'app.js'), 'const express=require("express");const app=express();app.get("/users",(r,s)=>s.json({}));module.exports=app;');
    writeFileSync(path.join(dir, 'empty.json'), '{"openapi":"3.0.3","info":{"title":"E","version":"1"},"paths":{}}');

    const result = runCLI(`--dir ${dir} --spec ${dir}/empty.json --coverage --format json`, dir);
    const output = result.stdout + result.stderr;
    expect(output).not.toContain('NaN');
    expect(output).toContain('N/A');
  });

  // ─── --ignore-paths ─────────────────────────────────────────────

  it('--ignore-paths removes exact path matches from findings', () => {
    const dir = makeTmpDir();
    writeFileSync(path.join(dir, 'package.json'), '{"dependencies":{"express":"^4"}}');
    writeFileSync(path.join(dir, 'app.js'), 'const express=require("express");const app=express();app.get("/health",(r,s)=>s.json({}));a.get("/api/users",(r,s)=>s.json({}));module.exports=app;');
    writeFileSync(path.join(dir, 'spec.json'), '{"openapi":"3.0.3","info":{"title":"T","version":"1"},"paths":{"/api/users":{"get":{"summary":"list"}}}}');

    // Without --ignore-paths: /health is a shadow route
    const withoutIgnore = runCLI(`--dir ${dir} --spec ${dir}/spec.json --format json`, dir);
    const withoutFindings = JSON.parse(withoutIgnore.stdout || '{}');
    expect(withoutFindings.findings?.length || 0).toBeGreaterThanOrEqual(1);

    // With --ignore-paths /health: should be 0 findings
    const withIgnore = runCLI(`--dir ${dir} --spec ${dir}/spec.json --ignore-paths /health --format json`, dir);
    const withFindings = JSON.parse(withIgnore.stdout || '{}');
    expect(withFindings.findings?.length || 0).toBe(0);
  });

  it('--ignore-paths supports prefix wildcards (/internal/*)', () => {
    const dir = makeTmpDir();
    writeFileSync(path.join(dir, 'package.json'), '{"dependencies":{"express":"^4"}}');
    writeFileSync(path.join(dir, 'app.js'), 'const express=require("express");const app=express();app.get("/internal/debug",(r,s)=>s.json({}));a.get("/internal/stats",(r,s)=>s.json({}));a.get("/api/users",(r,s)=>s.json({}));module.exports=app;');
    writeFileSync(path.join(dir, 'spec.json'), '{"openapi":"3.0.3","info":{"title":"T","version":"1"},"paths":{"/api/users":{"get":{"summary":"list"}}}}');

    const result = runCLI(`--dir ${dir} --spec ${dir}/spec.json --ignore-paths "/internal/*" --format json`, dir);
    const findings = JSON.parse(result.stdout || '{}').findings || [];
    // /internal/debug and /internal/stats should be filtered out
    expect(findings.length).toBe(0);
  });

  it('--ignore-paths supports comma-separated list', () => {
    const dir = makeTmpDir();
    writeFileSync(path.join(dir, 'package.json'), '{"dependencies":{"express":"^4"}}');
    writeFileSync(path.join(dir, 'app.js'), 'const express=require("express");const app=express();app.get("/health",(r,s)=>s.json({}));a.get("/metrics",(r,s)=>s.json({}));a.get("/api/users",(r,s)=>s.json({}));module.exports=app;');
    writeFileSync(path.join(dir, 'spec.json'), '{"openapi":"3.0.3","info":{"title":"T","version":"1"},"paths":{"/api/users":{"get":{"summary":"list"}}}}');

    const result = runCLI(`--dir ${dir} --spec ${dir}/spec.json --ignore-paths "/health,/metrics" --format json`, dir);
    const findings = JSON.parse(result.stdout || '{}').findings || [];
    expect(findings.length).toBe(0);
  });

  it('--ignore-paths applies to --reverse mode', () => {
    const dir = makeTmpDir();
    writeFileSync(path.join(dir, 'package.json'), '{"dependencies":{"express":"^4"}}');
    writeFileSync(path.join(dir, 'app.js'), 'const express=require("express");const app=express();app.get("/users",(r,s)=>s.json({}));module.exports=app;');
    // Spec has /users (in code) + /health (NOT in code = dead entry) + /legacy (NOT in code = dead entry)
    writeFileSync(path.join(dir, 'spec.json'), '{"openapi":"3.0.3","info":{"title":"T","version":"1"},"paths":{"/users":{"get":{"summary":"list"}},"/health":{"get":{"summary":"health"}},"/legacy":{"get":{"summary":"old"}}}}');

    // Without --ignore-paths: 2 dead entries (/health, /legacy)
    const withoutIgnore = runCLI(`--dir ${dir} --spec ${dir}/spec.json --reverse --format json`, dir);
    const withoutOutput = JSON.parse(withoutIgnore.stdout || '{}');
    // Reverse exits 1 if dead entries found
    expect(withoutIgnore.exitCode).toBe(1);

    // With --ignore-paths /health,/legacy: 0 dead entries
    const withIgnore = runCLI(`--dir ${dir} --spec ${dir}/spec.json --reverse --ignore-paths "/health,/legacy" --format json`, dir);
    expect(withIgnore.exitCode).toBe(0);
  });

  // ─── NestJS @Version() ──────────────────────────────────────────

  it('NestJS @Version(2) produces /v2/users', () => {
    const dir = makeTmpDir();
    mkdirSync(path.join(dir, 'src'), { recursive: true });
    writeFileSync(path.join(dir, 'package.json'), '{"dependencies":{"@nestjs/core":"^10","@nestjs/common":"^10"}}');
    writeFileSync(path.join(dir, 'src', 'users.controller.ts'), `
import { Controller, Get, Version } from '@nestjs/common';

@Controller('users')
@Version('2')
export class UsersController {
  @Get()
  findAll() { return []; }

  @Get(':id')
  findOne() { return {}; }
}
`);

    const result = runCLI(`--dir ${dir} --framework nestjs --generate-spec`, dir);
    const output = result.stdout + result.stderr;
    expect(output).toContain('/v2/users');
  });

  // ─── Express 3-level router chain ───────────────────────────────

  it('Express 3-level router chain resolves correct prefix', () => {
    const dir = makeTmpDir();
    mkdirSync(path.join(dir, 'routes', 'v1', 'users'), { recursive: true });
    writeFileSync(path.join(dir, 'package.json'), '{"dependencies":{"express":"^4"}}');
    writeFileSync(path.join(dir, 'app.js'), `
const express = require('express');
const app = express();
app.use('/api', require('./routes/api'));
module.exports = app;
`);
    writeFileSync(path.join(dir, 'routes', 'api.js'), `
const express = require('express');
const router = express.Router();
router.use('/v1', require('./routes/v1/index'));
module.exports = router;
`);
    writeFileSync(path.join(dir, 'routes', 'v1', 'index.js'), `
const express = require('express');
const router = express.Router();
router.use('/users', require('./routes/v1/users/index'));
module.exports = router;
`);
    writeFileSync(path.join(dir, 'routes', 'v1', 'users', 'index.js'), `
const express = require('express');
const router = express.Router();
router.get('/', (req, res) => res.json([]));
router.post('/', (req, res) => res.json({}));
router.get('/:id', (req, res) => res.json({}));
module.exports = router;
`);

    const result = runCLI(`--dir ${dir} --framework express --generate-spec`, dir);
    const output = result.stdout + result.stderr;
    expect(output).toContain('/api/v1/users');
  });

  // ─── v1.x: --framework validation ───────────────────────────────

  it('--framework spring is accepted as an alias for springboot', () => {
    // Build a minimal Spring Boot project layout so the springboot
    // scanner has something to scan.
    const dir = makeTmpDir();
    mkdirSync(path.join(dir, 'src', 'main', 'java', 'com', 'example'), { recursive: true });
    writeFileSync(
      path.join(dir, 'build.gradle'),
      `plugins { id 'org.springframework.boot' version '3.0.0' }\n`,
    );
    writeFileSync(
      path.join(dir, 'src', 'main', 'java', 'com', 'example', 'VetController.java'),
      `package com.example;

import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/vets")
public class VetController {

    @GetMapping("/vets")
    public Vets showResourcesVetList() { return null; }
}
`,
    );

    // Without --framework: auto-detect via build.gradle → 'springboot' → 1 route.
    // With --framework spring: should normalize to 'springboot' and find 1 route.
    const result = runCLI(`--dir ${dir} --framework spring --format json`, dir);
    expect(result.exitCode).toBe(0);
    const output = JSON.parse(result.stdout || '{}');
    expect(output.scanMeta?.framework).toBe('springboot');
    expect(output.scannedRoutes?.length).toBe(1);
    expect(output.scannedRoutes[0].path).toBe('/api/vets/vets');
  });

  it('--framework with an invalid name exits with code 2', () => {
    const dir = makeTmpDir();
    writeFileSync(path.join(dir, 'package.json'), '{"dependencies":{"express":"^4"}}');

    const result = runCLI(`--dir ${dir} --framework notarealframework`, dir);
    expect(result.exitCode).toBe(2);
    // The actionable error message must appear in the human-readable stream.
    expect(result.stderr + result.stdout).toContain("Invalid framework 'notarealframework'");
    expect(result.stderr + result.stdout).toContain('springboot');
  });

  it('--framework with an invalid name exits 2 even in machine-readable mode', () => {
    // In --format json mode, the human-readable banner is suppressed but
    // exit code 2 must still be returned so CI pipelines fail loudly.
    const dir = makeTmpDir();
    writeFileSync(path.join(dir, 'package.json'), '{"dependencies":{"express":"^4"}}');

    const result = runCLI(`--dir ${dir} --framework notarealframework --format json`, dir);
    expect(result.exitCode).toBe(2);
  });
});
