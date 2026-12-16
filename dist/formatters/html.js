"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.formatHtmlReport = formatHtmlReport;
const owasp_1 = require("../utils/owasp");
/**
 * HTML formatter: renders the scan report as a single self-contained HTML
 * file (inline CSS + inline vanilla JS, zero external assets and zero
 * network requests) so it can be attached to CI artifacts, shared as a
 * file, or printed/saved as PDF.
 *
 * Security note: a security tool must not ship an XSS in its own report.
 * Every dynamic value (route paths, file names, versions, hints) is HTML-
 * escaped before interpolation, and the filter script contains no dynamic
 * data at all — rows carry filter keys in escaped data-* attributes.
 */
/**
 * Static remediation hints, keyed by OWASP id and split by whether the
 * route has no auth at any level. Deliberately static (no network, no
 * generation-time inference) so the report stays a plain offline file.
 */
const REMEDIATION = {
    API1: {
        noAuth: 'Object-level data is reachable without authentication. Require auth and verify the caller may access the requested object id.',
        authed: 'Verify object-level authorization: after authenticating, check the caller owns or may access the object id in the URL before returning data.',
    },
    API2: {
        noAuth: 'Authentication is missing on this route. Add an auth middleware and reject requests without valid credentials.',
        authed: 'Harden authentication: use standard vetted auth libraries and short-lived tokens; require MFA for sensitive operations.',
    },
    API3: {
        noAuth: 'Object properties are exposed without authentication. Require auth and return only the fields the caller needs.',
        authed: 'Apply property-level authorization: filter response fields per role and reject mass assignment of unexpected properties.',
    },
    API4: {
        noAuth: 'This route has no rate limit or quota. Add rate limiting (e.g. express-rate-limit) and cap request sizes before exposing it.',
        authed: 'Add rate limiting and resource quotas (payload size, execution time) so a single caller cannot exhaust the service.',
    },
    API5: {
        noAuth: 'This route can be called without authentication. Add auth middleware on this route (e.g. app.post(path, requireAuth, handler)); if it is public by design, document it and add rate limiting.',
        authed: 'Verify function-level authorization: check the caller\'s role or permissions before running this (admin/privileged) operation, not just their login.',
    },
    API6: {
        noAuth: 'A sensitive business flow is callable without authentication. Require auth and add anti-automation controls (rate limiting, CAPTCHA).',
        authed: 'Protect this business flow with per-user rate limits, device checks, or manual review to stop automated abuse.',
    },
    API7: {
        noAuth: 'This route can trigger server-side requests without authentication. Require auth and validate or allow-list any user-supplied URL.',
        authed: 'Validate and allow-list user-supplied URLs before fetching them server-side; block requests to internal networks.',
    },
    API8: {
        noAuth: 'The route is exposed with an insecure default configuration. Lock down defaults (disable debug endpoints, CORS, verbose errors).',
        authed: 'Lock down configuration: disable debug endpoints and verbose errors, restrict CORS, and set secure HTTP headers.',
    },
    API9: {
        noAuth: 'This undocumented route is live but not in your OpenAPI spec. Document it or remove it, and require authentication in the meantime.',
        authed: 'This route is not in your OpenAPI spec. Document it (or remove the dead route) so your API inventory stays accurate.',
    },
    API10: {
        noAuth: 'This route consumes third-party or upstream API data without authentication. Require auth and validate all upstream data.',
        authed: 'Validate and sanitize data fetched from third-party APIs before using it; do not trust upstream responses blindly.',
    },
};
const FALLBACK_HINT = 'Document this route in your OpenAPI spec and verify it has the authentication and authorization it needs.';
const SEVERITY_RANK = {
    CRITICAL: 0,
    HIGH: 1,
    INFO: 2,
};
const AUTH_LABELS = ['auth', 'upstream-auth', 'controller-auth', 'env-only', 'no-auth'];
/**
 * Escapes a value for safe interpolation into HTML text content and
 * double-quoted attributes. The quote escapes are what keep attribute
 * contexts (data-* keys) from being broken out of.
 */
function escapeHtml(value) {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}
/** Sorts CRITICAL first, then HIGH, INFO, then alphabetically by path. */
function sortFindings(findings) {
    return [...findings].sort((a, b) => {
        const rankDiff = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
        if (rankDiff !== 0)
            return rankDiff;
        if (a.route.path !== b.route.path) {
            return a.route.path < b.route.path ? -1 : 1;
        }
        return 0;
    });
}
/** The 5 auth statuses used by the table formatter, as filter-safe labels. */
function authLabel(route) {
    if (route.hasAuth)
        return 'auth';
    if (route.upstreamAuth)
        return 'upstream-auth';
    if (route.controllerAuth)
        return 'controller-auth';
    if (route.envOnly)
        return 'env-only';
    return 'no-auth';
}
function remediationHint(owaspId, noAuth) {
    if (owaspId && REMEDIATION[owaspId]) {
        return noAuth ? REMEDIATION[owaspId].noAuth : REMEDIATION[owaspId].authed;
    }
    return FALLBACK_HINT;
}
/** Per-OWASP-id finding counts for the Top 10 grid. */
function countByOwasp(findings) {
    const counts = {};
    for (const f of findings) {
        const cat = (0, owasp_1.mapFindingToOwasp)(f.severity, f.reason, f.route.method, f.route.path, f.route.hasAuth);
        if (cat)
            counts[cat.id] = (counts[cat.id] ?? 0) + 1;
    }
    return counts;
}
function gridHtml(counts) {
    return Object.keys(owasp_1.OWASP_API_TOP_10)
        .map((id) => {
        const cat = owasp_1.OWASP_API_TOP_10[id];
        const n = counts[id] ?? 0;
        return `<div class="card${n > 0 ? ' hit' : ''}" title="${escapeHtml(cat.name)}">` +
            `<div class="count">${n}</div>` +
            `<div class="cat-id">${escapeHtml(cat.id)}</div>` +
            `<div class="cat-name">${escapeHtml(cat.shortName)}</div>` +
            '</div>';
    })
        .join('\n');
}
function filterHtml() {
    const options = (values, label) => values
        .map((v) => `<option value="${escapeHtml(v)}">${escapeHtml(label(v))}</option>`)
        .join('');
    return ('<div class="filters">' +
        '<label>Severity <select id="filter-severity">' +
        '<option value="all">All</option>' +
        options(['CRITICAL', 'HIGH', 'INFO'], (v) => v) +
        '</select></label>' +
        '<label>Auth <select id="filter-auth">' +
        '<option value="all">All</option>' +
        options(AUTH_LABELS, (v) => v) +
        '</select></label>' +
        '<label>OWASP <select id="filter-owasp">' +
        '<option value="all">All</option>' +
        options(Object.keys(owasp_1.OWASP_API_TOP_10), (id) => `${id} — ${owasp_1.OWASP_API_TOP_10[id].shortName}`) +
        '</select></label>' +
        '</div>');
}
function rowHtml(f) {
    const cat = (0, owasp_1.mapFindingToOwasp)(f.severity, f.reason, f.route.method, f.route.path, f.route.hasAuth);
    const auth = authLabel(f.route);
    const owaspId = cat ? cat.id : '';
    const owaspText = cat ? `${cat.id} · ${cat.shortName}` : '—';
    const hint = remediationHint(cat ? cat.id : null, auth === 'no-auth');
    return (`<tr class="finding" data-severity="${escapeHtml(f.severity)}"` +
        ` data-auth="${escapeHtml(auth)}"` +
        ` data-owasp="${escapeHtml(owaspId)}">` +
        `<td><span class="sev-${escapeHtml(f.severity.toLowerCase())}">${escapeHtml(f.severity)}</span></td>` +
        `<td>${escapeHtml(owaspText)}</td>` +
        `<td><code>${escapeHtml(f.route.method)}</code></td>` +
        `<td><code class="path">${escapeHtml(f.route.path)}</code></td>` +
        `<td>${escapeHtml(auth)}</td>` +
        `<td><code>${escapeHtml(f.route.file)}:${f.route.line}</code></td>` +
        `<td class="hint">${escapeHtml(hint)}</td>` +
        '</tr>');
}
const EMPTY_ROW = '<tr class="empty-row"><td colspan="7">' +
    '✓ No shadow API routes detected. All routes are documented in your OpenAPI spec.' +
    '</td></tr>';
// The filter script holds no report data: rows expose filter keys via
// data-* attributes, so nothing dynamic is ever embedded in JS context.
const FILTER_SCRIPT = `<script>
(function () {
  var selects = [
    document.getElementById('filter-severity'),
    document.getElementById('filter-auth'),
    document.getElementById('filter-owasp')
  ];
  var rows = Array.prototype.slice.call(document.querySelectorAll('tr.finding'));
  function apply() {
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      var show = true;
      for (var j = 0; j < selects.length; j++) {
        var key = selects[j].id.replace('filter-', '');
        var want = selects[j].value;
        if (want !== 'all' && row.getAttribute('data-' + key) !== want) {
          show = false;
        }
      }
      row.hidden = !show;
    }
  }
  for (var k = 0; k < selects.length; k++) {
    selects[k].addEventListener('change', apply);
  }
})();
</script>`;
const STYLE = `<style>
:root {
  --bg: #f6f7f9; --card: #ffffff; --ink: #1a2233; --muted: #5a6472;
  --line: #e3e7ee; --crit: #b91c1c; --high: #a16207; --info: #1d4ed8;
  --ok: #15803d;
}
* { box-sizing: border-box; }
body {
  margin: 0; background: var(--bg); color: var(--ink);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
}
header { padding: 24px 32px 8px; }
.title-row { display: flex; align-items: baseline; gap: 10px; }
h1 { margin: 0; font-size: 22px; }
.version { color: var(--muted); font-size: 13px; }
.risk { margin-top: 8px; font-size: 15px; font-weight: 700; }
.risk-red { color: var(--crit); }
.risk-yellow { color: var(--high); }
.risk-blue { color: var(--info); }
.risk-green { color: var(--ok); }
.stats { margin-top: 6px; color: var(--muted); font-size: 13px; }
main { padding: 0 32px 24px; }
.grid {
  display: grid; grid-template-columns: repeat(5, 1fr); gap: 12px;
  margin: 16px 0 24px;
}
.card {
  background: var(--card); border: 1px solid var(--line);
  border-radius: 8px; padding: 10px 12px;
}
.card.hit { border-color: var(--crit); }
.card .count { font-size: 20px; font-weight: 700; }
.card.hit .count { color: var(--crit); }
.cat-id { font-size: 12px; font-weight: 600; margin-top: 2px; }
.cat-name { font-size: 11px; color: var(--muted); }
.filters { display: flex; gap: 16px; margin-bottom: 12px; flex-wrap: wrap; }
.filters label { font-size: 12px; color: var(--muted); display: flex; gap: 6px; align-items: center; }
table {
  width: 100%; border-collapse: collapse; background: var(--card);
  border: 1px solid var(--line); border-radius: 8px; font-size: 13px;
}
th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid var(--line); vertical-align: top; }
th {
  font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em;
  color: var(--muted);
}
code {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
}
.sev-critical { color: var(--crit); font-weight: 700; }
.sev-high { color: var(--high); font-weight: 700; }
.sev-info { color: var(--info); font-weight: 600; }
td.hint { color: var(--muted); font-size: 12px; max-width: 280px; }
tr.empty-row td { color: var(--ok); font-weight: 600; text-align: center; padding: 24px; }
footer {
  padding: 16px 32px; border-top: 1px solid var(--line);
  color: var(--muted); font-size: 12px;
}
@media print {
  body { background: #ffffff; }
  header, main { padding-left: 0; padding-right: 0; }
  .filters { display: none; }
  .grid { grid-template-columns: repeat(5, 1fr); }
  .card, tr { break-inside: avoid; }
}
</style>`;
/**
 * Builds the HTML report for `--format html` (wired into the CLI
 * separately). Version is passed in so the report always matches the
 * running tool version.
 */
function formatHtmlReport(result, version) {
    const risk = (0, owasp_1.computeRiskScore)(result.stats);
    const counts = countByOwasp(result.findings);
    const rows = result.findings.length === 0
        ? EMPTY_ROW
        : sortFindings(result.findings)
            .map(rowHtml)
            .join('\n');
    const { stats } = result;
    const versionEscaped = escapeHtml(version);
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>shadowaudit report — v${versionEscaped}</title>
${STYLE}
</head>
<body>
<header>
  <div class="title-row">
    <h1>shadowaudit</h1>
    <span class="version">v${versionEscaped}</span>
  </div>
  <div class="risk risk-${risk.color}">Risk Score: ${risk.score}/100 — ${escapeHtml(risk.band)}</div>
  <div class="stats">${stats.total} routes scanned · ${stats.documented} documented · ${stats.undocumented} undocumented · CRITICAL ${stats.critical} · HIGH ${stats.high} · INFO ${stats.info}</div>
</header>
<main>
  <section aria-label="OWASP API Top 10 (2023)">
    <div class="grid">
${gridHtml(counts)}
    </div>
  </section>
  <section aria-label="Findings">
    ${filterHtml()}
    <table>
      <thead>
        <tr><th>Severity</th><th>OWASP</th><th>Method</th><th>Path</th><th>Auth</th><th>Location</th><th>Remediation</th></tr>
      </thead>
      <tbody>
${rows}
      </tbody>
    </table>
  </section>
</main>
<footer>generated by shadowaudit ${versionEscaped} · local-only scan</footer>
${FILTER_SCRIPT}
</body>
</html>
`;
}
exports.default = formatHtmlReport;
//# sourceMappingURL=html.js.map