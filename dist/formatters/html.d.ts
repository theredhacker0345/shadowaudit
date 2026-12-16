import { ComparisonResult, Finding } from '../types';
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
export declare function formatHtmlReport(result: ComparisonResult, version: string, options?: {
    newFindings?: Finding[];
}): string;
export default formatHtmlReport;
//# sourceMappingURL=html.d.ts.map