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
// eslint-disable-next-line @typescript-eslint/no-var-requires
const package_json_1 = require("../package.json");
const logger_1 = require("./utils/logger");
const config_1 = require("./config");
const express_1 = require("./scanners/express");
const fastapi_1 = require("./scanners/fastapi");
const django_1 = require("./scanners/django");
const flask_1 = require("./scanners/flask");
const nestjs_1 = require("./scanners/nestjs");
const spec_1 = require("./parsers/spec");
const comparator_1 = require("./comparator");
const index_1 = require("./formatters/index");
const spec_2 = require("./generators/spec");
const diff_1 = require("./diff");
const program = new commander_1.Command();
program
    .name('shadowaudit')
    .version(package_json_1.version)
    .description('Static API security scanner for undocumented routes')
    .option('--dir <path>', 'Directory to scan')
    .option('--spec <path>', 'Path to OpenAPI/Swagger spec file')
    .option('--format <type>', 'Output format: table, json, sarif')
    .option('--fail-on <level>', 'Fail CI pipeline on: critical, high, info')
    .option('--framework <name>', 'Force framework: express, fastapi, django, flask, nestjs')
    .option('--generate-spec', 'Generate OpenAPI spec from scanned routes (no comparison)')
    .option('--diff', 'Show only new findings since last scan (requires persistent cache)');
/**
 * Auto-detects the web framework of a project by inspecting dependency
 * manifest files. Returns null if no framework can be confidently detected.
 *
 * Detection order (first match wins):
 *   1. package.json exists              → 'express'
 *   2. requirements.txt contains fastapi → 'fastapi'
 *   3. requirements.txt contains django  → 'django'
 *   4. pyproject.toml contains fastapi    → 'fastapi'
 *   5. pyproject.toml contains django     → 'django'
 *   6. none of the above                  → null
 *
 * The Express check is intentionally broad — if a package.json exists, we
 * assume Express because shadowaudit doesn't yet support Koa/Nest/etc.
 * Users with other Node frameworks can override with --framework.
 */
async function detectFramework(dir) {
    const pkgJsonPath = path.join(dir, 'package.json');
    if (fs.existsSync(pkgJsonPath)) {
        try {
            const pkg = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf-8'));
            const deps = { ...pkg.dependencies, ...pkg.devDependencies };
            if (deps['@nestjs/core'])
                return 'nestjs';
            if (deps['express'])
                return 'express';
            return 'express'; // Default for Node.js projects
        }
        catch {
            return 'express';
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
async function main() {
    program.parse(process.argv);
    const options = program.opts();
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
    // framework is not part of Config — kept separately for the banner.
    // Resolve the actual framework: explicit flag > auto-detection.
    // Auto-detection runs against the --dir flag (or cwd) BEFORE loadConfig
    // so we can decide which scanner to run before config-dependent logging.
    let framework;
    if (options.framework !== undefined) {
        framework = options.framework;
    }
    else {
        const detectDir = options.dir || process.cwd();
        const detected = await detectFramework(detectDir);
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
    // Handle unknown framework (auto-detection failed) now that config is loaded.
    if (framework === 'unknown') {
        console.log('╔════════════════════════════════╗');
        console.log(`║     shadowaudit v${package_json_1.version.padEnd(13)}║`);
        console.log('║     API Shadow Route Scanner   ║');
        console.log('╚════════════════════════════════╝');
        logger_1.logger.warn('Could not auto-detect framework. Use --framework express|fastapi|django');
        process.exit(0);
    }
    // Display the framework name nicely: if auto-detected, show the detected
    // name; if user-specified, show what they passed.
    const frameworkDisplay = options.framework === undefined
        ? `${framework} (auto-detected)`
        : framework;
    console.log('╔════════════════════════════════╗');
    console.log(`║     shadowaudit v${package_json_1.version.padEnd(13)}║`);
    console.log('║     API Shadow Route Scanner   ║');
    console.log('╚════════════════════════════════╝');
    logger_1.logger.info(`Directory : ${config.dir}`);
    logger_1.logger.info(`Spec file : ${config.spec ?? 'not provided'}`);
    logger_1.logger.info(`Format    : ${config.format}`);
    logger_1.logger.info(`Fail on   : ${config.failOn}`);
    logger_1.logger.info(`Framework : ${frameworkDisplay}`);
    let scannedRoutes = [];
    if (framework === 'express') {
        logger_1.logger.info('Running Express.js route scanner...');
        scannedRoutes = await (0, express_1.scanExpress)(config.dir, config.ignore, config.authPatterns);
        logger_1.logger.success(`Found ${scannedRoutes.length} routes in ${config.dir}`);
        scannedRoutes.forEach((r) => {
            const authTag = r.hasAuth ? ' [auth]' : ' [no auth]';
            logger_1.logger.info(`  ${r.method} ${r.path} → ${r.file}:${r.line}${authTag}`);
        });
    }
    else if (framework === 'fastapi') {
        logger_1.logger.info('Running FastAPI route scanner...');
        scannedRoutes = await (0, fastapi_1.scanFastAPI)(config.dir, config.ignore, config.authPatterns);
        logger_1.logger.success(`Found ${scannedRoutes.length} FastAPI routes in ${config.dir}`);
        scannedRoutes.forEach((r) => {
            const authTag = r.hasAuth ? ' [auth]' : ' [no auth]';
            logger_1.logger.info(`  ${r.method} ${r.path} → ${r.file}:${r.line}${authTag}`);
        });
    }
    else if (framework === 'django') {
        logger_1.logger.info('Running Django route scanner...');
        scannedRoutes = await (0, django_1.scanDjango)(config.dir, config.ignore, config.authPatterns);
        logger_1.logger.success(`Found ${scannedRoutes.length} Django routes in ${config.dir}`);
        scannedRoutes.forEach((r) => {
            const authTag = r.hasAuth ? ' [auth]' : ' [no auth]';
            logger_1.logger.info(`  ${r.method} ${r.path} → ${r.file}:${r.line}${authTag}`);
        });
    }
    else if (framework === 'flask') {
        logger_1.logger.info('Running Flask route scanner...');
        scannedRoutes = await (0, flask_1.scanFlask)(config.dir, config.ignore, config.authPatterns);
        logger_1.logger.success(`Found ${scannedRoutes.length} Flask routes in ${config.dir}`);
        scannedRoutes.forEach((r) => {
            const authTag = r.hasAuth ? ' [auth]' : ' [no auth]';
            logger_1.logger.info(`  ${r.method} ${r.path} → ${r.file}:${r.line}${authTag}`);
        });
    }
    else if (framework === 'nestjs') {
        logger_1.logger.info('Running NestJS route scanner...');
        scannedRoutes = await (0, nestjs_1.scanNestJS)(config.dir, config.ignore, config.authPatterns);
        logger_1.logger.success(`Found ${scannedRoutes.length} NestJS routes in ${config.dir}`);
        scannedRoutes.forEach((r) => {
            const authTag = r.hasAuth ? ' [auth]' : ' [no auth]';
            logger_1.logger.info(`  ${r.method} ${r.path} → ${r.file}:${r.line}${authTag}`);
        });
    }
    // v0.4.0: Auto-spec generation — generate OpenAPI spec from scanned routes
    // v0.5.1: Fix BUG 1 — restore console.log before outputting spec JSON
    // so log lines go to stderr and only the spec goes to stdout.
    if (options.generateSpec) {
        logger_1.logger.info('Generating OpenAPI spec from scanned routes...');
        const spec = (0, spec_2.generateSpec)(scannedRoutes, 'shadowaudit Generated API', package_json_1.version);
        // Restore console.log so spec JSON goes to real stdout
        console.log = origConsoleLog;
        console.log(spec);
        process.exit(0);
    }
    // v0.6.1: Fix BUG 1 — check --diff requires --spec BEFORE the !config.spec
    // check, so the user gets the correct error message and exit code.
    if (options.diff && !config.spec) {
        logger_1.logger.error('--diff mode requires --spec to compare against');
        process.exit(1);
    }
    if (!config.spec) {
        logger_1.logger.warn('No spec file provided — skipping delta comparison. Use --spec to enable.');
        process.exit(0);
    }
    // Load raw spec for prefix extraction, then the route list, then compare.
    const rawSpec = await (0, spec_1.parseSpecRaw)(config.spec);
    const documentedRoutes = await (0, spec_1.parseSpec)(config.spec);
    const prefixes = rawSpec ? (0, comparator_1.extractSpecPrefixes)(rawSpec) : {};
    const result = (0, comparator_1.compareRoutes)(scannedRoutes, documentedRoutes, {
        specBasePath: prefixes.basePath,
        specServerPrefix: prefixes.serverPrefix,
    });
    // v0.6.0: --diff mode
    let diffResult = null;
    let effectiveFindings = result.findings;
    let isDiffFirstRun = false;
    if (options.diff) {
        // v0.6.1: --diff requires --spec check moved above (before !config.spec)
        const cacheFile = path.join(process.cwd(), diff_1.CACHE_FILENAME);
        (0, diff_1.ensureGitignore)(process.cwd());
        const cache = (0, diff_1.loadCache)(cacheFile);
        const currentMeta = {
            dir: config.dir || '.',
            spec: config.spec,
            framework,
        };
        if (!cache) {
            // EDGE 1: First run
            isDiffFirstRun = true;
            logger_1.logger.info('First run — no previous scan to compare. Showing all findings. Cache saved.');
        }
        else if (cache.version !== diff_1.CACHE_VERSION) {
            // EDGE 3: Version mismatch
            logger_1.logger.warn(`Cache from older version (${cache.version}), running full scan`);
        }
        else if (cache.scanMeta.dir !== currentMeta.dir ||
            cache.scanMeta.spec !== currentMeta.spec) {
            // EDGE 4: Different scan target
            logger_1.logger.warn('Cache is from different scan target, running full scan');
        }
        else {
            // Normal diff — compute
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
        // Always save cache after scan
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
    const exitCode = shouldFail ? 1 : 0;
    // Render the full findings report via the configured formatter
    // Restore console.log first so JSON/SARIF output goes to real stdout.
    if (isMachineReadable) {
        console.log = origConsoleLog;
    }
    // v0.6.0: If diff mode, replace findings with diff findings for display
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
        (0, index_1.runFormatter)(diffResultAdjusted, config, exitCode);
        // Show resolved findings in table mode
        if (config.format === 'table' && diffResult.resolvedFindings.length > 0) {
            console.log('');
            console.log('✓ Resolved since last scan:');
            diffResult.resolvedFindings.forEach(f => {
                console.log(`  ✓ ${f.route.method} ${f.route.path} (${f.route.file}:${f.route.line})`);
            });
        }
    }
    else if (options.diff && isDiffFirstRun) {
        (0, index_1.runFormatter)(result, config, exitCode);
    }
    else {
        (0, index_1.runFormatter)(result, config, exitCode);
    }
    process.exit(exitCode);
}
main();
//# sourceMappingURL=index.js.map