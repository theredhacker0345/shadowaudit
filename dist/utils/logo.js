"use strict";
/**
 * shadowaudit ASCII logo — moon with a cloud in front of it.
 *
 * The art was generated from a hand-drawn SVG using the
 * `ascii-image-converter` tool (https://github.com/TheZoraiz/ascii-image-converter),
 * then tuned by hand for compactness and contrast.
 *
 * Dimensions: 50 chars wide × 22 lines tall. Fits cleanly in an 80-col terminal.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.ASCII_LOGO = void 0;
exports.printBanner = printBanner;
exports.ASCII_LOGO = String.raw `
                               :=+:
                             -%@@-
                            =@@@:
                           -@@@*
                           %@@@-
                          .@@@@:
                          :@@@@=
                          .@@@@%
                           #@@@@+
                   ..  :*%@@@@@@@*.
                 =%@@%#@@@@@@@@@@@@#+=.
                *@@@@@@@@@@@@@@@@@@@%=
             -*#@@@@@@@@@@@@@@@@@@@*
            *@@@@@@@@@@@@@@@@@@@@@@@#*-
           -@@@@@@@@@@@@@@@@@@@@@@@@@@@*
           +@@@@@@@@@@@@@@@@@@@@@@@@@@@@:
           :@@@@@@@@@@@@@@@@@@@@@@@@@@@@-
            @@@@@@@@@@@@@@@@@@@@@@@@@@@%
            #@@@@@@@@@@@@@@@@@@@@@@@@@@-
             *%%%%%%%%%%%%%%%%%%%%%%%%=
`;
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
function printBanner(version) {
    const isTTY = process.stdout.isTTY;
    const AMBER = '\x1b[38;5;180m'; // soft amber/gold — like moonlight
    const RESET = '\x1b[0m';
    const logo = exports.ASCII_LOGO;
    const coloredLogo = isTTY ? `${AMBER}${logo}${RESET}` : logo;
    // eslint-disable-next-line no-console
    console.log(coloredLogo);
    // eslint-disable-next-line no-console
    console.log(`${isTTY ? AMBER : ''}  shadowaudit${RESET} v${version}  ·  Find Shadow API Routes Before Production`);
}
//# sourceMappingURL=logo.js.map