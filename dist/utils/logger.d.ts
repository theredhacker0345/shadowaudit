/**
 * Colored console output utility for shadowaudit.
 *
 * Each method writes a single line to stdout (or stderr for error/critical)
 * with a fixed-width, color-coded prefix so log streams stay scannable.
 */
export declare const logger: {
    info(message: string): void;
    success(message: string): void;
    warn(message: string): void;
    error(message: string): void;
    critical(message: string): void;
};
export default logger;
//# sourceMappingURL=logger.d.ts.map