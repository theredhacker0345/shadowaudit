const fs = require('fs');
let s = fs.readFileSync('src/index.ts', 'utf8');

// Find detectFramework function
const detectStart = s.indexOf('async function detectFramework(');
if (detectStart === -1) { console.error('detectFramework not found'); process.exit(1); }

let braceCount = 0;
let pos = detectStart;
let inBlock = false;
while (pos < s.length) {
  if (s[pos] === '{') { braceCount++; inBlock = true; }
  else if (s[pos] === '}') { braceCount--; if (inBlock && braceCount === 0) break; }
  pos++;
}
const detectEnd = pos + 1;

console.log('detectFramework:', detectStart, detectEnd);

// Find detectFrameworkSmart
const smartStart = s.indexOf('async function detectFrameworkSmart(');
if (smartStart === -1) { console.error('detectFrameworkSmart not found'); process.exit(1); }

braceCount = 0; pos = smartStart; let inBlock2 = false;
while (pos < s.length) {
  if (s[pos] === '{') { braceCount++; inBlock2 = true; }
  else if (s[pos] === '}') { braceCount--; if (inBlock2 && braceCount === 0) break; }
  pos++;
}
const smartEnd = pos + 1;

console.log('detectFrameworkSmart:', smartStart, smartEnd);

// New detectFramework
const newDetect = `async function detectFramework(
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

// New detectFrameworkSmart
const newSmart = `async function detectFrameworkSmart(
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

// Build new string
let result = s.slice(0, detectStart);
result += newDetect;
result += s.slice(detectEnd, smartStart);
result += newSmart;
result += s.slice(smartEnd);

// Update call sites in main flow
result = result.replace(
  /const detected = await detectFramework\(detectDir\);/,
  'const detectedResult = await detectFramework(detectDir);\n    const detected = detectedResult ? detectedResult.framework : null;'
);

result = result.replace(
  /const detected = await detectFramework\(current\);/g,
  'const detectedResult = await detectFramework(current);\n    const detected = detectedResult ? detectedResult.framework : null;'
);

result = result.replace(
  /return detectFramework\(process\.cwd\(\)\);/,
  'const cwdResult = await detectFramework(process.cwd());\n    return cwdResult ? cwdResult.framework : null;'
);

fs.writeFileSync('src/index.ts', result);
console.log('Fix #1 applied');
