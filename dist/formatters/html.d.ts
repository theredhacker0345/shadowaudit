import { ComparisonResult } from '../types';
/**
 * Builds the HTML report for `--format html` (wired into the CLI
 * separately). Version is passed in so the report always matches the
 * running tool version.
 */
export declare function formatHtmlReport(result: ComparisonResult, version: string): string;
export default formatHtmlReport;
//# sourceMappingURL=html.d.ts.map