"use strict";
/**
 * shadowaudit CLI banner — CloudMoon icon.
 *
 * The icon is based on the Lucide "cloud-moon" icon
 * (https://lucide.dev/icons/cloud-moon), already installed locally
 * at node_modules/lucide-react/dist/esm/icons/cloud-moon.js.
 *
 * Lucide icons are MIT-licensed SVG path data. The two paths in cloud-moon
 * describe: (1) a crescent moon, (2) a cloud overlapping it. We render
 * a minimal ASCII representation of the same composition.
 *
 * ASCII shape (compact, fits 1 line of an 80-col terminal):
 *
 *     ☾☁  shadowaudit v1.5.0  ·  Find Shadow API Routes Before Production
 *
 * The moon (☾) and cloud (☁) are Unicode characters available in every
 * terminal font — no icon font required, no glyphs missing, no offline
 * image library needed.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.printBanner = printBanner;
const MOON = '\u263E'; // ☾  LAST QUARTER MOON
const CLOUD = '\u2601'; // ☁  CLOUD
function printBanner(version) {
    const isTTY = process.stdout.isTTY;
    const AMBER = '\x1b[38;5;180m'; // soft amber/gold — moonlight
    const RESET = '\x1b[0m';
    const icon = isTTY
        ? `${AMBER}${MOON}${CLOUD}${RESET}`
        : `${MOON}${CLOUD}`;
    // eslint-disable-next-line no-console
    console.log(`${icon}  shadowaudit v${version}  ·  Find Shadow API Routes Before Production`);
}
//# sourceMappingURL=logo.js.map