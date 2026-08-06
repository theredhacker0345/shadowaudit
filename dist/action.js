#!/usr/bin/env node
"use strict";
/**
 * GitHub Action entry point for shadowaudit.
 *
 * This file is compiled to `dist/action.js` and referenced by `action.yml`
 * as the action's `runs.main`. It is SEPARATE from `src/index.ts` (the CLI
 * entry point) because:
 *
 *   - The CLI reads config from commander flags + cosmiconfig
 *   - The action reads config from `INPUT_*` environment variables that
 *     GitHub Actions sets automatically from the `action.yml` inputs
 *
 * The action ALSO:
 *   - Writes structured outputs to `$GITHUB_OUTPUT` (findings-count,
 *     critical-count, high-count) so downstream workflow steps can use them
 *   - Optionally posts the scan results as a PR comment via the GitHub
 *     REST API (when `post-comment: 'true'` and a token is available)
 *
 * We deliberately do NOT use `@actions/core` — it's an extra dependency.
 * Reading env vars and writing to `$GITHUB_OUTPUT` directly is simpler and
 * keeps the action bundle minimal.
 */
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
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const logger_1 = require("./utils/logger");
const express_1 = require("./scanners/express");
const fastapi_1 = require("./scanners/fastapi");
const django_1 = require("./scanners/django");
const flask_1 = require("./scanners/flask");
const nestjs_1 = require("./scanners/nestjs");
const rails_1 = require("./scanners/rails");
const springboot_1 = require("./scanners/springboot");
const spec_1 = require("./parsers/spec");
const comparator_1 = require("./comparator");
const index_1 = require("./formatters/index");
const comment_1 = require("./github/comment");
const DEFAULT_AUTH_PATTERNS = [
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
const DEFAULT_IGNORE = ['node_modules', 'dist', '.git', 'coverage'];
/**
 * Auto-detects the web framework of a project by inspecting dependency
 * manifest files. Duplicated from src/index.ts (rather than imported) to
 * keep the GitHub Action bundle self-contained.
 *
 *   1. package.json exists              → 'express'
 *   2. requirements.txt contains fastapi → 'fastapi'
 *   3. requirements.txt contains django  → 'django'
 *   4. pyproject.toml contains fastapi    → 'fastapi'
 *   5. pyproject.toml contains django     → 'django'
 *   6. none of the above                  → null
 */
async function detectFramework(dir) {
    const pkgJsonPath = path.join(dir, 'package.json');
    if (fs.existsSync(pkgJsonPath)) {
        try {
            const pkg = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf-8'));
            const deps = { ...pkg.dependencies, ...pkg.devDependencies };
            if (deps['@nestjs/core'])
                return 'nestjs';
            return 'express';
        }
        catch {
            return 'express';
        }
    }
    // v0.8.0: Rails detection via Gemfile / Gemfile.lock
    const gemfilePath = path.join(dir, 'Gemfile');
    if (fs.existsSync(gemfilePath)) {
        try {
            const gemfile = fs.readFileSync(gemfilePath, 'utf-8').toLowerCase();
            if (gemfile.includes("'rails'") || gemfile.includes('"rails"') || gemfile.includes('gem "rails') || gemfile.includes("gem 'rails")) {
                return 'rails';
            }
        }
        catch {
            // ignore
        }
    }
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
 * Writes a `name=value` line to the `$GITHUB_OUTPUT` file so the value
 * becomes available as an output of this action step (consumable by
 * downstream steps via `${{ steps.<id>.outputs.<name> }}`).
 *
 * Silently no-ops when `GITHUB_OUTPUT` is unset (e.g. when running the
 * action locally for testing).
 */
function setActionOutput(name, value) {
    const outputFile = process.env.GITHUB_OUTPUT;
    if (!outputFile)
        return;
    try {
        fs.appendFileSync(outputFile, `${name}=${value}\n`);
    }
    catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        logger_1.logger.warn(`Could not write action output ${name}: ${msg}`);
    }
}
/**
 * Parses the PR number from `GITHUB_REF` when the action runs on a
 * `pull_request` event.
 *
 *   GITHUB_REF=refs/pull/42/merge  →  prNumber = 42
 *   GITHUB_REF=refs/heads/main     →  prNumber = 0 (not a PR)
 */
function extractPrNumber() {
    const ref = process.env.GITHUB_REF || '';
    const match = ref.match(/^refs\/pull\/(\d+)\//);
    return match ? parseInt(match[1], 10) : 0;
}
async function runAction() {
    // Read inputs from environment. GitHub Actions uppercases input names
    // and prefixes them with `INPUT_`. Hyphenated names like `fail-on`
    // become `INPUT_FAIL-ON` (hyphen preserved).
    const dir = process.env.INPUT_DIR || '.';
    const spec = process.env.INPUT_SPEC || '';
    const format = (process.env.INPUT_FORMAT || 'table');
    const failOn = (process.env['INPUT_FAIL-ON'] ||
        'critical');
    const frameworkInput = process.env.INPUT_FRAMEWORK || 'auto';
    const postComment = process.env.INPUT_POST_COMMENT !== 'false';
    const token = process.env['INPUT_GITHUB-TOKEN'] || process.env.GITHUB_TOKEN || '';
    const config = {
        dir,
        spec: spec || undefined,
        format,
        failOn,
        authPatterns: DEFAULT_AUTH_PATTERNS,
        ignore: DEFAULT_IGNORE,
    };
    // Resolve the actual framework: explicit input > auto-detection.
    let framework;
    if (frameworkInput !== 'auto') {
        framework = frameworkInput;
    }
    else {
        const detected = await detectFramework(dir);
        if (detected === null) {
            logger_1.logger.warn('Could not auto-detect framework. Set the `framework` input to express|fastapi|django');
            process.exit(0);
        }
        framework = detected;
        const display = detected.charAt(0).toUpperCase() + detected.slice(1);
        logger_1.logger.info(`Auto-detected framework: ${display}`);
    }
    logger_1.logger.info('shadowaudit v0.1.0 — GitHub Action mode');
    logger_1.logger.info(`Directory : ${config.dir}`);
    logger_1.logger.info(`Spec file : ${config.spec ?? 'not provided'}`);
    logger_1.logger.info(`Format    : ${config.format}`);
    logger_1.logger.info(`Fail on   : ${config.failOn}`);
    logger_1.logger.info(`Framework : ${framework}`);
    logger_1.logger.info(`Post PR comment: ${postComment ? 'yes' : 'no'}`);
    logger_1.logger.info('─'.repeat(50));
    // STEP 1 — Scan routes
    let scannedRoutes = [];
    if (framework === 'express') {
        logger_1.logger.info('Running Express.js route scanner...');
        scannedRoutes = await (0, express_1.scanExpress)(config.dir, config.ignore, config.authPatterns);
        logger_1.logger.success(`Found ${scannedRoutes.length} routes in ${config.dir}`);
    }
    else if (framework === 'fastapi') {
        logger_1.logger.info('Running FastAPI route scanner...');
        scannedRoutes = await (0, fastapi_1.scanFastAPI)(config.dir, config.ignore, config.authPatterns);
        logger_1.logger.success(`Found ${scannedRoutes.length} FastAPI routes in ${config.dir}`);
    }
    else if (framework === 'django') {
        logger_1.logger.info('Running Django route scanner...');
        scannedRoutes = await (0, django_1.scanDjango)(config.dir, config.ignore, config.authPatterns);
        logger_1.logger.success(`Found ${scannedRoutes.length} Django routes in ${config.dir}`);
    }
    else if (framework === 'flask') {
        logger_1.logger.info('Running Flask route scanner...');
        scannedRoutes = await (0, flask_1.scanFlask)(config.dir, config.ignore, config.authPatterns);
        logger_1.logger.success(`Found ${scannedRoutes.length} Flask routes in ${config.dir}`);
    }
    else if (framework === 'nestjs') {
        logger_1.logger.info('Running NestJS route scanner...');
        scannedRoutes = await (0, nestjs_1.scanNestJS)(config.dir, config.ignore, config.authPatterns);
        logger_1.logger.success(`Found ${scannedRoutes.length} NestJS routes in ${config.dir}`);
    }
    else if (framework === 'rails') {
        logger_1.logger.info('Running Rails route scanner...');
        scannedRoutes = await (0, rails_1.scanRails)(config.dir, config.ignore, config.authPatterns);
        logger_1.logger.success(`Found ${scannedRoutes.length} Rails routes in ${config.dir}`);
    }
    else if (framework === 'springboot') {
        logger_1.logger.info('Running Spring Boot route scanner...');
        scannedRoutes = await (0, springboot_1.scanSpringBoot)(config.dir, config.ignore, config.authPatterns);
        logger_1.logger.success(`Found ${scannedRoutes.length} Spring Boot routes in ${config.dir}`);
    }
    // STEP 2 — Compare against spec (if provided)
    let result;
    if (!config.spec) {
        logger_1.logger.warn('No spec file provided — skipping delta comparison.');
        // No spec → use safety net (hasSpec=false → 0 findings)
        result = (0, comparator_1.compareRoutes)(scannedRoutes, [], {}, false);
    }
    else {
        const rawSpec = await (0, spec_1.parseSpecRaw)(config.spec);
        const documentedRoutes = await (0, spec_1.parseSpec)(config.spec);
        const prefixes = rawSpec ? (0, comparator_1.extractSpecPrefixes)(rawSpec) : {};
        // Spec provided → hasSpec=true (default). Even if paths:{} returns [],
        // all routes should be flagged as undocumented.
        result = (0, comparator_1.compareRoutes)(scannedRoutes, documentedRoutes, {
            specBasePath: prefixes.basePath,
            specServerPrefix: prefixes.serverPrefix,
        });
    }
    logger_1.logger.info('─'.repeat(50));
    logger_1.logger.info(`Total routes scanned : ${result.stats.total}`);
    logger_1.logger.info(`Documented           : ${result.stats.documented}`);
    logger_1.logger.info(`Undocumented         : ${result.stats.undocumented}`);
    logger_1.logger.info(`Critical             : ${result.stats.critical}`);
    logger_1.logger.info(`High                 : ${result.stats.high}`);
    logger_1.logger.info('─'.repeat(50));
    // STEP 3 — Render the report (table/json/sarif) to stdout
    (0, index_1.runFormatter)(result, config);
    // STEP 4 — Write action outputs to $GITHUB_OUTPUT
    setActionOutput('findings-count', result.findings.length);
    setActionOutput('critical-count', result.stats.critical);
    setActionOutput('high-count', result.stats.high);
    // STEP 5 — Post PR comment (if enabled and running on a PR)
    if (postComment && token) {
        const owner = process.env.GITHUB_REPOSITORY_OWNER || '';
        const repoFull = process.env.GITHUB_REPOSITORY || '';
        const repo = repoFull.split('/')[1] || '';
        const prNumber = extractPrNumber();
        if (prNumber > 0 && owner && repo) {
            logger_1.logger.info(`Posting scan results to PR #${prNumber}...`);
            await (0, comment_1.postPRComment)(result, { token, owner, repo, prNumber });
        }
        else if (prNumber === 0) {
            logger_1.logger.info('Not a pull_request event — skipping PR comment.');
        }
        else {
            logger_1.logger.warn('Could not determine owner/repo for PR comment — skipping.');
        }
    }
    else if (postComment && !token) {
        logger_1.logger.warn('PR comment requested but no GitHub token available — skipping.');
    }
    // STEP 6 — Exit code logic (same as CLI)
    let shouldFail = false;
    if (config.failOn === 'critical' && result.stats.critical > 0) {
        shouldFail = true;
    }
    else if (config.failOn === 'high' &&
        (result.stats.critical > 0 || result.stats.high > 0)) {
        shouldFail = true;
    }
    else if (config.failOn === 'info' && result.findings.length > 0) {
        shouldFail = true;
    }
    if (shouldFail) {
        logger_1.logger.error(`Pipeline FAILED — ${result.stats.critical} critical, ${result.stats.high} high findings (fail-on: ${config.failOn})`);
        process.exit(1);
    }
    logger_1.logger.success('Pipeline PASSED — no findings at or above fail-on threshold.');
    process.exit(0);
}
runAction().catch((err) => {
    const msg = err instanceof Error ? err.message : String(err);
    logger_1.logger.error(`Action failed: ${msg}`);
    process.exit(1);
});
//# sourceMappingURL=action.js.map