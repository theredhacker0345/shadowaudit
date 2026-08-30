const fs = require('fs');
let s = fs.readFileSync('src/index.ts', 'utf8');

// ========== FIX #2: routeMatchesPattern helper + shouldIgnoreRoute + matchesAllowlist ==========
// Build helper programmatically to avoid template literal issues
const helperLines = [
  'const escapeRegex = (s: string): string => s.replace(/[.+?^${}()|[\\\\\\]\\\\]/g, \'\\\\$&\');',
  '',
  '/**',
  ' * Safely matches a route path against an allowlist / ignore pattern.',
  ' *',
  ' * Fixes: previously called `pattern.endsWith(\'/*\')` directly, which',
  ' * throws `TypeError: pattern.endsWith is not a function` when the pattern',
  ' * is anything other than a string (e.g. an object like',
  ' * `{ "path": "/api/debug/*" }`, a RegExp, or a number). Now we guard the',
  ' * type and also support mid-string wildcards (`/api/*/debug`).',
  ' */',
  'function routeMatchesPattern(pattern: unknown, routePath: string): boolean {',
  '  if (typeof pattern !== \'string\') {',
  '    if (pattern && typeof pattern === \'object\') {',
  '      const obj = pattern as Record<string, unknown>;',
  '      const candidate = typeof obj.path === \'string\' ? obj.path : typeof obj.pattern === \'string\' ? obj.pattern : null;',
  '      if (candidate) return routeMatchesPattern(candidate, routePath);',
  '    }',
  '    return false;',
  '  }',
  '  if (pattern === \'*\') return true;',
  '  if (pattern.endsWith(\'/*\')) {',
  '    const prefix = pattern.slice(0, -2);',
  '    if (prefix === \'\') return true;',
  '    if (routePath === prefix || routePath.startsWith(prefix + \'/\')) return true;',
  '    return false;',
  '  }',
  '  if (pattern.includes(\'*\')) {',
  '    const re = new RegExp(\'^\' + pattern.split(\'*\').map(escapeRegex).join(\'.*\') + \'$\');',
  '    return re.test(routePath);',
  '  }',
  '  return routePath === pattern;',
  '}',
  ''
];
const helper = helperLines.join('\n');

// Insert before "function shouldIgnoreRoute" or "// Apply filter to scanned routes"
s = s.replace(
  /(\n\s*\/\/ Apply filter to scanned routes)/,
  helper + '$1'
);

// Update shouldIgnoreRoute
s = s.replace(
  /function shouldIgnoreRoute\(routePath: string\): boolean \{[\s\S]*?return false;\n  \}/,
`function shouldIgnoreRoute(routePath: string): boolean {
  if (ignorePaths.length === 0) return false;
  for (const pattern of ignorePaths) {
    if (routeMatchesPattern(pattern, routePath)) return true;
  }
  return false;
}`
);

// Update matchesAllowlist
s = s.replace(
  /function matchesAllowlist\(routePath: string\): boolean \{[\s\S]*?return false;\n  \}/,
`function matchesAllowlist(routePath: string): boolean {
  if (allowlistPatterns.length === 0) return false;
  for (const pattern of allowlistPatterns) {
    if (routeMatchesPattern(pattern, routePath)) return true;
  }
  return false;
}`
);

// ========== FIX #3: Add --output option and use in generate-spec ==========
// Add --output option after --abom-output
s = s.replace(
  /\.option\('--abom-output <path>', 'v1\.2\.0\+ — Output path for ABOM manifest \(default: \.\/abom\.json'\);/,
  ".option('--abom-output <path>', 'v1.2.0+ — Output path for ABOM manifest (default: ./abom.json)');\n  program.option('--output <file>', 'Write generated OpenAPI spec to a file (used with --generate-spec)');"
);

// Update generate-spec block
s = s.replace(
  /if \(options\.generateSpec\) \{[\s\S]*?await earlyExit\(0\);\n  \}/,
`if (options.generateSpec) {
    logger.info('Generating OpenAPI spec from scanned routes...');
    const spec = generateSpec(scannedRoutes, 'shadowaudit Generated API', PKG_VERSION);
    writeAbomIfRequested([]);
    console.log = origConsoleLog;
    if (options.output) {
      fs.writeFileSync(options.output, spec);
      logger.info(\`OpenAPI spec written to \${options.output}\`);
    } else {
      console.log(spec);
    }
    await earlyExit(0);
  }`
);

// ========== FIX #1: Improve framework detection ==========
// New detectFramework returning {framework, strength}
const newDetectFramework = `async function detectFramework(
  dir: string,
): Promise<{ framework: 'express' | 'fastapi' | 'django' | 'flask' | 'nestjs' | 'rails' | 'grape' | 'springboot'; strength: number } | null> {
  function hasPythonDep(content: string, dep: string): boolean {
    const lines = content.split(/\\r?\\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const parts = trimmed.split(/[=\\s,;]+/);
      if (parts.some(p => p.toLowerCase() === dep || p.toLowerCase().startsWith(dep + '=') || p.toLowerCase().startsWith(dep + '>') || p.toLowerCase().startsWith(dep + '<') || p.toLowerCase().startsWith(dep + '~'))) {
        return true;
      }
    }
    return false;
  }

  const pomXmlPath = path.join(dir, 'pom.xml');
  if (fs.existsSync(pomXmlPath)) {
    try {
      const pom = fs.readFileSync(pomXmlPath, 'utf-8');
      if (pom.includes('spring-boot-starter-web') || pom.includes('spring-boot-starter-webflux') || pom.includes('<artifactId>spring-boot</')) {
        return { framework: 'springboot', strength: 5 };
      }
    } catch {}
  }
  const buildGradlePath = path.join(dir, 'build.gradle');
  const buildGradleKtsPath = path.join(dir, 'build.gradle.kts');
  for (const gradlePath of [buildGradlePath, buildGradleKtsPath]) {
    if (fs.existsSync(gradlePath)) {
      try {
        const gradle = fs.readFileSync(gradlePath, 'utf-8');
        if (gradle.includes('spring-boot-starter-web') || gradle.includes('org.springframework.boot') || gradle.includes('spring-boot-gradle-plugin')) {
          return { framework: 'springboot', strength: 5 };
        }
      } catch {}
    }
  }

  const gemfilePath = path.join(dir, 'Gemfile');
  if (fs.existsSync(gemfilePath)) {
    try {
      const gemfile = fs.readFileSync(gemfilePath, 'utf-8').toLowerCase();
      if (gemfile.includes("'rails'") || gemfile.includes('"rails"') || gemfile.includes('gem "rails') || gemfile.includes("gem 'rails")) {
        return { framework: 'rails', strength: 4 };
      }
    } catch {}
  }
  const gemfileLockPath = path.join(dir, 'Gemfile.lock');
  if (fs.existsSync(gemfileLockPath)) {
    try {
      const lock = fs.readFileSync(gemfileLockPath, 'utf-8');
      if (/^rails\\s+\\(/m.test(lock) || /\\brails\\s+\\(/.test(lock)) {
        return { framework: 'rails', strength: 4 };
      }
    } catch {}
  }

  if (fs.existsSync(gemfilePath)) {
    try {
      const gemfile = fs.readFileSync(gemfilePath, 'utf-8').toLowerCase();
      if (gemfile.includes("'grape'") || gemfile.includes('"grape"')) {
        return { framework: 'grape', strength: 4 };
      }
    } catch {}
  }
  if (hasGrapeApi(dir)) {
    return { framework: 'grape', strength: 4 };
  }

  const pkgJsonPath = path.join(dir, 'package.json');
  if (fs.existsSync(pkgJsonPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf-8'));
      const deps = { ...pkg.dependencies, ...pkg.devDependencies };
      if (deps['@nestjs/core']) return { framework: 'nestjs', strength: 4 };
      if (deps['express']) return { framework: 'express', strength: 3 };
      return { framework: 'express', strength: 2 };
    } catch {
      return { framework: 'express', strength: 2 };
    }
  }

  function hasPythonDep(content: string, dep: string): boolean {
    const lines = content.split(/\\r?\\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const parts = trimmed.split(/[=\\s,;]+/);
      if (parts.some(p => p.toLowerCase() === dep || p.toLowerCase().startsWith(dep + '=') || p.toLowerCase().startsWith(dep + '>') || p.toLowerCase().startsWith(dep + '<') || p.toLowerCase().startsWith(dep + '~'))) {
        return true;
      }
    }
    return false;
  }

  const reqPath = path.join(dir, 'requirements.txt');
  if (fs.existsSync(reqPath)) {
    try {
      const req = fs.readFileSync(reqPath, 'utf-8');
      if (hasPythonDep(req, 'fastapi')) return { framework: 'fastapi', strength: 3 };
      if (hasPythonDep(req, 'django')) return { framework: 'django', strength: 3 };
      if (hasPythonDep(req, 'flask')) return { framework: 'flask', strength: 3 };
    } catch {}
  }

  const pyprojectPath = path.join(dir, 'pyproject.toml');
  if (fs.existsSync(pyprojectPath)) {
    try {
      const toml = fs.readFileSync(pyprojectPath, 'utf-8');
      const inProject = toml.includes('[project]') || toml.includes('[tool.poetry.dependencies]');
      if (inProject && hasPythonDep(toml, 'fastapi')) return { framework: 'fastapi', strength: 3 };
      if (inProject && hasPythonDep(toml, 'django')) return { framework: 'django', strength: 3 };
      if (inProject && hasPythonDep(toml, 'flask')) return { framework: 'flask', strength: 3 };
    } catch {}
  }

  return null;
}`;

s = s.replace(
  /async function detectFramework\([\s\S]*?return null;\n\}/,
  newDetectFramework
);

// Update detectFrameworkSmart for strength-based selection
const newDetectFrameworkSmart = `async function detectFrameworkSmart(
  scanDir: string,
): Promise<'express' | 'fastapi' | 'django' | 'flask' | 'nestjs' | 'rails' | 'grape' | 'springboot' | null> {
  const candidates = [];
  let current = path.resolve(scanDir);
  for (let depth = 0; depth <= 5; depth++) {
    const result = await detectFramework(current);
    if (result) candidates.push({ framework: result.framework, strength: result.strength, depth });
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  if (path.resolve(process.cwd()) !== path.resolve(scanDir)) {
    const result = await detectFramework(process.cwd());
    if (result) candidates.push({ framework: result.framework, strength: result.strength, depth: 99 });
  }
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.strength - a.strength || a.depth - b.depth);
  return candidates[0].framework as any;
}`;

s = s.replace(
  /async function detectFrameworkSmart\([\s\S]*?return null;\n\}/,
  newDetectFrameworkSmart
);

// Update call sites for detectFramework (now returns object)
s = s.replace(
  /const detected = await detectFramework\(detectDir\);/,
  'const detectedResult = await detectFramework(detectDir);\n    const detected = detectedResult ? detectedResult.framework : null;'
);
s = s.replace(
  /const detected = await detectFramework\(current\);/g,
  'const detectedResult = await detectFramework(current);\n    const detected = detectedResult ? detectedResult.framework : null;'
);
s = s.replace(
  /return detectFramework\(process\.cwd\(\)\);/,
  'const cwdResult = await detectFramework(process.cwd());\n    return cwdResult ? cwdResult.framework : null;'
);

// ========== FIX #6: Improve no-spec guidance ==========
s = s.replace(
  /console\.log\\('\\\\n💬 Found a bug or want a feature\? → https:\\/\\/gitlab\\.com\\/theredhacker0345\\/shadowaudit\\/discussions'\\);/,
  "console.log('\\n💬 Found a bug or want a feature? → https://gitlab.com/theredhacker0345/shadowaudit/discussions');\n      console.log('💡 Tip: Generate a baseline spec with `shadowaudit --generate-spec --output baseline.json`, then re-run with `--spec baseline.json` to detect shadow routes.');"
);

fs.writeFileSync('src/index.ts', s);
console.log('All index.ts fixes applied');
