# Contributing to shadowaudit

Thanks for your interest in contributing! shadowaudit is a static API security scanner that detects undocumented and unauthenticated routes in Express.js, FastAPI, and Django codebases.

This guide covers:
- [Development setup](#development-setup)
- [Running tests](#running-tests)
- [How to add a new framework scanner](#how-to-add-a-new-framework-scanner)
- [How to submit a PR](#how-to-submit-a-pr)
- [Code style](#code-style)

---

## Development setup

```bash
# Clone the repo
git clone https://gitlab.com/theredhacker0345/shadowaudit.git
cd shadow-Audit

# Install dependencies
npm install

# Build
npm run build

# Verify everything works
npm test
```

**Requirements:**
- Node.js 18+ (we use ES2020 features)
- npm 8+

---

## Running tests

```bash
# Run the full test suite
npm test

# Run a specific test file
npx vitest run tests/scanners/express.test.ts

# Run tests in watch mode (during development)
npx vitest

# Run tests with coverage
npx vitest run --coverage
```

The test suite uses [Vitest](https://vitest.dev/). Tests live in `tests/` and mirror the `src/` structure:

```
tests/
├── scanners/
│   ├── express.test.ts
│   ├── fastapi.test.ts
│   ├── django.test.ts
│   └── auth.test.ts
├── parsers/
│   └── spec.test.ts
├── formatters/
│   ├── table.test.ts
│   └── sarif.test.ts
├── github/
│   └── comment.test.ts
├── config.test.ts
└── comparator.test.ts
```

**Before submitting a PR, ensure:**
- `npm run build` passes with zero TypeScript errors
- `npm test` passes with all tests green
- You've added tests for any new functionality

---

## How to add a new framework scanner

shadowaudit supports Express.js, FastAPI, and Django. To add a new framework (e.g. Koa, NestJS, Flask, Rails), follow this pattern:

### 1. Create the scanner file

Create `src/scanners/<framework>.ts` (e.g. `src/scanners/koa.ts`).

Implement and export two functions:

```typescript
import { readFile } from 'fs/promises';
import globCb, { GlobOptions } from 'glob';
import * as path from 'path';
import { Route } from '../types';
import { logger } from '../utils/logger';

// Promisify glob (copy this helper from express.ts or fastapi.ts)
function glob(pattern: string, options: GlobOptions): Promise<string[]> {
  return new Promise((resolve, reject) => {
    globCb(pattern, options, (err, matches) => {
      if (err) reject(err);
      else resolve(matches ?? []);
    });
  });
}

/**
 * Parse source code and extract routes. Exported for unit testing.
 */
export async function parseRoutesFromCode(
  code: string,
  filename: string,
  authPatterns: string[],
): Promise<Route[]> {
  // Framework-specific route detection logic here.
  // Use regex (like fastapi.ts/django.ts) or AST parsing (like express.ts).
  // Return an array of Route objects:
  //   { method: 'GET', path: '/users/:id', file: 'routes.ts', line: 12, hasAuth: false }
}

/**
 * Scan a directory for routes. This is the main entry point.
 */
export async function scanKoa(
  dir: string,
  ignore: string[],
  authPatterns: string[],
): Promise<Route[]> {
  // 1. Find all source files (e.g. **/*.js for Koa, **/*.py for Flask)
  // 2. Filter out test files and ignored paths
  // 3. Parse each file and collect routes
  // 4. Deduplicate by (method, path, file)
  // 5. Sort by file then line
}

export default scanKoa;
```

### 2. Add auth patterns

If the framework has framework-specific auth patterns, add them as a hardcoded list in the scanner file (see `HARDCODED_PATTERNS` in `fastapi.ts` and `django.ts` for examples).

### 3. Wire it into the framework selection

Update `src/index.ts` and `src/action.ts`:

```typescript
// Add the import
import { scanKoa } from './scanners/koa';

// Add a new branch in the framework selection:
} else if (framework === 'koa') {
  logger.info('Running Koa route scanner...');
  scannedRoutes = await scanKoa(config.dir!, config.ignore!, config.authPatterns!);
  logger.success(`Found ${scannedRoutes.length} Koa routes in ${config.dir}`);
}
```

### 4. Add framework auto-detection

Update the `detectFramework()` function in `src/index.ts` and `src/action.ts`:

```typescript
// e.g. if package.json contains 'koa', return 'koa'
if (pkgContent.includes('"koa"')) return 'koa';
```

### 5. Write tests

Create `tests/scanners/<framework>.test.ts` with at least these tests:
- Detects basic route patterns
- Detects path parameters
- Detects auth middleware
- Deduplicates identical routes
- Excludes test files
- Handles edge cases without crashing

Aim for 8-10 tests minimum. See `tests/scanners/fastapi.test.ts` for a good template.

### 6. Update the CLI help

Update `src/index.ts`:

```typescript
.option('--framework <name>', 'Force framework: express, fastapi, django, koa');
```

### 7. Update the README

Add the new framework to the "Supported Frameworks" section with a ✅.

### 8. Test against a real project

Clone a real open-source project that uses the framework and run shadowaudit against it:

```bash
git clone https://github.com/some/koa-project.git /tmp/koa-test --depth=1
node dist/index.js --dir /tmp/koa-test/src --framework koa
```

Verify the scan doesn't crash and produces reasonable output.

---

## How to submit a PR

1. **Fork the repo** and create your branch:
   ```bash
   git checkout -b feat/add-koa-scanner
   ```

2. **Make your changes** following the code style below.

3. **Run tests:**
   ```bash
   npm run build && npm test
   ```
   Both must pass with zero errors.

4. **Commit with a clear message:**
   ```bash
   git commit -m "feat: add Koa framework scanner

   - Detects router.get(), router.post() patterns
   - 10 tests covering route detection and auth
   - Auto-detection via package.json 'koa' dependency"
   ```

5. **Push and open a PR:**
   ```bash
   git push origin feat/add-koa-scanner
   ```

6. **PR description should include:**
   - What framework/feature you added
   - How you tested it (including any real-world project you scanned)
   - Any known limitations

### PR review criteria

- ✅ Tests pass (86+ tests, all green)
- ✅ Build passes (zero TypeScript errors)
- ✅ New functionality has tests
- ✅ No new dependencies unless necessary
- ✅ Code follows existing style
- ✅ README updated if needed

---

## Code style

- **TypeScript strict mode** — no `any` unless absolutely necessary
- **Functional style** — prefer pure functions, avoid classes unless there's state
- **Comments** — explain WHY, not WHAT. Use JSDoc for exported functions
- **Error handling** — never throw in scanners; log a warning and continue
- **File organization:**
  - `src/scanners/` — framework-specific route extractors
  - `src/parsers/` — spec file parsers
  - `src/formatters/` — output formatters
  - `src/github/` — GitHub Action integration
  - `src/utils/` — shared utilities
  - `tests/` — mirrors `src/` structure

### Naming conventions

- Files: `kebab-case.ts` (e.g. `fastapi.ts`, `spec.ts`)
- Functions: `camelCase` (e.g. `scanExpress`, `parseRoutesFromCode`)
- Types/interfaces: `PascalCase` (e.g. `Route`, `ComparisonResult`)
- Constants: `UPPER_SNAKE_CASE` (e.g. `HTTP_METHODS`, `HARDCODED_PATTERNS`)

---

## Questions?

- Open an issue for bugs or feature requests
- Check the [ROADMAP.md](ROADMAP.md) for planned improvements
- See [docs/configuration.md](docs/configuration.md) for config reference

Thanks for contributing! 🛡️
