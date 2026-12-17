#!/usr/bin/env node
"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
const commander_1 = require("commander");
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const glob_1 = require("glob");
// eslint-disable-next-line @typescript-eslint/no-var-requires
const package_json_1 = require("../package.json");
const logger_1 = require("./utils/logger");
const logo_1 = require("./utils/logo");
const config_1 = require("./config");
const express_1 = require("./scanners/express");
const fastapi_1 = require("./scanners/fastapi");
const django_1 = require("./scanners/django");
const flask_1 = require("./scanners/flask");
const nestjs_1 = require("./scanners/nestjs");
const rails_1 = require("./scanners/rails");
const grape_1 = require("./scanners/grape");
const springboot_1 = require("./scanners/springboot");
const parallel_1 = require("./scanners/utils/parallel");
const spec_1 = require("./parsers/spec");
const comparator_1 = require("./comparator");
const index_1 = require("./formatters/index");
const html_1 = require("./formatters/html");
const check_1 = require("./check");
const spec_2 = require("./generators/spec");
const diff_1 = require("./diff");
const watch_1 = require("./watch");
const comparator_2 = require("./comparator");
const cloud_1 = require("./cloud");
const cta_1 = require("./cta");
const share_1 = require("./share");
const github_annotations_1 = require("./github-annotations");
const abom_1 = require("./abom");
const program = new commander_1.Command();
program
    .name('shadowaudit')
    .version(package_json_1.version)
    .description('Static API security scanner for undocumented routes')
    .option('--dir <path>', 'Directory to scan')
    .option('--spec <path>', 'Path to OpenAPI/Swagger spec file')
    .option('--format <type>', 'Output format: table, json, sarif, markdown')
    .option('--fail-on <level>', 'Fail CI pipeline on: critical, high, info')
    .option('--framework <name>', 'Force framework: express, fastapi, django, flask, nestjs, rails, grape, springboot (alias: spring)')
    .option('--generate-spec', 'Generate OpenAPI spec from scanned routes (no comparison)')
    .option('--diff', 'Show only new findings since last scan (requires persistent cache)')
    .option('--concurrency <n>', 'Parallel file scan concurrency (default: 8, max: 64)', '8')
    .option('--watch', 'Watch for file changes and re-scan automatically (debounced 300ms, Ctrl+C to exit)')
    .option('--reverse', 'v1.0.0+ — Find dead spec entries (routes in spec NOT in code)')
    .option('--coverage', 'v1.0.0+ — Score OpenAPI spec completeness (descriptions, params, responses, security)')
    .option('--ignore-paths <paths>', 'v1.0.1+ — Comma-separated paths to ignore (exact, /prefix/*, or * for all)')
    .option('--allowlist <file>', 'v1.0.4+ — JSON file with public route patterns (downgrades CRITICAL → INFO)')
    .option('--cloud', 'v1.1.0+ — Push scan results to the shadowaudit cloud dashboard (Pro tier)')
    .option('--cloud-login [token]', 'v1.1.0+ — Save your shadowaudit API token for --cloud (bare flag shows where to get one)')
    .option('--status', 'v1.9.0+ — Show your cloud account tier (Free/Pro) and sync status, then exit')
    .option('--abom', 'v1.2.0+ — Generate API Bill of Materials (ABOM) manifest')
    .option('--report [path]', 'v3.0.0+ — Write a self-contained HTML report (default: shadowaudit-report.html; requires --spec)')
    .option('--check', 'v3.0.0+ — CI gate: fail only on findings not present in shadowaudit-baseline.json')
    .option('--update-baseline', 'v3.0.0+ — Write shadowaudit-baseline.json from this scan (marks current findings accepted)')
    .option('--abom-sign <key>', 'v1.2.0+ — Sign the ABOM with an ed25519 private key file')
    .option('--abom-output <path>', 'v1.2.0+ — Output path for ABOM manifest (default: ./abom.json)')
    .option('--abom-diff <paths>', 'v1.4.0+ — Diff two ABOM files (comma-separated: old.json,new.json)')
    .option('--share', 'v1.5.0+ — Create a shareable read-only report link (expires in 7 days)');
/**
 * Auto-detects the web framework of a project by inspecting dependency
 * manifest files. Returns null if no framework can be confidently detected.
 *
 * Detection order (first match wins):
 *   1. package.json with @nestjs/core    → 'nestjs'
 *   2. package.json with express or @nestjs/core → 'express' / 'nestjs'
 *   4. Gemfile with rails                 → 'rails'
 *   5. Gemfile with sinatra               → null (not supported)
 *   6. requirements.txt with fastapi      → 'fastapi'
 *   7. requirements.txt with django       → 'django'
 *   8. requirements.txt with flask        → 'flask'
 *   9. pyproject.toml (same checks)       → fastapi/django/flask
 *  10. none of the above                  → null
 *
 * v0.8.0: Added Rails detection via Gemfile.
 */
async function detectFramework(dir) {
    // v1.1.0: Check for Spring Boot (Java) — pom.xml or build.gradle with
    // spring-boot-starter-web. Check BEFORE Node.js because some projects
    // have both (e.g. Spring backend + React frontend in same repo).
    const pomXmlPath = path.join(dir, 'pom.xml');
    if (fs.existsSync(pomXmlPath)) {
        try {
            const pom = fs.readFileSync(pomXmlPath, 'utf-8');
            if (pom.includes('spring-boot-starter-web') ||
                pom.includes('spring-boot-starter-webflux') ||
                pom.includes('<artifactId>spring-boot</')) {
                return 'springboot';
            }
        }
        catch {
            // ignore read errors
        }
    }
    const buildGradlePath = path.join(dir, 'build.gradle');
    const buildGradleKtsPath = path.join(dir, 'build.gradle.kts');
    for (const gradlePath of [buildGradlePath, buildGradleKtsPath]) {
        if (fs.existsSync(gradlePath)) {
            try {
                const gradle = fs.readFileSync(gradlePath, 'utf-8');
                if (gradle.includes('spring-boot-starter-web') ||
                    gradle.includes('org.springframework.boot') ||
                    gradle.includes('spring-boot-gradle-plugin')) {
                    return 'springboot';
                }
            }
            catch {
                // ignore read errors
            }
        }
    }
    // v1.0.5 FIX: Check for Ruby/Rails FIRST — if a Gemfile with rails exists,
    // it's a Rails project even if package.json also exists (common for Rails
    // apps with a JS build pipeline).
    const gemfilePath = path.join(dir, 'Gemfile');
    if (fs.existsSync(gemfilePath)) {
        try {
            const gemfile = fs.readFileSync(gemfilePath, 'utf-8').toLowerCase();
            if (gemfile.includes("'rails'") || gemfile.includes('"rails"') || gemfile.includes('gem "rails') || gemfile.includes("gem 'rails")) {
                return 'rails';
            }
        }
        catch {
            // ignore read errors
        }
    }
    // Also check Gemfile.lock
    const gemfileLockPath = path.join(dir, 'Gemfile.lock');
    if (fs.existsSync(gemfileLockPath)) {
        try {
            const lock = fs.readFileSync(gemfileLockPath, 'utf-8');
            if (/^rails\s+\(/m.test(lock) || /\brails\s+\(/.test(lock)) {
                return 'rails';
            }
        }
        catch {
            // ignore
        }
    }
    // v1.9.0 FIX: Grape was shipped in v1.x but never wired into detection or
    // dispatch — the scanner was unreachable dead code (`--framework grape`
    // exited 2, auto-detect never returned it). Wire it in AFTER the rails
    // checks so Rails apps with a mounted Grape API still use the rails
    // scanner. (Brutal-test agent 6-a BUG-1, CRITICAL.)
    if (fs.existsSync(gemfilePath)) {
        try {
            const gemfile = fs.readFileSync(gemfilePath, 'utf-8').toLowerCase();
            if (gemfile.includes("'grape'") || gemfile.includes('"grape"')) {
                return 'grape';
            }
        }
        catch {
            // ignore read errors
        }
    }
    if ((0, grape_1.hasGrapeApi)(dir)) {
        // lib/api/ directory is the Grape convention (api.rb, base.rb, endpoints/)
        return 'grape';
    }
    const pkgJsonPath = path.join(dir, 'package.json');
    if (fs.existsSync(pkgJsonPath)) {
        try {
            const pkg = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf-8'));
            const deps = { ...pkg.dependencies, ...pkg.devDependencies };
            if (deps['@nestjs/core'])
                return 'nestjs';
            if (deps['express'])
                return 'express';
            // A package.json alone does not mean an Express API — frontend repos,
            // CLIs and build tooling all have one. Do NOT default to express here:
            // that scanned Python/other backends as express and reported a
            // confident "0 routes, LOW RISK" false negative. Fall through to the
            // Python manifests below; source sniffing (last step of
            // detectFrameworkSmart) makes the final call from actual code, and a
            // real miss exits 2 with guidance instead of a wrong green report.
        }
        catch {
            // Unparseable package.json — fall through to other markers.
        }
    }
    const reqPath = path.join(dir, 'requirements.txt');
    if (fs.existsSync(reqPath)) {
        try {
            const req = fs.readFileSync(reqPath, 'utf-8').toLowerCase();
            if (req.includes('fastapi'))
                return 'fastapi';
            if (req.includes('django'))
                return 'django';
            if (req.includes('flask'))
                return 'flask';
        }
        catch {
            // ignore read errors — fall through to pyproject.toml
        }
    }
    const pyprojectPath = path.join(dir, 'pyproject.toml');
    if (fs.existsSync(pyprojectPath)) {
        try {
            const toml = fs.readFileSync(pyprojectPath, 'utf-8').toLowerCase();
            if (toml.includes('fastapi'))
                return 'fastapi';
            if (toml.includes('django'))
                return 'django';
            if (toml.includes('flask'))
                return 'flask';
        }
        catch {
            // ignore read errors
        }
    }
    return null;
}
/**
 * v1.9.1 FIX: Ancestor-aware framework auto-detection.
 *
 * detectFramework() only checks the directory it is given. When users run
 * the README quickstart — `shadowaudit --dir ./src` — on a standard project
 * layout (package.json at the repo ROOT, sources in ./src), the scan dir
 * itself has no framework markers, so detection failed with exit 2:
 *
 *   [ERROR] Could not auto-detect framework. Use --framework …
 *
 * That broke the 30-second quickstart for every fresh install. Detection now:
 *   1. checks the scan dir itself (nearest marker still wins), then
 *   2. walks UP the ancestor chain (nearest-first, max 5 levels) — covers
 *      repo roots and monorepo package roots above the scan dir, then
 *   3. falls back to the process cwd (covers --dir pointing outside cwd), then
 *   4. sniffs source files for framework signatures as a last resort (v3.0.1)
 *      — covers projects that declare their framework only in code.
 *
 * Scanning itself is unchanged — only framework RESOLUTION widens.
 */
async function detectFrameworkSmart(scanDir) {
    // 1. Direct markers in the scan dir itself (previous behaviour).
    const direct = await detectFramework(scanDir);
    if (direct)
        return direct;
    // 2. Walk up the ancestor chain, nearest ancestor first.
    let current = path.resolve(scanDir);
    for (let i = 0; i < 5; i++) {
        const parent = path.dirname(current);
        if (parent === current)
            break; // reached filesystem root
        current = parent;
        const detected = await detectFramework(current);
        if (detected)
            return detected;
    }
    // 3. Fall back to the invocation directory (cwd).
    if (path.resolve(process.cwd()) !== path.resolve(scanDir)) {
        const fromCwd = await detectFramework(process.cwd());
        if (fromCwd)
            return fromCwd;
    }
    // 4. Last resort: the code itself may name the framework when every marker
    // file is absent (a bare app.js, a lone main.py).
    return sniffFrameworkFromSources(scanDir);
}
/**
 * v3.0.1 FIX: Content-sniffing fallback for marker-less projects.
 *
 * detectFramework() only reads marker FILES (package.json, requirements.txt,
 * Gemfile, pom.xml, …). A project that declares its framework only in source
 * code — a bare app.js with require('express'), a main.py with
 * `from fastapi import` — has no marker file, so the first-run scan failed
 * with "Could not auto-detect framework" + exit 2 even though the code plainly
 * names its framework.
 *
 * Runs as the LAST step of detectFrameworkSmart: every marker-file check
 * (declared dependencies) still wins, and explicit --framework is handled
 * before detection at all. Kept cheap: build/vendor dirs are skipped, the
 * walk is capped at the first 200 source files, and only the first 64KB of
 * each file is read (framework imports live at the top of a file).
 */
const SNIFF_MAX_FILES = 200;
const SNIFF_READ_BYTES = 64 * 1024;
// Checked in this order per file; the first match wins. Only the signature
// forms the task frameworks actually emit — e.g. `from 'express-session'`
// does not match the express pattern because the quote must follow directly.
const SNIFF_SIGNATURES = [
    {
        framework: 'express',
        content: [/require\(\s*['"]express['"]\s*\)/, /from\s+['"]express['"]/],
    },
    { framework: 'fastapi', content: [/from\s+fastapi\s+import/] },
    {
        framework: 'django',
        content: [/from\s+django[.\s]/, /import\s+django\b/],
        fileMarker: (relPath) => path.basename(relPath) === 'urls.py',
    },
    { framework: 'flask', content: [/from\s+flask\s+import/] },
    { framework: 'nestjs', content: [/@Controller\(/, /@Module\(/] },
    {
        framework: 'rails',
        content: [/ActionController/],
        fileMarker: (relPath) => relPath === 'config/routes.rb' || relPath.endsWith('/config/routes.rb'),
    },
    { framework: 'grape', content: [/Grape::API/] },
    { framework: 'springboot', content: [/@RestController/, /@RequestMapping/] },
];
async function sniffFrameworkFromSources(dir) {
    let files;
    try {
        // Same walk mechanism the scanners use (glob), minus anything that is
        // not hand-written source.
        files = (0, glob_1.sync)('**/*.{js,mjs,cjs,jsx,ts,tsx,py,rb,java,kt}', {
            cwd: path.resolve(dir),
            absolute: true,
            dot: false,
            nodir: true,
            ignore: [
                '**/node_modules/**',
                '**/vendor/**',
                '**/__pycache__/**',
                '**/dist/**',
                '**/build/**',
                '**/coverage/**',
            ],
        });
    }
    catch {
        return null;
    }
    const scanRoot = path.resolve(dir);
    for (const file of files.slice(0, SNIFF_MAX_FILES)) {
        let content = '';
        try {
            const fh = await fs.promises.open(file, 'r');
            try {
                const buf = Buffer.alloc(SNIFF_READ_BYTES);
                const { bytesRead } = await fh.read(buf, 0, SNIFF_READ_BYTES, 0);
                content = buf.toString('utf-8', 0, bytesRead);
            }
            finally {
                await fh.close();
            }
        }
        catch {
            continue; // unreadable file — try the next one
        }
        const relPath = path.relative(scanRoot, file).replace(/\\/g, '/');
        for (const sig of SNIFF_SIGNATURES) {
            if (sig.fileMarker && sig.fileMarker(relPath))
                return sig.framework;
            if (sig.content.some((pattern) => pattern.test(content))) {
                return sig.framework;
            }
        }
    }
    return null;
}
/**
 * v1.9.0: Shared --cloud upload block.
 * Used by BOTH the full spec-comparison flow and the no-spec early-exit flow.
 * Previously, `--cloud` without `--spec` silently skipped the upload (the
 * early-exit path never reached the upload code) — even though the guide's
 * own GitHub Action example runs `shadowaudit --dir ./src --cloud` without
 * a spec. Now the route inventory syncs either way.
 */
async function runCloudUpload(config, framework, scannedRoutes, comparisonResult) {
    const findings = comparisonResult?.findings ?? [];
    const payload = {
        timestamp: new Date().toISOString(),
        tool: 'shadowaudit',
        version: package_json_1.version,
        framework,
        dir: config.dir || '.',
        spec: config.spec || null,
        stats: {
            total: scannedRoutes.filter(r => r.method !== 'USE').length,
            documented: comparisonResult?.stats?.documented ?? 0,
            undocumented: findings.length,
            critical: findings.filter(f => f.severity === 'CRITICAL').length,
            high: findings.filter(f => f.severity === 'HIGH').length,
            info: findings.filter(f => f.severity === 'INFO').length,
        },
        findings: findings.map(f => ({
            severity: f.severity,
            method: f.route.method,
            path: f.route.path,
            file: f.route.file,
            line: f.route.line,
            hasAuth: f.route.hasAuth,
            reason: f.reason,
        })),
        scannedRoutes: scannedRoutes.filter(r => r.method !== 'USE').map(r => ({
            method: r.method,
            path: r.path,
            file: r.file,
            line: r.line,
            hasAuth: r.hasAuth,
        })),
    };
    // v1.5.0: Save the cloud token to ~/.shadowaudit/token so future
    // non-cloud scans can show the correct dashboard URL in the CTA.
    const cloudToken = (0, cloud_1.getCloudToken)();
    if (cloudToken) {
        (0, cta_1.saveToken)(cloudToken);
    }
    // v1.9.0: suppress ALL human-readable progress lines in machine-readable
    // modes — a stray "[INFO] Uploading…" after the JSON doc breaks `| jq`.
    // (Brutal-test agent 6-d bug B2.)
    const quietMode = config.format === 'json' || config.format === 'markdown' || config.format === 'sarif';
    if (!quietMode) {
        logger_1.logger.info('Uploading scan results to the shadowaudit dashboard…');
    }
    const uploadResult = await (0, cloud_1.uploadScan)(payload);
    if (!quietMode) {
        (0, cloud_1.printUpgradeTrigger)(uploadResult);
    }
}
async function main() {
    program.parse(process.argv);
    const options = program.opts();
    // v1.1.0: --cloud-login saves the API token and exits (no scan needed)
    // v1.9.0: bare `--cloud-login` (no value) prints where to get a token
    // instead of commander's confusing "required argument" error.
    if (options.cloudLogin !== undefined) {
        if (options.cloudLogin === true) {
            const dash = (0, cloud_1.getDashboardUrl)();
            logger_1.logger.info('Get your shadowaudit API token:');
            logger_1.logger.info(`  1. Sign in at ${dash}/auth/login (magic link — no password)`);
            logger_1.logger.info('  2. Copy your token from the dashboard');
            logger_1.logger.info('  3. Run: shadowaudit --cloud-login <token>');
            logger_1.logger.info('');
            logger_1.logger.info('Cloud sync is a Pro feature — scanning itself is free forever.');
            process.exit(0);
        }
        // v1.9.0: reject empty/whitespace tokens — they previously "saved"
        // successfully as a 0-byte file and then contradicted themselves in
        // --status. (Brutal-test agent 6-d bug B4.)
        const candidate = String(options.cloudLogin).trim();
        if (!candidate) {
            logger_1.logger.error('--cloud-login requires a token value (got empty/whitespace).');
            logger_1.logger.error(`  Get yours at ${(0, cloud_1.getDashboardUrl)()}/auth/login, then run: shadowaudit --cloud-login <token>`);
            process.exit(2);
        }
        (0, cloud_1.setCloudToken)(candidate);
        process.exit(0);
    }
    // v1.9.0: --status shows the cloud account tier (Free/Pro) and exits.
    // Answers "am I synced? how many scans? what tier am I?" without a scan.
    if (options.status === true) {
        const token = (0, cloud_1.getCloudToken)();
        if (!token) {
            const dash = (0, cloud_1.getDashboardUrl)();
            logger_1.logger.info('cloud account');
            logger_1.logger.info('  No cloud token saved on this machine.');
            logger_1.logger.info('');
            logger_1.logger.info(`  → Sign in at ${dash}/auth/login and copy your token,`);
            logger_1.logger.info('    then run: shadowaudit --cloud-login <token>');
            process.exit(0);
        }
        logger_1.logger.info('Contacting the shadowaudit dashboard…');
        const result = await (0, cloud_1.whoami)();
        if (result.status === 0) {
            // status 0 = network-level failure (DNS, timeout, offline)
            logger_1.logger.warn(`Could not reach the dashboard: ${result.error}`);
            logger_1.logger.warn('Check your connection and try again.');
            process.exit(1);
        }
        if (result.status === 404) {
            logger_1.logger.warn('Token not recognized — it may have been reset or revoked.');
            logger_1.logger.warn(`  → Sign in at ${(0, cloud_1.getDashboardUrl)()}/auth/login to get your current token,`);
            logger_1.logger.warn('    then run: shadowaudit --cloud-login <token>');
            process.exit(1);
        }
        if (result.status === 401) {
            logger_1.logger.warn('Invalid token format. Re-save it with: shadowaudit --cloud-login <token>');
            process.exit(1);
        }
        if (!result.ok) {
            logger_1.logger.warn(`Status check failed (HTTP ${result.status}): ${result.error ?? 'unknown error'}`);
            process.exit(1);
        }
        // Success — print an aligned account summary.
        const tierLabel = result.tier === 'pro' ? 'PRO ✓' : 'FREE';
        const lastSync = result.lastScanAt
            ? new Date(result.lastScanAt).toISOString().replace('T', ' ').slice(0, 16) + ' UTC'
            : 'never';
        logger_1.logger.success('cloud account');
        const lines = [
            ['tier', tierLabel],
            ['email', result.email ?? '—'],
            ['scans synced', String(result.scansSynced ?? 0)],
            ['last sync', lastSync],
        ];
        for (const [label, value] of lines) {
            logger_1.logger.info(`  ${label.padEnd(14)}${value}`);
        }
        if (result.tier !== 'pro') {
            logger_1.logger.info('');
            logger_1.logger.info(`  → Unlock cloud sync & scan history: ${(0, cloud_1.getDashboardUrl)()}/pricing`);
        }
        process.exit(0);
    }
    // v1.4.0: --abom-diff diffs two ABOM files and exits (no scan needed)
    if (options.abomDiff !== undefined) {
        const files = options.abomDiff.split(',');
        if (files.length !== 2) {
            logger_1.logger.error('--abom-diff requires two files: old.json,new.json');
            process.exit(2);
        }
        const oldPath = files[0].trim();
        const newPath = files[1].trim();
        if (!fs.existsSync(oldPath)) {
            logger_1.logger.error(`ABOM file not found: ${oldPath}`);
            process.exit(2);
        }
        if (!fs.existsSync(newPath)) {
            logger_1.logger.error(`ABOM file not found: ${newPath}`);
            process.exit(2);
        }
        try {
            const oldManifest = JSON.parse(fs.readFileSync(oldPath, 'utf-8'));
            const newManifest = JSON.parse(fs.readFileSync(newPath, 'utf-8'));
            const diff = (0, abom_1.diffABOMs)(oldManifest, newManifest);
            logger_1.logger.info('════════════════════════════════════════════════');
            logger_1.logger.info('  ABOM Diff Results');
            logger_1.logger.info('════════════════════════════════════════════════');
            logger_1.logger.info('');
            if (diff.added.length > 0) {
                logger_1.logger.info(`  ADDED ROUTES (${diff.added.length}):`);
                for (const r of diff.added) {
                    logger_1.logger.info(`    + ${r.method} ${r.path} [risk: ${r.riskScore}] → ${r.file}:${r.line}`);
                }
                logger_1.logger.info('');
            }
            if (diff.removed.length > 0) {
                logger_1.logger.info(`  REMOVED ROUTES (${diff.removed.length}):`);
                for (const r of diff.removed) {
                    logger_1.logger.info(`    - ${r.method} ${r.path} → was at ${r.file}:${r.line}`);
                }
                logger_1.logger.info('');
            }
            if (diff.moved.length > 0) {
                logger_1.logger.info(`  MOVED ROUTES (${diff.moved.length}):`);
                for (const m of diff.moved) {
                    logger_1.logger.info(`    → ${m.route.method} ${m.route.path}: ${m.oldFile}:${m.oldLine} → ${m.newFile}:${m.newLine}`);
                }
                logger_1.logger.info('');
            }
            if (diff.authChanged.length > 0) {
                logger_1.logger.info(`  AUTH CHANGED (${diff.authChanged.length}):`);
                for (const r of diff.authChanged) {
                    logger_1.logger.info(`    ! ${r.method} ${r.path} → auth is now ${r.hasAuth ? 'YES' : 'NO'}`);
                }
                logger_1.logger.info('');
            }
            if (diff.riskIncreased.length > 0) {
                logger_1.logger.info(`  RISK INCREASED (${diff.riskIncreased.length}):`);
                for (const ri of diff.riskIncreased) {
                    logger_1.logger.info(`    ↑ ${ri.route.method} ${ri.route.path}: ${ri.oldScore} → ${ri.newScore}`);
                }
                logger_1.logger.info('');
            }
            if (diff.riskDecreased.length > 0) {
                logger_1.logger.info(`  RISK DECREASED (${diff.riskDecreased.length}):`);
                for (const rd of diff.riskDecreased) {
                    logger_1.logger.info(`    ↓ ${rd.route.method} ${rd.route.path}: ${rd.oldScore} → ${rd.newScore}`);
                }
                logger_1.logger.info('');
            }
            const totalChanges = diff.added.length + diff.removed.length + diff.moved.length +
                diff.authChanged.length + diff.riskIncreased.length + diff.riskDecreased.length;
            if (totalChanges === 0) {
                logger_1.logger.info('  No changes detected — manifests are identical.');
            }
            else {
                logger_1.logger.info(`  Total changes: ${totalChanges}`);
            }
            logger_1.logger.info('');
            logger_1.logger.info('════════════════════════════════════════════════');
            process.exit(0);
        }
        catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            logger_1.logger.error(`Failed to parse ABOM files: ${msg}`);
            process.exit(2);
        }
    }
    // Build a Partial<Config> containing only flags that were actually provided.
    const cliFlags = {};
    if (options.dir !== undefined)
        cliFlags.dir = options.dir;
    if (options.spec !== undefined)
        cliFlags.spec = options.spec;
    if (options.format !== undefined)
        cliFlags.format = options.format;
    if (options.failOn !== undefined)
        cliFlags.failOn = options.failOn;
    // v1.9.0: validate enum-valued CLI flags and exit 2 on garbage values.
    // Previously `--fail-on medium` or `--format xml` passed through silently —
    // `--fail-on medium` even reported "pipeline will FAIL" while exiting 0,
    // breaking the CI exit-code contract. (Brutal-test agent 6-c bugs #4/#7.)
    const VALID_CLI_FORMATS = new Set(['table', 'json', 'sarif', 'markdown']);
    const VALID_CLI_FAIL_ON = new Set(['critical', 'high', 'info']);
    if (options.format !== undefined && !VALID_CLI_FORMATS.has(options.format)) {
        logger_1.logger.error(`Invalid --format '${options.format}'. Valid formats: table, json, sarif, markdown.`);
        process.exit(2);
    }
    if (options.failOn !== undefined && !VALID_CLI_FAIL_ON.has(options.failOn)) {
        logger_1.logger.error(`Invalid --fail-on '${options.failOn}'. Valid levels: critical, high, info.`);
        process.exit(2);
    }
    // framework is not part of Config — kept separately for the banner.
    // Resolve the actual framework: explicit flag > auto-detection.
    // Auto-detection runs against the --dir flag (or cwd) BEFORE loadConfig
    // so we can decide which scanner to run before config-dependent logging.
    //
    // v1.x: --framework validation. Previously, passing `--framework spring`
    // (a common shorthand for `springboot`) silently returned 0 routes
    // because the dispatch chain only matched `springboot`. Now we:
    //   - accept `spring` as an alias and normalize it to `springboot`
    //   - reject unknown names with exit code 2 (tool error)
    const VALID_FRAMEWORKS = new Set([
        'express',
        'fastapi',
        'django',
        'flask',
        'nestjs',
        'rails',
        'grape',
        'springboot',
        'spring', // alias for springboot
    ]);
    let framework;
    let frameworkErrorMessage = null;
    if (options.framework !== undefined) {
        const requestedFw = options.framework;
        if (!VALID_FRAMEWORKS.has(requestedFw)) {
            // Defer the warning until after loadConfig so it appears in the right
            // place in the log stream (matching the auto-detect-failed path below).
            framework = 'unknown';
            frameworkErrorMessage =
                `Invalid framework '${requestedFw}'. Valid frameworks: ` +
                    `express, fastapi, django, flask, nestjs, rails, grape, springboot (alias: spring).`;
        }
        else {
            // Normalize `spring` alias → `springboot` so the scanner dispatch
            // (`if (fw === 'springboot')`) matches and the right scanner runs.
            framework = requestedFw === 'spring' ? 'springboot' : requestedFw;
        }
    }
    else {
        // v1.9.1: ancestor-aware detection — `--dir ./src` with package.json at
        // the repo root now auto-detects instead of failing. See
        // detectFrameworkSmart() above for the full resolution order.
        const detectDir = options.dir || process.cwd();
        const detected = await detectFrameworkSmart(detectDir);
        if (detected === null) {
            // Defer the warning until after loadConfig so it appears in the right
            // place in the log stream. For now, mark as unknown and warn later.
            framework = 'unknown';
        }
        else {
            framework = detected;
        }
    }
    // For machine-readable formats (json, sarif, generate-spec), redirect all
    // human-readable console.log output to stderr so stdout contains ONLY the
    // structured output. This lets users pipe `| jq` cleanly.
    //
    // v0.5.1: Added --generate-spec to the redirect list (BUG 1 fix).
    const isMachineReadable = options.format === 'json' || options.format === 'sarif' || options.generateSpec === true || (options.diff === true && (options.format === 'json' || options.format === 'sarif'));
    const origConsoleLog = console.log;
    if (isMachineReadable) {
        console.log = (...args) => console.error(...args);
    }
    const config = await (0, config_1.loadConfig)(cliFlags);
    // v1.9.0: validate the scan directory exists — previously a typo'd --dir
    // (e.g. --dir ./src but the folder is ./app) "scanned" nothing and exited 0,
    // silently passing CI. (Brutal-test agent 6-e bug #2.)
    if (config.dir && !fs.existsSync(config.dir)) {
        logger_1.logger.error(`Scan directory not found: ${config.dir}`);
        logger_1.logger.error('Exit code 2: tool error (directory does not exist)');
        process.exit(2);
    }
    if (config.dir && fs.existsSync(config.dir) && !fs.statSync(config.dir).isDirectory()) {
        logger_1.logger.error(`--dir must be a directory, not a file: ${config.dir}`);
        logger_1.logger.error('Exit code 2: tool error (--dir expects a directory)');
        process.exit(2);
    }
    // v1.9.0: strict --concurrency validation — a non-numeric value previously
    // fell back to 8 SILENTLY (typo like --concurrency 1O vs 10 went unnoticed).
    // (Brutal-test agent 6-e bug #3.)
    if (options.concurrency !== undefined && !/^\d+$/.test(String(options.concurrency))) {
        logger_1.logger.error(`Invalid --concurrency '${options.concurrency}'. Must be a positive integer (1-64).`);
        process.exit(2);
    }
    const showLogo = !isMachineReadable;
    // Handle unknown framework (auto-detection failed OR user passed an invalid
    // --framework name) now that config is loaded. The `frameworkErrorMessage`
    // field distinguishes the two cases so we can give an actionable message.
    if (framework === 'unknown') {
        if (showLogo) {
            if (frameworkErrorMessage) {
                logger_1.logger.error(frameworkErrorMessage);
                logger_1.logger.error('Exit code 2: tool error (invalid --framework name)');
            }
            else {
                logger_1.logger.error('Could not auto-detect framework. Use --framework express|fastapi|django|flask|nestjs|rails|grape|springboot');
                logger_1.logger.error('Exit code 2: tool error (framework not detected)');
            }
        }
        process.exit(2);
    }
    // Display the framework name nicely: if auto-detected, show the detected
    // name; if user-specified, show what they passed.
    const frameworkDisplay = options.framework === undefined
        ? `${framework} (auto-detected)`
        : framework;
    if (showLogo) {
        (0, logo_1.printBanner)(package_json_1.version);
    }
    logger_1.logger.info(`Directory : ${config.dir}`);
    logger_1.logger.info(`Spec file : ${config.spec ?? 'not provided'}`);
    logger_1.logger.info(`Format    : ${config.format}`);
    logger_1.logger.info(`Fail on   : ${config.failOn}`);
    logger_1.logger.info(`Framework : ${frameworkDisplay}`);
    let scannedRoutes = [];
    // v1.1.0: Track the comparison result for cloud upload
    let result = undefined;
    // v0.7.0: --concurrency is parsed once and passed to whichever scanner runs.
    const concurrency = (0, parallel_1.normalizeConcurrency)(options.concurrency);
    /**
     * v0.7.0: Run a single scan cycle. Extracted into a function so --watch
     * mode can call it repeatedly on file-change events.
     *
     * Returns the scanned routes — comparison/formatting/exit-code logic stays
     * in main() so we can reuse it for both one-shot and --watch runs.
     */
    async function runScan(fw) {
        if (fw === 'express') {
            logger_1.logger.info('Running Express.js route scanner...');
            return (0, express_1.scanExpress)(config.dir, config.ignore, config.authPatterns, concurrency);
        }
        if (fw === 'fastapi') {
            logger_1.logger.info('Running FastAPI route scanner...');
            return (0, fastapi_1.scanFastAPI)(config.dir, config.ignore, config.authPatterns, concurrency);
        }
        if (fw === 'django') {
            logger_1.logger.info('Running Django route scanner...');
            return (0, django_1.scanDjango)(config.dir, config.ignore, config.authPatterns, concurrency);
        }
        if (fw === 'flask') {
            logger_1.logger.info('Running Flask route scanner...');
            return (0, flask_1.scanFlask)(config.dir, config.ignore, config.authPatterns, concurrency);
        }
        if (fw === 'nestjs') {
            logger_1.logger.info('Running NestJS route scanner...');
            return (0, nestjs_1.scanNestJS)(config.dir, config.ignore, config.authPatterns, concurrency);
        }
        if (fw === 'rails') {
            logger_1.logger.info('Running Rails route scanner...');
            return (0, rails_1.scanRails)(config.dir, config.ignore, config.authPatterns, concurrency);
        }
        // v1.9.0: Grape dispatch — previously unreachable (see detectFramework note)
        if (fw === 'grape') {
            logger_1.logger.info('Running Grape route scanner...');
            return (0, grape_1.scanGrape)(config.dir, config.ignore, config.authPatterns, concurrency);
        }
        if (fw === 'springboot') {
            logger_1.logger.info('Running Spring Boot route scanner...');
            return (0, springboot_1.scanSpringBoot)(config.dir, config.ignore, config.authPatterns, concurrency);
        }
        return [];
    }
    scannedRoutes = await runScan(framework);
    const frameworkLabel = framework.charAt(0).toUpperCase() + framework.slice(1);
    logger_1.logger.success(`Found ${scannedRoutes.length} ${frameworkLabel} routes in ${config.dir} (concurrency: ${concurrency})`);
    // v1.9.0: Shared early-exit helper — runs the pending --cloud upload before
    // exiting so machine-readable modes (json/markdown/sarif, scan-only,
    // coverage, reverse, generate-spec) never silently drop the user's paid
    // sync. Previously only the main comparison path uploaded. (Brutal-test
    // agent 6-d bug B1.)
    const earlyExit = async (code = 0) => {
        if (options.cloud === true) {
            await runCloudUpload(config, framework, scannedRoutes);
        }
        process.exit(code);
    };
    // v1.9.0: Shared ABOM writer — previously ABOM generation lived ONLY at the
    // end of the main comparison path, so `--abom` combined with --reverse,
    // --coverage (only), or --generate-spec silently never wrote the manifest
    // (those paths exit early). Also fixes: raw stack trace on unwritable
    // --abom-output (now clean error + exit 2) and stdout pollution in quiet
    // formats. (Brutal-test agent 6-c bugs #6/#8/#9.)
    const writeAbomIfRequested = (findings, documentedRouteList = []) => {
        if (options.abom !== true)
            return;
        try {
            const documentedPaths = new Set();
            // v1.9.0: method-aware documented matching — GET /x is NOT documented
            // just because POST /x is in the spec. (Brutal-test agent 6-c bug #1.)
            const documentedMethodPaths = new Set();
            for (const dr of documentedRouteList) {
                documentedPaths.add(dr.path);
                documentedMethodPaths.add(`${dr.method.toUpperCase()} ${dr.path}`);
            }
            const manifest = (0, abom_1.generateABOM)(scannedRoutes, findings, {
                framework,
                directory: config.dir || '.',
                specFile: config.spec || null,
                toolVersion: package_json_1.version,
                documentedPaths,
                documentedMethodPaths,
            });
            const signedManifest = options.abomSign
                ? (0, abom_1.signABOM)(manifest, options.abomSign)
                : manifest;
            const outputPath = options.abomOutput || './abom.json';
            fs.writeFileSync(outputPath, JSON.stringify(signedManifest, null, 2));
            if (config.format !== 'json' && config.format !== 'markdown' && config.format !== 'sarif') {
                console.log((0, abom_1.formatABOMSummary)(signedManifest));
                logger_1.logger.success(`ABOM manifest written to ${outputPath}`);
            }
            // Quiet formats: file written, nothing printed (no stdout pollution).
        }
        catch (err) {
            logger_1.logger.error(`Could not write ABOM manifest: ${err instanceof Error ? err.message : String(err)}`);
            logger_1.logger.error('Exit code 2: tool error (ABOM output failed)');
            process.exit(2);
        }
    };
    scannedRoutes.forEach((r) => {
        // v1.7.0: Show the same 5-status auth label as the table formatter.
        let authTag;
        if (r.hasAuth)
            authTag = ' [auth]';
        else if (r.upstreamAuth)
            authTag = ' [upstream-auth]';
        else if (r.controllerAuth)
            authTag = ' [controller-auth]';
        else if (r.envOnly)
            authTag = ' [env-only]';
        else
            authTag = ' [no auth]';
        logger_1.logger.info(`  ${r.method} ${r.path} → ${r.file}:${r.line}${authTag}`);
    });
    // v0.7.0: --watch validation — must run BEFORE the --generate-spec block
    // below, otherwise --watch + --generate-spec would silently fall through
    // to the generate-spec path and exit 0 (defeating the rejection).
    if (options.watch) {
        if (options.generateSpec) {
            logger_1.logger.error('--watch cannot be combined with --generate-spec');
            process.exit(2);
        }
        if (options.format === 'json' || options.format === 'sarif') {
            logger_1.logger.error('--watch requires --format table (default). json/sarif output is not streamable.');
            process.exit(2);
        }
        if (!config.spec) {
            // Defer to the --diff/--spec check below — it will print the proper error
        }
    }
    // v1.9.0: --coverage scores the spec itself, so it is meaningless without
    // one. Previously it silently no-op'd (exit 0, no report, no error).
    // (Brutal-test agent 6-c bug #10.)
    if (options.coverage && !config.spec) {
        logger_1.logger.error('--coverage requires --spec (it scores the OpenAPI spec itself).');
        process.exit(2);
    }
    // v0.4.0: Auto-spec generation — generate OpenAPI spec from scanned routes
    // v0.5.1: Fix BUG 1 — restore console.log before outputting spec JSON
    // so log lines go to stderr and only the spec goes to stdout.
    if (options.generateSpec) {
        logger_1.logger.info('Generating OpenAPI spec from scanned routes...');
        const spec = (0, spec_2.generateSpec)(scannedRoutes, 'shadowaudit Generated API', package_json_1.version);
        // v1.9.0: --abom + --generate-spec previously never wrote the ABOM
        writeAbomIfRequested([]);
        // Restore console.log so spec JSON goes to real stdout
        console.log = origConsoleLog;
        console.log(spec);
        await earlyExit(0);
    }
    // v0.6.1: Fix BUG 1 — check --diff requires --spec BEFORE the !config.spec
    // check, so the user gets the correct error message and exit code.
    if (options.diff && !config.spec) {
        logger_1.logger.error('--diff mode requires --spec to compare against');
        process.exit(2);
    }
    // v3.0.0: report and check compare code against a spec — an empty comparison
    // would render an empty report / accept everything
    if ((options.report || options.check) && !config.spec) {
        logger_1.logger.error('--report and --check compare code against your API spec — add --spec <file>');
        process.exit(2);
    }
    if (options.updateBaseline && !options.check) {
        logger_1.logger.error('--update-baseline is used together with --check');
        process.exit(2);
    }
    // v0.7.0: --watch also requires --spec (separate from --diff)
    if (options.watch && !config.spec) {
        logger_1.logger.error('--watch mode requires --spec to compare against');
        process.exit(2);
    }
    if (!config.spec && !options.watch && !options.coverage) {
        // v1.0.5: --coverage, --allowlist, --abom, and --format json/markdown don't need --spec
        // v2.0.1: --format sarif belongs here too — it was silently emitting a 0-byte
        // document (exit 0) without a spec, breaking GitHub Code Scanning uploads.
        if (options.coverage || options.allowlist || options.abom || config.format === 'json' || config.format === 'markdown' || config.format === 'sarif') {
            // Don't exit — let the code flow to scan-only output
        }
        else {
            logger_1.logger.warn('No spec file provided — cannot detect shadow routes. Run with --spec openapi.json to find undocumented APIs.');
            // v1.5.0: Print the CTA block before exiting so users see the dashboard link
            // even when they run without --spec.
            // (We're in the else-branch where format is not json/markdown, so CTA is safe.)
            // v1.9.0: --cloud now uploads even without --spec (previously silently
            // skipped — the guide's `--dir ./src --cloud` example never synced).
            if (options.cloud === true) {
                await runCloudUpload(config, framework, scannedRoutes);
            }
            else {
                (0, cta_1.printCloudCTA)((0, cta_1.getStoredToken)());
            }
            // v1.5.0: --share works even without --spec (findings will be empty,
            // but the share link still shows the route inventory + framework).
            if (options.share === true) {
                const sharePayload = {
                    framework,
                    totalRoutes: scannedRoutes.filter(r => r.method !== 'USE').length,
                    undocumented: 0,
                    critical: 0,
                    high: 0,
                    findings: [],
                    expiresIn: '7d',
                };
                const shareResult = await (0, share_1.createShareReport)(sharePayload);
                (0, share_1.printShareResult)(shareResult);
            }
            // (--cloud already uploaded above if requested)
            process.exit(0);
        }
    }
    // v1.0.1: FIX 2 — Validate spec file BEFORE attempting comparison.
    // If spec is missing, invalid, or has no paths, exit 2 (tool error).
    if (config.spec && !options.generateSpec) {
        if (!fs.existsSync(config.spec)) {
            logger_1.logger.error(`Spec file not found: ${config.spec}`);
            logger_1.logger.error('Exit code 2: tool error (spec file missing)');
            process.exit(2);
        }
        // Try to parse the spec — if it fails, exit 2
        const rawSpecValidation = await (0, spec_1.parseSpecRaw)(config.spec);
        if (!rawSpecValidation) {
            logger_1.logger.error(`Could not parse spec file: ${config.spec}`);
            logger_1.logger.error('Exit code 2: tool error (spec file is invalid or unparseable)');
            process.exit(2);
        }
        // Check for missing paths key (but allow paths: {} — empty spec is valid for --coverage)
        const specObj = rawSpecValidation;
        if (specObj.paths === undefined || specObj.paths === null) {
            logger_1.logger.error(`Spec file has no 'paths' key: ${config.spec}`);
            logger_1.logger.error('Exit code 2: tool error (spec is not a valid OpenAPI/Swagger spec)');
            process.exit(2);
        }
    }
    // v1.0.1: FIX 4 — --ignore-paths filter
    // Filters routes from BOTH code and spec before comparison.
    // Supports: exact match (/health), prefix wildcard (/internal/*), universal (*)
    const ignorePaths = options.ignorePaths
        ? options.ignorePaths.split(',').map((p) => p.trim()).filter(Boolean)
        : [];
    const escapeRegex = (s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
    /**
     * Safely matches a route path against an allowlist / ignore pattern.
     * Handles non-string patterns (e.g. objects like { path: "..." }), glob wildcards (*), and prefix matches.
     */
    function routeMatchesPattern(pattern, routePath) {
        if (typeof pattern !== 'string') {
            if (pattern && typeof pattern === 'object') {
                const obj = pattern;
                const candidate = typeof obj.path === 'string' ? obj.path :
                    typeof obj.pattern === 'string' ? obj.pattern : null;
                if (candidate)
                    return routeMatchesPattern(candidate, routePath);
            }
            return false;
        }
        if (pattern === '*')
            return true;
        if (pattern.endsWith('/*')) {
            const prefix = pattern.slice(0, -2);
            if (prefix === '')
                return true;
            if (routePath === prefix || routePath.startsWith(prefix + '/'))
                return true;
            return false;
        }
        if (pattern.includes('*')) {
            const re = new RegExp('^' + pattern.split('*').map(escapeRegex).join('.*') + '$');
            return re.test(routePath);
        }
        return routePath === pattern;
    }
    function shouldIgnoreRoute(routePath) {
        if (ignorePaths.length === 0)
            return false;
        for (const pattern of ignorePaths) {
            if (routeMatchesPattern(pattern, routePath))
                return true;
        }
        return false;
    }
    // Apply filter to scanned routes
    if (ignorePaths.length > 0) {
        const before = scannedRoutes.length;
        scannedRoutes = scannedRoutes.filter((r) => !shouldIgnoreRoute(r.path));
        if (scannedRoutes.length < before) {
            logger_1.logger.info(`--ignore-paths: filtered ${before - scannedRoutes.length} route(s)`);
        }
    }
    // v1.0.4: --allowlist — load public route patterns from JSON file
    // Routes matching allowlist patterns are downgraded from CRITICAL → INFO
    // Format: { "public_routes": ["/health", "/.well-known/*", "/oauth/*"] }
    let allowlistPatterns = [];
    if (options.allowlist) {
        try {
            const allowlistContent = fs.readFileSync(options.allowlist, 'utf-8');
            const allowlistData = JSON.parse(allowlistContent);
            if (Array.isArray(allowlistData.public_routes)) {
                allowlistPatterns = allowlistData.public_routes;
                logger_1.logger.info(`--allowlist: loaded ${allowlistPatterns.length} public route patterns from ${options.allowlist}`);
            }
            else {
                logger_1.logger.warn(`--allowlist: no "public_routes" array found in ${options.allowlist}`);
            }
        }
        catch (err) {
            logger_1.logger.warn(`--allowlist: could not load ${options.allowlist}: ${err instanceof Error ? err.message : String(err)}`);
        }
    }
    function matchesAllowlist(routePath) {
        if (allowlistPatterns.length === 0)
            return false;
        for (const pattern of allowlistPatterns) {
            if (routeMatchesPattern(pattern, routePath))
                return true;
        }
        return false;
    }
    // v0.7.0: --watch requires --spec to be meaningful (without a spec there
    // is nothing to compare against). We also disallow --watch with --generate-spec
    // (the spec output goes to stdout once and exits — it can't stream) and
    // with json/sarif formats (impossible to read in a streaming log).
    // (Note: these checks already ran above — this block is preserved as
    // a defensive no-op marker for git blame clarity.)
    // v1.0.5: If no spec but --format json/markdown is requested, output routes only
    if (!config.spec && !options.watch && !options.generateSpec) {
        if (config.format === 'json') {
            // Output scanned routes as JSON (scan-only mode)
            console.log = origConsoleLog;
            const scanOutput = {
                scanMeta: {
                    tool: 'shadowaudit',
                    version: package_json_1.version,
                    timestamp: new Date().toISOString(),
                    framework,
                    stats: {
                        total: scannedRoutes.filter(r => r.method !== 'USE').length,
                        authDetected: scannedRoutes.filter(r => r.hasAuth).length,
                        noAuth: scannedRoutes.filter(r => !r.hasAuth && r.method !== 'USE').length,
                    },
                },
                scannedRoutes: scannedRoutes.filter(r => r.method !== 'USE'),
            };
            console.log(JSON.stringify(scanOutput, null, 2));
            if (!options.abom)
                await earlyExit(0);
        }
        else if (config.format === 'markdown') {
            console.log = origConsoleLog;
            const lines = [];
            lines.push('## 🔍 ShadowAudit — Route Scan (no spec)');
            lines.push('');
            lines.push(`**${scannedRoutes.length} routes detected** (${scannedRoutes.filter(r => r.hasAuth).length} with auth, ${scannedRoutes.filter(r => !r.hasAuth && r.method !== 'USE').length} without auth)`);
            lines.push('');
            lines.push('| Method | Path | File | Auth |');
            lines.push('|--------|------|------|------|');
            for (const r of scannedRoutes.filter(r => r.method !== 'USE').slice(0, 50)) {
                lines.push(`| ${r.method} | \`${r.path}\` | ${r.file}:${r.line} | ${r.hasAuth ? '✅' : '❌'} |`);
            }
            if (scannedRoutes.length > 50) {
                lines.push(`\n*...and ${scannedRoutes.length - 50} more routes*`);
            }
            console.log(lines.join('\n'));
            if (!options.abom)
                await earlyExit(0);
        }
        else if (config.format === 'sarif') {
            // v3.0.0: scan-only SARIF — emit a valid empty document so CI uploads
            // don't silently produce a 0-byte file (sarif now reaches this block
            // without a spec via the allow-list above).
            console.log = origConsoleLog;
            const scanOnlyResult = {
                scannedRoutes: scannedRoutes,
                documentedRoutes: [],
                undocumentedRoutes: [],
                findings: [],
                stats: {
                    total: scannedRoutes.filter(r => r.method !== 'USE').length,
                    documented: 0,
                    undocumented: 0,
                    critical: 0,
                    high: 0,
                    info: 0,
                },
            };
            console.log((0, index_1.formatSarif)(scanOnlyResult));
            if (!options.abom)
                await earlyExit(0);
        }
        else {
            // Table format — show route list
            logger_1.logger.info('');
            logger_1.logger.info('════════════════════════════════════════════════');
            logger_1.logger.info('  Scan-only mode (no spec — showing all detected routes)');
            logger_1.logger.info('════════════════════════════════════════════════');
            logger_1.logger.info('');
            scannedRoutes.filter(r => r.method !== 'USE').forEach(r => {
                // v1.7.0: Show the same 5-status auth label as the table formatter.
                let authTag;
                if (r.hasAuth)
                    authTag = ' [auth]';
                else if (r.upstreamAuth)
                    authTag = ' [upstream-auth]';
                else if (r.controllerAuth)
                    authTag = ' [controller-auth]';
                else if (r.envOnly)
                    authTag = ' [env-only]';
                else
                    authTag = ' [no auth]';
                logger_1.logger.info(`  ${r.method} ${r.path} → ${r.file}:${r.line}${authTag}`);
            });
            logger_1.logger.info('');
            logger_1.logger.info(`Total: ${scannedRoutes.filter(r => r.method !== 'USE').length} routes (${scannedRoutes.filter(r => r.hasAuth).length} with auth, ${scannedRoutes.filter(r => !r.hasAuth && r.method !== 'USE').length} without auth)`);
            // Apply allowlist if provided
            if (allowlistPatterns.length > 0) {
                const publicRoutes = scannedRoutes.filter(r => !r.hasAuth && matchesAllowlist(r.path));
                if (publicRoutes.length > 0) {
                    logger_1.logger.info('');
                    logger_1.logger.info(`--allowlist: ${publicRoutes.length} route(s) match public patterns (downgraded)`);
                }
            }
            // In table mode, always show feedback line
            console.log('\n💬 Found a bug or want a feature? → https://gitlab.com/theredhacker0345/shadowaudit/discussions');
            // v1.2.2: Don't exit if --abom is set — let the code flow to ABOM generation
            if (!options.abom) {
                await earlyExit(0);
            }
        }
    }
    // v0.7.0: Extracted into a function so --watch can call it on every file-change event.
    // Returns the exit code that WOULD be used (watch mode never actually exits on findings).
    async function runComparisonAndFormat(routes, fw, isWatchIteration = false) {
        if (isWatchIteration) {
            // Print a separator so the user can tell scans apart in the streaming log
            console.log('');
            console.log('═'.repeat(60));
            console.log(`  ↻ Re-scan at ${new Date().toLocaleTimeString()} (watch mode)`);
            console.log('═'.repeat(60));
        }
        // v1.9.0: without a spec there is nothing to compare — previously this
        // called parseSpec(undefined), warned "Spec file not found: undefined",
        // flagged every route as a phantom CRITICAL finding (exit 1), and in json
        // mode printed a SECOND concatenated JSON document after the scan-only
        // one. (Brutal-test agent 6-c bug #5.) Callers that reach here without a
        // spec have already printed their scan-only output.
        if (!config.spec) {
            return 0;
        }
        // Reload spec on every watch iteration — the user may have edited it
        const rawSpec = await (0, spec_1.parseSpecRaw)(config.spec);
        let documentedRoutes = await (0, spec_1.parseSpec)(config.spec);
        const prefixes = rawSpec ? (0, comparator_1.extractSpecPrefixes)(rawSpec) : {};
        // v1.0.1: Apply --ignore-paths to documented routes too (for --reverse mode)
        if (ignorePaths.length > 0) {
            const before = documentedRoutes.length;
            documentedRoutes = documentedRoutes.filter((dr) => !shouldIgnoreRoute(dr.path));
            if (documentedRoutes.length < before) {
                logger_1.logger.info(`--ignore-paths: filtered ${before - documentedRoutes.length} spec route(s)`);
            }
        }
        // v1.0.0: --coverage — score spec completeness
        if (options.coverage && rawSpec) {
            const coverage = (0, comparator_2.scoreSpecCoverage)(rawSpec);
            console.log('');
            console.log('═'.repeat(50));
            console.log('  OpenAPI Spec Coverage Report');
            console.log('═'.repeat(50));
            const pct = (n, d) => d === 0 ? 'N/A' : `${Math.round(n / d * 100)}%`;
            console.log(`  Total documented routes : ${coverage.totalDocumented}`);
            console.log(`  With description        : ${coverage.withDescription}/${coverage.totalDocumented} (${pct(coverage.withDescription, coverage.totalDocumented)})`);
            console.log(`  With parameters         : ${coverage.withParameters}/${coverage.totalDocumented} (${pct(coverage.withParameters, coverage.totalDocumented)})`);
            console.log(`  With response schemas   : ${coverage.withResponses}/${coverage.totalDocumented} (${pct(coverage.withResponses, coverage.totalDocumented)})`);
            console.log(`  With security scheme    : ${coverage.withSecurity}/${coverage.totalDocumented} (${pct(coverage.withSecurity, coverage.totalDocumented)})`);
            console.log('─'.repeat(50));
            const scoreColor = coverage.score >= 75 ? '\x1b[32m' : coverage.score >= 50 ? '\x1b[33m' : '\x1b[31m';
            console.log(`  Spec Coverage Score     : ${scoreColor}${coverage.score}/100\x1b[0m`);
            console.log('═'.repeat(50));
            console.log('');
            // If --coverage is combined with --format json, also output the coverage object
            // v1.9.0 FIX: restore console.log JUST for the JSON — previously the
            // redirect (stderr) was still active, so `--coverage --format json`
            // produced EMPTY stdout while the JSON went to stderr.
            // (Brutal-test agent 6-c bug #2.)
            if (config.format === 'json') {
                const coverageOutput = JSON.stringify({ specCoverage: coverage }, null, 2);
                console.log = origConsoleLog;
                console.log(coverageOutput);
            }
            // If only --coverage was requested (no --reverse, no normal scan), exit
            if (options.coverage && !options.reverse && !options.diff) {
                // v1.9.0: --abom + --coverage previously never wrote the ABOM
                writeAbomIfRequested([], documentedRoutes);
                if (config.format !== 'json' && config.format !== 'markdown' && config.format !== 'sarif') {
                    console.log('\n💬 Found a bug or want a feature? → https://gitlab.com/theredhacker0345/shadowaudit/discussions');
                }
                await earlyExit(0);
            }
        }
        // v1.0.0: --reverse — find dead spec entries (routes in spec NOT in code)
        if (options.reverse) {
            // v1.0.1 FIX: Apply --ignore-paths to documentedRoutes BEFORE reverse comparison
            let reverseDocRoutes = documentedRoutes;
            if (ignorePaths.length > 0) {
                reverseDocRoutes = documentedRoutes.filter((dr) => !shouldIgnoreRoute(dr.path));
            }
            const reverseResult = (0, comparator_2.reverseCompareRoutes)(routes, reverseDocRoutes, {
                specBasePath: prefixes.basePath,
                specServerPrefix: prefixes.serverPrefix,
            });
            console.log('');
            console.log('═'.repeat(50));
            console.log('  Reverse Mode — Dead Spec Entries');
            console.log('═'.repeat(50));
            console.log(`  Total spec routes    : ${reverseResult.stats.totalSpecRoutes}`);
            console.log(`  Matched in code      : ${reverseResult.stats.matchedInCode}`);
            console.log(`  Dead spec entries    : ${reverseResult.stats.deadEntries}`);
            console.log('═'.repeat(50));
            console.log('');
            if (reverseResult.deadSpecEntries.length > 0) {
                console.log('Dead spec entries (in spec but NOT in code):');
                console.log('');
                for (const entry of reverseResult.deadSpecEntries) {
                    console.log(`  ${entry.method} ${entry.path}`);
                }
                console.log('');
                console.log(`→ ${reverseResult.deadSpecEntries.length} dead spec entries found. These may be removed endpoints, renamed routes, or typos.`);
            }
            else {
                console.log('✓ No dead spec entries — all spec routes exist in code.');
            }
            if (config.format === 'json') {
                // v1.0.1 FIX: Restore console.log so reverse JSON goes to real stdout
                console.log = origConsoleLog;
                const reverseOutput = JSON.stringify({
                    reverseMode: true,
                    stats: reverseResult.stats,
                    deadSpecEntries: reverseResult.deadSpecEntries,
                }, null, 2);
                console.log(reverseOutput);
            }
            else if (config.format !== 'markdown' && config.format !== 'sarif') {
                console.log('\n💬 Found a bug or want a feature? → https://gitlab.com/theredhacker0345/shadowaudit/discussions');
            }
            // v1.9.0: --abom + --reverse previously never wrote the ABOM
            writeAbomIfRequested([], documentedRoutes);
            await earlyExit(reverseResult.deadSpecEntries.length > 0 ? 1 : 0);
        }
        result = (0, comparator_1.compareRoutes)(routes, documentedRoutes, {
            specBasePath: prefixes.basePath,
            specServerPrefix: prefixes.serverPrefix,
        });
        // v1.6.0: Apply .shadowauditignore — exclude routes matching patterns
        // from the .shadowauditignore file in the scan directory.
        // This filters BOTH the findings array AND the scannedRoutes (so the
        // "total routes scanned" count stays accurate).
        try {
            const { loadIgnoreFile, filterIgnoredRoutes } = require('./utils/ignore-file');
            const ignore = loadIgnoreFile(config.dir || '.');
            if (ignore.fileCount > 0) {
                const beforeFindings = result.findings.length;
                const beforeRoutes = result.scannedRoutes.length;
                result.findings = filterIgnoredRoutes(ignore, result.findings);
                result.scannedRoutes = filterIgnoredRoutes(ignore, result.scannedRoutes);
                result.undocumentedRoutes = filterIgnoredRoutes(ignore, result.undocumentedRoutes);
                // Recalculate stats
                result.stats.total = result.scannedRoutes.length;
                result.stats.undocumented = result.undocumentedRoutes.length;
                result.stats.documented = result.stats.total - result.stats.undocumented;
                result.stats.critical = result.findings.filter(f => f.severity === 'CRITICAL').length;
                result.stats.high = result.findings.filter(f => f.severity === 'HIGH').length;
                result.stats.info = result.findings.filter(f => f.severity === 'INFO').length;
                const skipped = beforeFindings - result.findings.length;
                const skippedRoutes = beforeRoutes - result.scannedRoutes.length;
                if (skipped > 0 || skippedRoutes > 0) {
                    logger_1.logger.info(`.shadowauditignore: excluded ${skipped} finding(s) and ${skippedRoutes} route(s) matching ${ignore.fileCount} pattern(s)`);
                }
            }
        }
        catch (ignoreErr) {
            // Non-fatal — if ignore file loading fails, continue without filtering
            console.warn('Warning: .shadowauditignore parsing failed —', ignoreErr.message);
        }
        // v1.0.4: Apply --allowlist — downgrade CRITICAL → INFO for public routes
        if (allowlistPatterns.length > 0 && result.findings.length > 0) {
            let downgraded = 0;
            for (const finding of result.findings) {
                if (finding.severity === 'CRITICAL' && matchesAllowlist(finding.route.path)) {
                    finding.severity = 'INFO';
                    finding.reason = 'Route matches allowlist pattern — intentionally public (downgraded from CRITICAL)';
                    downgraded++;
                }
            }
            if (downgraded > 0) {
                // Recalculate stats
                result.stats.critical = result.findings.filter(f => f.severity === 'CRITICAL').length;
                result.stats.high = result.findings.filter(f => f.severity === 'HIGH').length;
                result.stats.info = result.findings.filter(f => f.severity === 'INFO').length;
                logger_1.logger.info(`--allowlist: downgraded ${downgraded} CRITICAL → INFO (public routes)`);
            }
        }
        // v0.6.0: --diff mode
        let diffResult = null;
        let effectiveFindings = result.findings;
        let isDiffFirstRun = false;
        if (options.diff) {
            const cacheFile = path.join(process.cwd(), diff_1.CACHE_FILENAME);
            (0, diff_1.ensureGitignore)(process.cwd());
            const cache = (0, diff_1.loadCache)(cacheFile);
            const currentMeta = {
                dir: config.dir || '.',
                spec: config.spec || '',
                framework: fw,
            };
            if (!cache) {
                isDiffFirstRun = true;
                logger_1.logger.info('First run — no previous scan to compare. Showing all findings. Cache saved.');
            }
            else if (cache.version !== diff_1.CACHE_VERSION) {
                logger_1.logger.warn(`Cache from older version (${cache.version}), running full scan`);
            }
            else if (cache.scanMeta.dir !== currentMeta.dir ||
                cache.scanMeta.spec !== currentMeta.spec) {
                logger_1.logger.warn('Cache is from different scan target, running full scan');
            }
            else {
                const cachedFindings = cache.findings.map((cf) => ({
                    route: { method: cf.method, path: cf.path, file: cf.file, line: cf.line, hasAuth: cf.hasAuth },
                    severity: cf.severity,
                    reason: cf.severity === 'CRITICAL'
                        ? 'Undocumented route with no authentication middleware detected — publicly accessible shadow API'
                        : 'Undocumented route — missing from OpenAPI spec but authentication middleware is present',
                }));
                diffResult = (0, diff_1.computeDiff)(result.findings, cachedFindings);
                effectiveFindings = diffResult.newFindings;
                logger_1.logger.info('─'.repeat(50));
                logger_1.logger.info(`Diff: ${diffResult.newFindings.length} new, ${diffResult.resolvedFindings.length} resolved, ${diffResult.unchangedFindings.length} unchanged`);
                logger_1.logger.info('─'.repeat(50));
            }
            (0, diff_1.saveCache)(cacheFile, result.findings, currentMeta);
        }
        logger_1.logger.info('─'.repeat(50));
        logger_1.logger.info(`Total routes scanned : ${result.stats.total}`);
        logger_1.logger.info(`Documented           : ${result.stats.documented}`);
        logger_1.logger.info(`Undocumented         : ${result.stats.undocumented}`);
        logger_1.logger.info('─'.repeat(50));
        // v0.5.0: Calculate exit code BEFORE formatting so JSON output includes it
        // v0.6.0: In diff mode, exit code is based on NEW findings only
        let shouldFail = false;
        const findingsForExitCode = options.diff ? effectiveFindings : result.findings;
        const criticalCount = findingsForExitCode.filter(f => f.severity === 'CRITICAL').length;
        const highCount = findingsForExitCode.filter(f => f.severity === 'HIGH').length;
        if (config.failOn === 'critical' && criticalCount > 0) {
            shouldFail = true;
        }
        else if (config.failOn === 'high' && (criticalCount > 0 || highCount > 0)) {
            shouldFail = true;
        }
        else if (config.failOn === 'info' && findingsForExitCode.length > 0) {
            shouldFail = true;
        }
        // v3.0.0: CI gate — fail only on findings absent from the committed baseline
        let checkSummary = null;
        if (options.check) {
            const baselinePath = 'shadowaudit-baseline.json';
            if (options.updateBaseline) {
                // Current findings are accepted; the file is (re)written after
                // formatting below, and the run always exits 0.
                shouldFail = false;
            }
            else {
                if (!fs.existsSync(baselinePath)) {
                    logger_1.logger.error(`Baseline not found: ${baselinePath}`);
                    logger_1.logger.error('Run once with --check --update-baseline to accept current findings, then commit the baseline file.');
                    process.exit(2);
                }
                let baseline;
                try {
                    baseline = (0, check_1.loadBaseline)(fs.readFileSync(baselinePath, 'utf8'));
                }
                catch (err) {
                    logger_1.logger.error(`Could not read baseline: ${err instanceof Error ? err.message : err}`);
                    process.exit(2);
                }
                checkSummary = (0, check_1.computeCheck)(result, baseline);
                // The gate replaces fail-on semantics: the baseline defines what is
                // accepted, so pre-existing findings never fail the build.
                shouldFail = !checkSummary.passed;
            }
        }
        let exitCode = shouldFail ? 1 : 0;
        // Restore console.log for machine-readable formats (one-shot mode only;
        // --watch already errored out above for json/sarif)
        if (isMachineReadable) {
            console.log = origConsoleLog;
        }
        // v0.6.0: If diff mode, replace findings with diff findings for display
        let displayResult = result;
        if (options.diff && diffResult) {
            const diffResultAdjusted = {
                ...result,
                findings: diffResult.newFindings,
                stats: {
                    ...result.stats,
                    critical: diffResult.newFindings.filter(f => f.severity === 'CRITICAL').length,
                    high: diffResult.newFindings.filter(f => f.severity === 'HIGH').length,
                    info: diffResult.newFindings.filter(f => f.severity === 'INFO').length,
                },
            };
            displayResult = diffResultAdjusted;
            (0, index_1.runFormatter)(diffResultAdjusted, config, exitCode);
            if (config.format === 'table' && diffResult.resolvedFindings.length > 0) {
                console.log('');
                console.log('✓ Resolved since last scan:');
                diffResult.resolvedFindings.forEach(f => {
                    console.log(`  ✓ ${f.route.method} ${f.route.path} (${f.route.file}:${f.route.line})`);
                });
            }
        }
        else {
            (0, index_1.runFormatter)(displayResult, config, exitCode);
        }
        // v3.0.0: HTML report, baseline write, and gate summary — after formatting;
        // notices go to console.error so machine-readable stdout (json/sarif) stays
        // clean for jq pipes and SARIF uploads
        if (options.report) {
            const reportPath = typeof options.report === 'string' && options.report !== '' ? options.report : 'shadowaudit-report.html';
            try {
                fs.writeFileSync(reportPath, (0, html_1.formatHtmlReport)(displayResult, package_json_1.version, { newFindings: checkSummary?.newFindings }));
                console.error(`HTML report written: ${reportPath}`);
            }
            catch (err) {
                logger_1.logger.error(`Could not write report: ${err instanceof Error ? err.message : err}`);
                process.exit(2);
            }
        }
        if (options.check && options.updateBaseline) {
            try {
                fs.writeFileSync('shadowaudit-baseline.json', JSON.stringify((0, check_1.makeBaseline)(result), null, 2));
                console.error('Baseline written: shadowaudit-baseline.json');
            }
            catch (err) {
                logger_1.logger.error(`Could not write baseline: ${err instanceof Error ? err.message : err}`);
                process.exit(2);
            }
        }
        if (checkSummary) {
            console.error(`Check: ${checkSummary.newFindings.length} new, ${checkSummary.legacyCount} legacy accepted via baseline`);
        }
        return exitCode;
    }
    const initialExitCode = await runComparisonAndFormat(scannedRoutes, framework, false);
    // v1.5.0: GitHub Actions integration — emit ::error/::warning annotations
    // and append a markdown summary to $GITHUB_STEP_SUMMARY.
    // Only runs when GITHUB_ACTIONS === 'true'.
    const scanResultForGA = result;
    if (scanResultForGA?.findings) {
        (0, github_annotations_1.runGitHubActionsIntegration)(scanResultForGA.findings);
    }
    // v0.7.0: --watch mode
    if (options.watch) {
        // In watch mode we NEVER exit non-zero on findings — that would kill the
        // watcher in CI, but --watch is for dev-time feedback, not CI gating.
        // The exit code is reported via the formatter for visibility but the
        // process stays alive.
        logger_1.logger.info('');
        logger_1.logger.info('👁  Watching for file changes (debounced 300ms, Ctrl+C to exit)');
        logger_1.logger.info('');
        let scanInProgress = false;
        let pendingRescan = false;
        const triggerRescan = async () => {
            if (scanInProgress) {
                // If a save happens mid-scan, queue one more scan after the current
                // one finishes. This guarantees we always end at the latest state.
                pendingRescan = true;
                return;
            }
            scanInProgress = true;
            try {
                const freshRoutes = await runScan(framework);
                const fwLabel = framework.charAt(0).toUpperCase() + framework.slice(1);
                logger_1.logger.success(`Found ${freshRoutes.length} ${fwLabel} routes (re-scan)`);
                await runComparisonAndFormat(freshRoutes, framework, true);
            }
            catch (err) {
                logger_1.logger.warn(`Re-scan failed: ${err instanceof Error ? err.message : String(err)}`);
            }
            finally {
                scanInProgress = false;
                if (pendingRescan) {
                    pendingRescan = false;
                    // Schedule one more scan to catch changes that arrived mid-scan
                    setTimeout(triggerRescan, 50);
                }
            }
        };
        const watcher = (0, watch_1.watchDirectory)(config.dir, triggerRescan);
        (0, watch_1.installCleanExit)(() => {
            logger_1.logger.info('');
            logger_1.logger.info('✋ Watch stopped. Exiting cleanly.');
            watcher.close();
        }, 0);
        // The fs.watch handle (persistent: true) keeps the event loop alive.
        // No need for a keepAlive interval — it would just add noise.
        // Return without calling process.exit() — the watcher + SIGINT handler
        // take over from here.
        return;
    }
    // v1.0.2: Feedback line — printed after all output, only in table format
    if (config.format !== 'json' && config.format !== 'markdown' && config.format !== 'sarif') {
        console.log('\n💬 Found a bug or want a feature? → https://gitlab.com/theredhacker0345/shadowaudit/discussions');
    }
    // v1.2.0: ABOM (API Bill of Materials) generation
    // v1.9.0: moved into the shared writeAbomIfRequested helper (also used by
    // the reverse/coverage/generate-spec early-exit paths so --abom composes
    // with every mode).
    if (options.abom === true) {
        const scanResult = result;
        const findings = scanResult?.findings ?? [];
        writeAbomIfRequested(findings, scanResult?.documentedRoutes ?? []);
    }
    // v1.1.0: Cloud upload + upgrade trigger
    // If --cloud is set, push scan results to the dashboard.
    // Always print the upgrade trigger line (non-intrusive, one line).
    if (options.cloud === true) {
        // Use 'as' to bypass TS control-flow narrowing (result may be assigned
        // in a conditional block above, but TS incorrectly narrows to 'never')
        const scanResult = result;
        await runCloudUpload(config, framework, scannedRoutes, scanResult);
    }
    else {
        // v1.5.0: Even without --cloud, print the CTA block with the dashboard URL
        // and badge markdown so users know where to view their results.
        if (config.format !== 'json' && config.format !== 'markdown' && config.format !== 'sarif') {
            (0, cloud_1.printUpgradeTrigger)();
            (0, cta_1.printCloudCTA)((0, cta_1.getStoredToken)());
        }
    }
    // v1.5.0: --share — create a shareable read-only report link
    if (options.share === true) {
        const scanResult = result;
        const findings = scanResult?.findings ?? [];
        const sharePayload = {
            framework,
            totalRoutes: scannedRoutes.filter(r => r.method !== 'USE').length,
            undocumented: findings.length,
            critical: findings.filter(f => f.severity === 'CRITICAL').length,
            high: findings.filter(f => f.severity === 'HIGH').length,
            findings: findings.map(f => ({
                severity: f.severity,
                method: f.route.method,
                path: f.route.path,
                file: f.route.file,
                line: f.route.line,
                hasAuth: f.route.hasAuth,
            })),
            expiresIn: '7d',
        };
        if (config.format !== 'json' && config.format !== 'markdown' && config.format !== 'sarif') {
            const shareResult = await (0, share_1.createShareReport)(sharePayload);
            (0, share_1.printShareResult)(shareResult);
        }
    }
    process.exit(initialExitCode);
}
main();
//# sourceMappingURL=index.js.map