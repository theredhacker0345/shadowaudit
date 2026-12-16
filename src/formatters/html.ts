import { ComparisonResult, Finding, Route } from '../types';
import {
  computeRiskScore,
  mapFindingToOwasp,
  OWASP_API_TOP_10,
} from '../utils/owasp';
import { fingerprintFinding } from '../check';
import { normalizePath } from '../parsers/spec';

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
const REMEDIATION: Record<string, { noAuth: string; authed: string }> = {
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

const FALLBACK_HINT =
  'Document this route in your OpenAPI spec and verify it has the authentication and authorization it needs.';

/**
 * Plain-English glosses used only by the executive summary. The OWASP
 * category names are still jargon to a non-technical reader, so the
 * dominant-category sentence explains what the problem means in practice.
 */
const OWASP_PLAIN: Record<string, string> = {
  API1: 'someone could read or change records that belong to someone else',
  API2: 'the sign-in step itself can be bypassed or faked',
  API3: 'the API returns more data fields than the caller should see',
  API4: 'there is no limit on how often it can be called, so it can be overwhelmed',
  API5: 'admin-only actions may be reachable by ordinary users',
  API6: 'sensitive workflows such as checkout or signup can be automated by bots',
  API7: 'the server can be tricked into fetching addresses an attacker chooses',
  API8: 'insecure default settings are switched on',
  API9: 'the route is live but missing from the official list of endpoints',
  API10: 'data pulled in from other services is trusted without being checked',
};

const SEVERITY_RANK: Record<Finding['severity'], number> = {
  CRITICAL: 0,
  HIGH: 1,
  INFO: 2,
};

const AUTH_LABELS = ['auth', 'upstream-auth', 'controller-auth', 'env-only', 'no-auth'] as const;

/**
 * Escapes a value for safe interpolation into HTML text content and
 * double-quoted attributes. The quote escapes are what keep attribute
 * contexts (data-* keys) from being broken out of.
 */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Sorts CRITICAL first, then HIGH, INFO, then alphabetically by path. */
function sortFindings(findings: Finding[]): Finding[] {
  return [...findings].sort((a, b) => {
    const rankDiff = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
    if (rankDiff !== 0) return rankDiff;
    if (a.route.path !== b.route.path) {
      return a.route.path < b.route.path ? -1 : 1;
    }
    return 0;
  });
}

/** The 5 auth statuses used by the table formatter, as filter-safe labels. */
function authLabel(route: Route): string {
  if (route.hasAuth) return 'auth';
  if (route.upstreamAuth) return 'upstream-auth';
  if (route.controllerAuth) return 'controller-auth';
  if (route.envOnly) return 'env-only';
  return 'no-auth';
}

function remediationHint(owaspId: string | null, noAuth: boolean): string {
  if (owaspId && REMEDIATION[owaspId]) {
    return noAuth ? REMEDIATION[owaspId].noAuth : REMEDIATION[owaspId].authed;
  }
  return FALLBACK_HINT;
}

/** Per-OWASP-id finding counts for the Top 10 grid. */
function countByOwasp(findings: Finding[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const f of findings) {
    const cat = mapFindingToOwasp(
      f.severity,
      f.reason,
      f.route.method,
      f.route.path,
      f.route.hasAuth,
    );
    if (cat) counts[cat.id] = (counts[cat.id] ?? 0) + 1;
  }
  return counts;
}

function gridHtml(counts: Record<string, number>): string {
  return Object.keys(OWASP_API_TOP_10)
    .map((id) => {
      const cat = OWASP_API_TOP_10[id];
      const n = counts[id] ?? 0;
      return `<div class="card${n > 0 ? ' hit' : ''}" title="${escapeHtml(cat.name)}">` +
        `<div class="count">${n}</div>` +
        `<div class="cat-id">${escapeHtml(cat.id)}</div>` +
        `<div class="cat-name">${escapeHtml(cat.shortName)}</div>` +
        '</div>';
    })
    .join('\n');
}

/**
 * The 2-4 plain-English sentences at the top of the report, built from the
 * scan stats. Written for a reader who does not know what an OpenAPI spec
 * or an OWASP category is — every term gets a one-line explanation.
 */
function execSummarySentences(result: ComparisonResult): string[] {
  const { stats } = result;
  if (stats.total === 0) {
    return ['No API routes were found in this scan, so there is nothing to assess.'];
  }

  const sentences: string[] = [];
  sentences.push(`shadowaudit checked ${stats.total} routes in your API.`);

  if (stats.undocumented > 0) {
    // A handful of concrete examples helps a non-technical reader picture
    // the gap; beyond that the count is clearer than a wall of paths.
    const examples = stats.undocumented <= 5
      ? ` (for example: ${result.undocumentedRoutes
          .slice(0, 5)
          .map((r) => `${r.method} ${r.path}`)
          .join(', ')})`
      : '';
    sentences.push(
      `${stats.undocumented} of them ${stats.undocumented === 1 ? 'is' : 'are'} not in your OpenAPI spec — the machine-readable description of what your API exposes${examples}.`,
    );
  } else {
    sentences.push('All of them are listed in your OpenAPI spec — the machine-readable description of what your API exposes.');
  }

  // USE mounts are middleware, not endpoints, and are excluded from every
  // stat — they must not inflate the "no sign-in" count either.
  const noAuth = result.scannedRoutes.filter(
    (r) => r.method.toUpperCase() !== 'USE' && authLabel(r) === 'no-auth',
  ).length;
  if (noAuth > 0) {
    sentences.push(
      `${noAuth} of them can be called with no sign-in at all — anyone who knows the web address can use them.`,
    );
  } else {
    sentences.push('None of them can be called without some form of sign-in or access restriction.');
  }

  if (result.findings.length === 0) {
    sentences.push('No problems were flagged in this scan.');
    return sentences;
  }

  const counts = countByOwasp(result.findings);
  const max = Math.max(...Object.values(counts));
  const topIds = Object.keys(counts)
    .filter((id) => counts[id] === max)
    .sort((a, b) => Number(a.slice(3)) - Number(b.slice(3)));
  const critPart = stats.critical > 0
    ? `${stats.critical} of these problems ${stats.critical === 1 ? 'is' : 'are'} rated critical`
    : 'None of these problems is rated critical';
  if (topIds.length === 1) {
    const cat = OWASP_API_TOP_10[topIds[0]];
    sentences.push(
      `${critPart}; the most common problem is ${cat.id} — ${cat.name}, i.e. ${OWASP_PLAIN[cat.id]}.`,
    );
  } else if (topIds.length > 1) {
    const names = topIds.map((id) => `${id} (${OWASP_API_TOP_10[id].name})`);
    const cats = names.length === 2
      ? names.join(' and ')
      : `${names.slice(0, -1).join(', ')}, and ${names[names.length - 1]}`;
    sentences.push(`${critPart}; the most common problems are ${cats}.`);
  } else {
    sentences.push(`${critPart}.`);
  }
  return sentences;
}

function execSummaryHtml(result: ComparisonResult): string {
  const paragraphs = execSummarySentences(result)
    .map((s) => `  <p>${escapeHtml(s)}</p>`)
    .join('\n');
  return `<section class="summary" aria-label="Executive summary">
  <h2>Executive summary</h2>
${paragraphs}
</section>`;
}

function severityBarsHtml(stats: ComparisonResult['stats']): string {
  const total = stats.critical + stats.high + stats.info;
  const row = (name: string, colorClass: string, n: number) => {
    // A bar rounded down to 0% would hide a real finding; keep a sliver.
    const pct = n > 0 ? Math.max(2, Math.round((n / total) * 100)) : 0;
    return (
      `<div class="sev-row">` +
      `<span class="sev-name ${colorClass}">${name}</span>` +
      `<div class="sev-track"><div class="sev-fill fill-${colorClass.slice(4)}" style="width:${pct}%"></div></div>` +
      `<span class="sev-num">${n}</span>` +
      '</div>'
    );
  };
  return `<section class="sev-bars" aria-label="Severity distribution">
  <h2>Severity</h2>
  ${row('Critical', 'sev-critical', stats.critical)}
  ${row('High', 'sev-high', stats.high)}
  ${row('Info', 'sev-info', stats.info)}
</section>`;
}

/**
 * The "new since baseline" section: a distinct block only when a baseline
 * check actually ran (`--check` without `--update-baseline`). Empty results
 * get a one-line all-clear so the reader knows the gate ran and passed.
 */
function newSectionHtml(newFindings: Finding[]): string {
  if (newFindings.length === 0) {
    return `<section class="new-check" aria-label="New since baseline">
  <p class="new-clear">✓ No new findings since baseline.</p>
</section>`;
  }
  const items = newFindings
    .map(
      (f) =>
        `  <li><code>${escapeHtml(f.route.method)}</code> <code class="path">${escapeHtml(f.route.path)}</code> — ${escapeHtml(f.severity)} at <code>${escapeHtml(f.route.file)}:${f.route.line}</code></li>`,
    )
    .join('\n');
  return `<section class="new-check" aria-label="New since baseline">
  <h2>New since baseline</h2>
  <p>${newFindings.length} ${newFindings.length === 1 ? 'finding was' : 'findings were'} introduced that the accepted baseline does not cover:</p>
  <ul class="new-list">
${items}
  </ul>
</section>`;
}

/**
 * The complete API surface map: every scanned endpoint with its location,
 * auth status, and whether the OpenAPI spec documents it. Matching uses the
 * same method + normalized-path keys as the comparator (normalizePath folds
 * `{param}` into `:param`, so spec-style paths line up with code paths).
 */
function inventoryHtml(result: ComparisonResult): string {
  const documentedKeys = new Set(
    result.documentedRoutes.map(
      (dr) => `${dr.method.toUpperCase()}:${normalizePath(dr.path)}`,
    ),
  );
  const routes = result.scannedRoutes.filter(
    (r) => r.method.toUpperCase() !== 'USE',
  );
  const body =
    routes.length === 0
      ? '<tr class="empty-row"><td colspan="5">No API routes were found in this scan.</td></tr>'
      : routes
          .map((r) => ({
            r,
            documented: documentedKeys.has(
              `${r.method.toUpperCase()}:${normalizePath(r.path)}`,
            ),
          }))
          .sort((a, b) => {
            if (a.r.path !== b.r.path) return a.r.path < b.r.path ? -1 : 1;
            if (a.r.method !== b.r.method) return a.r.method < b.r.method ? -1 : 1;
            return 0;
          })
          .map(
            ({ r, documented }) =>
              `<tr class="inv-row" data-doc="${documented ? 'yes' : 'no'}">` +
              `<td><code>${escapeHtml(r.method)}</code></td>` +
              `<td><code class="path">${escapeHtml(r.path)}</code></td>` +
              `<td><code>${escapeHtml(r.file)}:${r.line}</code></td>` +
              `<td>${escapeHtml(authLabel(r))}</td>` +
              `<td><span class="${documented ? 'doc-yes' : 'doc-no'}">${documented ? 'yes' : 'no'}</span></td>` +
              '</tr>',
          )
          .join('\n');
  return `<section class="inventory" aria-label="Route inventory">
  <h2>Route inventory</h2>
  <table>
    <thead>
      <tr><th>Method</th><th>Path</th><th>Location</th><th>Auth</th><th>Documented</th></tr>
    </thead>
    <tbody>
${body}
    </tbody>
  </table>
</section>`;
}

function filterHtml(): string {
  const options = (values: readonly string[], label: (v: string) => string) =>
    values
      .map(
        (v) =>
          `<option value="${escapeHtml(v)}">${escapeHtml(label(v))}</option>`,
      )
      .join('');

  return (
    '<div class="filters">' +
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
    options(
      Object.keys(OWASP_API_TOP_10),
      (id) => `${id} — ${OWASP_API_TOP_10[id].shortName}`,
    ) +
    '</select></label>' +
    '</div>'
  );
}

function rowHtml(f: Finding, isNew: boolean): string {
  const cat = mapFindingToOwasp(
    f.severity,
    f.reason,
    f.route.method,
    f.route.path,
    f.route.hasAuth,
  );
  const auth = authLabel(f.route);
  const owaspId = cat ? cat.id : '';
  const owaspText = cat ? `${cat.id} · ${cat.shortName}` : '—';
  const hint = remediationHint(cat ? cat.id : null, auth === 'no-auth');
  const badge = isNew ? '<span class="badge-new">NEW</span>' : '';

  return (
    `<tr class="finding" data-severity="${escapeHtml(f.severity)}"` +
    ` data-auth="${escapeHtml(auth)}"` +
    ` data-owasp="${escapeHtml(owaspId)}"` +
    (isNew ? ' data-new="true"' : '') +
    '>' +
    `<td><span class="sev-${escapeHtml(f.severity.toLowerCase())}">${escapeHtml(f.severity)}</span>${badge}</td>` +
    `<td>${escapeHtml(owaspText)}</td>` +
    `<td><code>${escapeHtml(f.route.method)}</code></td>` +
    `<td><code class="path">${escapeHtml(f.route.path)}</code></td>` +
    `<td>${escapeHtml(auth)}</td>` +
    `<td><code>${escapeHtml(f.route.file)}:${f.route.line}</code></td>` +
    `<td class="hint">${escapeHtml(hint)}</td>` +
    '</tr>'
  );
}

const EMPTY_ROW =
  '<tr class="empty-row"><td colspan="7">' +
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
h2 { font-size: 15px; margin: 24px 0 10px; }
.summary {
  background: var(--card); border: 1px solid var(--line);
  border-radius: 8px; padding: 14px 18px; margin-top: 16px;
}
.summary p { margin: 4px 0; font-size: 14px; line-height: 1.5; }
.sev-bars { margin: 4px 0 8px; max-width: 560px; }
.sev-row { display: flex; align-items: center; gap: 8px; margin: 6px 0; }
.sev-name { width: 70px; font-size: 12px; }
.sev-track {
  flex: 1; height: 10px; background: var(--line);
  border-radius: 4px; overflow: hidden;
}
.sev-fill { height: 100%; border-radius: 4px; }
.fill-critical { background: var(--crit); }
.fill-high { background: var(--high); }
.fill-info { background: var(--info); }
.sev-num { width: 30px; text-align: right; font-size: 12px; color: var(--muted); }
.new-check {
  border: 1px solid var(--crit); background: var(--card);
  border-radius: 8px; padding: 12px 18px; margin: 16px 0 4px;
}
.new-check p { margin: 0; font-size: 14px; }
.new-clear { color: var(--ok); font-weight: 600; }
.new-list { margin: 10px 0 0; padding-left: 20px; font-size: 13px; }
.badge-new {
  display: inline-block; margin-left: 6px; padding: 1px 6px;
  border-radius: 4px; background: var(--crit); color: #ffffff;
  font-size: 10px; font-weight: 700; letter-spacing: 0.05em;
}
.doc-yes { color: var(--ok); font-weight: 600; }
.doc-no { color: var(--crit); font-weight: 700; }
footer {
  padding: 16px 32px; border-top: 1px solid var(--line);
  color: var(--muted); font-size: 12px;
}
@media print {
  body { background: #ffffff; }
  header, main { padding-left: 0; padding-right: 0; }
  .filters { display: none; }
  .grid { grid-template-columns: repeat(5, 1fr); }
  .card, tr, .summary, .new-check, .sev-row { break-inside: avoid; }
}
</style>`;

/**
 * Builds the HTML report for `--format html` (wired into the CLI
 * separately). Version is passed in so the report always matches the
 * running tool version.
 *
 * `options.newFindings` comes from a `--check` baseline run: when provided
 * (even empty) the report shows a "New since baseline" section and badges
 * the affected rows; when omitted no baseline ran and the section is
 * skipped entirely.
 */
export function formatHtmlReport(
  result: ComparisonResult,
  version: string,
  options?: { newFindings?: Finding[] },
): string {
  const risk = computeRiskScore(result.stats);
  const counts = countByOwasp(result.findings);
  const newFindings = options?.newFindings;
  const newKeys = new Set((newFindings ?? []).map((f) => fingerprintFinding(f)));
  const rows =
    result.findings.length === 0
      ? EMPTY_ROW
      : sortFindings(result.findings)
          .map((f) => rowHtml(f, newKeys.has(fingerprintFinding(f))))
          .join('\n');
  const { stats } = result;
  const versionEscaped = escapeHtml(version);
  const newSection = newFindings === undefined ? '' : newSectionHtml(newFindings);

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
${execSummaryHtml(result)}
${newSection}
${severityBarsHtml(stats)}
  <section aria-label="OWASP API Top 10 (2023)">
    <h2>OWASP API Top 10</h2>
    <div class="grid">
${gridHtml(counts)}
    </div>
  </section>
  <section aria-label="Findings">
    <h2>Findings</h2>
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
${inventoryHtml(result)}
</main>
<footer>generated by shadowaudit ${versionEscaped} · local-only scan</footer>
${FILTER_SCRIPT}
</body>
</html>
`;
}

export default formatHtmlReport;
