"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.fingerprintFinding = fingerprintFinding;
exports.makeBaseline = makeBaseline;
exports.loadBaseline = loadBaseline;
exports.computeCheck = computeCheck;
const node_crypto_1 = require("node:crypto");
const owasp_1 = require("./utils/owasp");
// The fingerprint deliberately excludes the line number: an edit that shifts a
// route down its file must not turn a baselined finding into a "new" one, or
// the gate would fail on unrelated refactors. method + path + file + owasp +
// severity identify the finding; severity is in the hash so an INFO finding
// that escalates to HIGH re-surfaces as new instead of staying accepted.
function findingParts(finding) {
    const category = (0, owasp_1.mapFindingToOwasp)(finding.severity, finding.reason, finding.route.method, finding.route.path, finding.route.hasAuth);
    return {
        method: finding.route.method.toUpperCase(),
        path: finding.route.path,
        file: finding.route.file,
        owasp: category ? category.id : null,
        severity: finding.severity,
    };
}
function fingerprintOf(method, path, file, owasp, severity) {
    // Hashing the JSON array keeps the input unambiguous without a separator a
    // path could collide with.
    return (0, node_crypto_1.createHash)('sha256')
        .update(JSON.stringify([method, path, file, owasp, severity]))
        .digest('hex')
        .slice(0, 12);
}
function fingerprintFinding(finding) {
    const parts = findingParts(finding);
    return fingerprintOf(parts.method, parts.path, parts.file, parts.owasp, parts.severity);
}
function makeBaseline(result) {
    return {
        version: 1,
        generatedAt: new Date().toISOString(),
        findings: result.findings.map((finding) => {
            const parts = findingParts(finding);
            return {
                fingerprint: fingerprintOf(parts.method, parts.path, parts.file, parts.owasp, parts.severity),
                method: parts.method,
                path: parts.path,
                file: parts.file,
                severity: finding.severity,
                owasp: parts.owasp,
            };
        }),
    };
}
const SEVERITIES = ['CRITICAL', 'HIGH', 'INFO'];
function loadBaseline(jsonString) {
    let parsed;
    try {
        parsed = JSON.parse(jsonString);
    }
    catch (err) {
        throw new Error(`Invalid shadowaudit baseline: not valid JSON (${err.message})`);
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        throw new Error('Invalid shadowaudit baseline: expected an object with version, generatedAt and findings');
    }
    const { version, generatedAt, findings } = parsed;
    if (version !== 1) {
        throw new Error(`Invalid shadowaudit baseline: unsupported version ${String(version)} (expected 1)`);
    }
    if (typeof generatedAt !== 'string' || generatedAt.length === 0) {
        throw new Error('Invalid shadowaudit baseline: "generatedAt" must be a non-empty string');
    }
    if (!Array.isArray(findings)) {
        throw new Error('Invalid shadowaudit baseline: "findings" must be an array');
    }
    for (let i = 0; i < findings.length; i++) {
        const entry = findings[i];
        if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
            throw new Error(`Invalid shadowaudit baseline: findings[${i}] must be an object`);
        }
        const e = entry;
        if (typeof e.fingerprint !== 'string' || e.fingerprint.length === 0) {
            throw new Error(`Invalid shadowaudit baseline: findings[${i}].fingerprint must be a non-empty string`);
        }
        for (const field of ['method', 'path', 'file']) {
            if (typeof e[field] !== 'string' || e[field].length === 0) {
                throw new Error(`Invalid shadowaudit baseline: findings[${i}].${field} must be a non-empty string`);
            }
        }
        if (!SEVERITIES.includes(e.severity)) {
            throw new Error(`Invalid shadowaudit baseline: findings[${i}].severity must be one of CRITICAL, HIGH, INFO`);
        }
        if (e.owasp !== null && typeof e.owasp !== 'string') {
            throw new Error(`Invalid shadowaudit baseline: findings[${i}].owasp must be a string or null`);
        }
    }
    return parsed;
}
function computeCheck(result, baseline) {
    const known = new Set(baseline.findings.map((entry) => entry.fingerprint));
    const newFindings = result.findings.filter((finding) => !known.has(fingerprintFinding(finding)));
    return {
        newFindings,
        legacyCount: result.findings.length - newFindings.length,
        passed: newFindings.length === 0,
    };
}
//# sourceMappingURL=check.js.map