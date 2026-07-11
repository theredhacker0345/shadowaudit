#!/usr/bin/env node

/**
 * Pre-publish safety check for shadowaudit.
 *
 * Run via `npm run precheck` (which invokes `ts-node scripts/prepublish-check.ts`).
 *
 * Catches common npm-publish mistakes BEFORE they hit the registry:
 *   1. dist/ missing or empty (forgot to build)
 *   2. dist/index.js missing the `#!/usr/bin/env node` shebang
 *      (global install would create a broken `shadowaudit` binary)
 *   3. package.json version out of sync with the latest git tag
 *      (warning only — versions legitimately differ during dev)
 *   4. Required package.json fields missing
 *   5. `src/` would be published (would bloat the package and leak source)
 *
 * Exits 0 on success, 1 on any hard failure.
 */

import * as fs from 'fs';
import * as path from 'path';
import { execSync } from 'child_process';

interface PkgJson {
  name?: string;
  version?: string;
  description?: string;
  main?: string;
  bin?: unknown;
  license?: string;
  repository?: unknown;
  author?: unknown;
}

function fail(msg: string): never {
  console.error(`✗ ${msg}`);
  process.exit(1);
}

function ok(msg: string): void {
  console.log(`✓ ${msg}`);
}

function info(msg: string): void {
  console.log(`  ${msg}`);
}

async function main(): Promise<void> {
  const root = path.resolve(__dirname, '..');

  console.log('');
  console.log('shadowaudit pre-publish checks');
  console.log('='.repeat(50));
  console.log('');

  // ─────────────────────────────────────────────────────────────────────
  // CHECK 1 — dist/ exists and is not empty
  // ─────────────────────────────────────────────────────────────────────
  console.log('[1/5] Checking dist/ directory...');
  const distDir = path.join(root, 'dist');
  if (!fs.existsSync(distDir)) {
    fail('dist/ directory does not exist — run `npm run build` first');
  }
  const distEntries = fs.readdirSync(distDir);
  if (distEntries.length === 0) {
    fail('dist/ directory is empty — run `npm run build` first');
  }
  ok(`dist/ exists with ${distEntries.length} entries`);

  // ─────────────────────────────────────────────────────────────────────
  // CHECK 2 — dist/index.js starts with the node shebang
  // ─────────────────────────────────────────────────────────────────────
  console.log('');
  console.log('[2/5] Checking shebang in dist/index.js...');
  const indexPath = path.join(distDir, 'index.js');
  if (!fs.existsSync(indexPath)) {
    fail('dist/index.js does not exist');
  }
  const indexContent = fs.readFileSync(indexPath, 'utf-8');
  const firstLine = indexContent.split('\n')[0];
  if (firstLine !== '#!/usr/bin/env node') {
    fail(
      `dist/index.js must start with '#!/usr/bin/env node' — found: '${firstLine}'`,
    );
  }
  ok('dist/index.js has correct shebang');

  // ─────────────────────────────────────────────────────────────────────
  // CHECK 3 — package.json version vs latest git tag (warning only)
  // ─────────────────────────────────────────────────────────────────────
  console.log('');
  console.log('[3/5] Checking version sync with git tags...');
  const pkgPath = path.join(root, 'package.json');
  const pkg: PkgJson = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));
  const pkgVersion = pkg.version || '';

  let tagVersion = '';
  try {
    const tagOutput = execSync('git describe --tags --abbrev=0', {
      cwd: root,
      stdio: ['pipe', 'pipe', 'pipe'],
    })
      .toString()
      .trim();
    // Strip leading 'v' or 'v0.1.0-beta-2' style → '0.1.0-beta-2'
    tagVersion = tagOutput.replace(/^v/, '');
  } catch {
    // No tags exist yet — that's fine for a first publish.
  }

  if (tagVersion && tagVersion !== pkgVersion) {
    console.log(
      `  ⚠ Warning: package.json version (${pkgVersion}) != latest tag (${tagVersion})`,
    );
    console.log('    This is OK during development — just a heads-up.');
  } else if (tagVersion) {
    ok(`Version matches latest tag (${pkgVersion})`);
  } else {
    info('No git tags found yet — skipping version sync check');
  }

  // ─────────────────────────────────────────────────────────────────────
  // CHECK 4 — Required package.json fields
  // ─────────────────────────────────────────────────────────────────────
  console.log('');
  console.log('[4/5] Checking required package.json fields...');
  const required: Array<keyof PkgJson> = [
    'name',
    'version',
    'description',
    'main',
    'bin',
    'license',
    'repository',
    'author',
  ];
  const missing = required.filter((field) => {
    const val = pkg[field];
    return val === undefined || val === null || val === '';
  });
  if (missing.length > 0) {
    fail(`Missing required package.json fields: ${missing.join(', ')}`);
  }
  ok('All required package.json fields present');
  info(`name:        ${pkg.name}`);
  info(`version:     ${pkg.version}`);
  info(`license:     ${pkg.license}`);

  // ─────────────────────────────────────────────────────────────────────
  // CHECK 5 — npm pack --dry-run (what would actually be published)
  // ─────────────────────────────────────────────────────────────────────
  console.log('');
  console.log('[5/5] Running npm pack --dry-run...');
  console.log('');
  let packOutput = '';
  try {
    packOutput = execSync('npm pack --dry-run 2>&1', {
      cwd: root,
      encoding: 'utf-8',
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  } catch (err) {
    fail(
      `npm pack --dry-run failed: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  // Parse the pack output to extract the file list.
  // npm pack prints lines like:
  //   npm notice 1.4kB  dist/index.js
  //   npm notice 0.5kB  action.yml
  // We extract the filename from each "npm notice" line.
  const fileList: string[] = [];
  for (const line of packOutput.split('\n')) {
    const match = line.match(/npm notice\s+\S+\s+(.+)$/);
    if (match && match[1]) {
      fileList.push(match[1].trim());
    }
  }

  console.log('Files that would be published:');
  console.log('-'.repeat(50));
  if (fileList.length === 0) {
    // Fallback: print raw output if parsing didn't find lines
    console.log(packOutput);
  } else {
    fileList.forEach((f) => console.log(`  ${f}`));
  }
  console.log('-'.repeat(50));
  console.log(`Total: ${fileList.length} files`);
  console.log('');

  // Verify dist/index.js IS in the list
  const hasIndex = fileList.some(
    (f) => f === 'dist/index.js' || f.endsWith('/dist/index.js'),
  );
  if (!hasIndex) {
    fail('dist/index.js is NOT in the publish list — this will break the CLI');
  }
  ok('dist/index.js is included');

  // Verify src/ is NOT in the list
  const hasSrc = fileList.some(
    (f) => f.startsWith('src/') || f.startsWith('./src/'),
  );
  if (hasSrc) {
    fail('Source files would be published — check .npmignore');
  }
  ok('src/ is excluded');

  // ─────────────────────────────────────────────────────────────────────
  // ALL CHECKS PASSED
  // ─────────────────────────────────────────────────────────────────────
  console.log('');
  console.log('='.repeat(50));
  console.log('✓ Pre-publish checks passed — safe to publish');
  console.log('='.repeat(50));
  console.log('');
}

main().catch((err: unknown) => {
  const msg = err instanceof Error ? err.message : String(err);
  fail(`Pre-publish check crashed: ${msg}`);
});
