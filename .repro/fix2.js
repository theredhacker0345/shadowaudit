const fs = require('fs');
let s = fs.readFileSync('src/index.ts', 'utf8');

// Find character positions (not line numbers) for precise replacement
function findFunctionRange(str, searchStart, funcName) {
  const start = str.indexOf('function ' + funcName + '(routePath: string): boolean {', searchStart);
  if (start === -1) return null;
  const braceStart = str.indexOf('{', start);
  let braceCount = 0;
  let pos = braceStart;
  while (pos < str.length) {
    if (str[pos] === '{') braceCount++;
    else if (str[pos] === '}') braceCount--;
    if (braceCount === 0) break;
    pos++;
  }
  return { start: start, end: pos + 1 };
}

const helper = "const escapeRegex = (s: string): string => s.replace(/[.+?^${}()|[\\\\\\]\\\\]/g, '\\\\$&');\n/**\n * Safely matches a route path against an allowlist / ignore pattern.\n */\nfunction routeMatchesPattern(pattern: unknown, routePath: string): boolean {\n  if (typeof pattern !== 'string') {\n    if (pattern && typeof pattern === 'object') {\n      const obj = pattern as Record<string, unknown>;\n      const candidate = typeof obj.path === 'string' ? obj.path : typeof obj.pattern === 'string' ? obj.pattern : null;\n      if (candidate) return routeMatchesPattern(candidate, routePath);\n    }\n    return false;\n  }\n  if (pattern === '*') return true;\n  if (pattern.endsWith('/*')) {\n    const prefix = pattern.slice(0, -2);\n    if (prefix === '') return true;\n    if (routePath === prefix || routePath.startsWith(prefix + '/')) return true;\n    return false;\n  }\n  if (pattern.includes('*')) {\n    const re = new RegExp('^' + pattern.split('*').map(escapeRegex).join('.*') + '$');\n    return re.test(routePath);\n  }\n  return routePath === pattern;\n}\n";

const newShouldIgnore = "function shouldIgnoreRoute(routePath: string): boolean {\n  if (ignorePaths.length === 0) return false;\n  for (const pattern of ignorePaths) {\n    if (routeMatchesPattern(pattern, routePath)) return true;\n  }\n  return false;\n}";

const newMatchesAllow = "function matchesAllowlist(routePath: string): boolean {\n  if (allowlistPatterns.length === 0) return false;\n  for (const pattern of allowlistPatterns) {\n    if (routeMatchesPattern(pattern, routePath)) return true;\n  }\n  return false;\n}";

// Find positions
const ignorePathsEnd = s.indexOf('};', s.indexOf('const ignorePaths:')) + 2;
const shouldIgnoreRange = findFunctionRange(s, 0, 'shouldIgnoreRoute');
const matchesAllowRange = findFunctionRange(s, shouldIgnoreRange ? shouldIgnoreRange.end : 0, 'matchesAllowlist');

console.log('ignorePathsEnd:', ignorePathsEnd);
console.log('shouldIgnoreRange:', shouldIgnoreRange);
console.log('matchesAllowRange:', matchesAllowRange);

if (!ignorePathsEnd || !shouldIgnoreRange || !matchesAllowRange) {
  console.error('Failed to find positions');
  process.exit(1);
}

// Build new string by concatenating parts
let result = '';

// Part 1: start to after ignorePaths declaration
result += s.slice(0, ignorePathsEnd);

// Insert helper
result += '\n\n';
result += 'const escapeRegex = (s: string): string => s.replace(/[.+?^${}()|[\\\\\\]\\\\]/g, \'\\\\$&\');\n/**\n * Safely matches a route path against an allowlist / ignore pattern.\n */\nfunction routeMatchesPattern(pattern: unknown, routePath: string): boolean {\n  if (typeof pattern !== \'string\') {\n    if (pattern && typeof pattern === \'object\') {\n      const obj = pattern as Record<string, unknown>;\n      const candidate = typeof obj.path === \'string\' ? obj.path : typeof obj.pattern === \'string\' ? obj.pattern : null;\n      if (candidate) return routeMatchesPattern(candidate, routePath);\n    }\n    return false;\n  }\n  if (pattern === \'*\') return true;\n  if (pattern.endsWith(\'/*\')) {\n    const prefix = pattern.slice(0, -2);\n    if (prefix === \'\') return true;\n    if (routePath === prefix || routePath.startsWith(prefix + \'/\')) return true;\n    return false;\n  }\n  if (pattern.includes(\'*\')) {\n    const re = new RegExp(\'^\' + pattern.split(\'*\').map(escapeRegex).join(\'.*\') + \'$' + '\');\n    return re.test(routePath);\n  }\n  return routePath === pattern;\n}\n';

// Part 2: from after ignorePaths to shouldIgnoreRoute
result += s.slice(ignorePathsEnd, shouldIgnoreRange.start);

// Replace shouldIgnoreRoute
result += 'function shouldIgnoreRoute(routePath: string): boolean {\n  if (ignorePaths.length === 0) return false;\n  for (const pattern of ignorePaths) {\n    if (routeMatchesPattern(pattern, routePath)) return true;\n  }\n  return false;\n}';

// Part 3: from after shouldIgnoreRoute to matchesAllowlist
result += s.slice(shouldIgnoreRange.end, matchesAllowRange.start);

// Replace matchesAllowlist
result += 'function matchesAllowlist(routePath: string): boolean {\n  if (allowlistPatterns.length === 0) return false;\n  for (const pattern of allowlistPatterns) {\n    if (routeMatchesPattern(pattern, routePath)) return true;\n  }\n  return false;\n}';

// Part 4: rest of file
result += s.slice(matchesAllowRange.end);

fs.writeFileSync('src/index.ts', result);
console.log('Fix #2 applied via string concatenation');
