/**
 * shadowaudit ASCII logo — moon with a cloud in front of it.
 *
 * The art was generated from a hand-drawn SVG using the
 * `ascii-image-converter` tool (https://github.com/TheZoraiz/ascii-image-converter),
 * then tuned by hand for compactness and contrast.
 *
 * Dimensions: 50 chars wide × 22 lines tall. Fits cleanly in an 80-col terminal.
 */
export declare const ASCII_LOGO: string;
/**
 * Print the shadowaudit banner: ASCII moon+cloud logo + version line.
 *
 * Layout:
 *   <ASCII logo>
 *   shadowaudit vX.Y.Z  ·  <tagline>
 *
 * The logo is rendered in a soft amber color when stdout is a TTY (so it
 * looks great in dark terminals), and plain text otherwise (for CI logs
 * and piped output).
 */
export declare function printBanner(version: string): void;
//# sourceMappingURL=logo.d.ts.map