/^\s*\/\/ Apply filter to scanned routes/i\
const escapeRegex = (s: string): string => s.replace(/[.+?^${}()|[\\\]\\]/g, '\\$&');\
/**\
 * Safely matches a route path against an allowlist / ignore pattern.\
 */\
function routeMatchesPattern(pattern: unknown, routePath: string): boolean {\
  if (typeof pattern !== 'string') {\
    if (pattern && typeof pattern === 'object') {\
      const obj = pattern as Record<string, unknown>;\
      const candidate = typeof obj.path === 'string' ? obj.path : typeof obj.pattern === 'string' ? obj.pattern : null;\
      if (candidate) return routeMatchesPattern(candidate, routePath);\
    }\
    return false;\
  }\
  if (pattern === '*') return true;\
  if (pattern.endsWith('/*')) {\
    const prefix = pattern.slice(0, -2);\
    if (prefix === '') return true;\
    if (routePath === prefix || routePath.startsWith(prefix + '/')) return true;\
    return false;\
  }\
  if (pattern.includes('*')) {\
    const re = new RegExp('^' + pattern.split('*').map(escapeRegex).join('.*') + '$');\
    return re.test(routePath);\
  }\
  return routePath === pattern;\
}
