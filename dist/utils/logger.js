"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.logger = void 0;
const chalk_1 = __importDefault(require("chalk"));
/**
 * Colored console output utility for shadowaudit.
 *
 * Each method writes a single line to stdout (or stderr for error/critical)
 * with a fixed-width, color-coded prefix so log streams stay scannable.
 */
exports.logger = {
    info(message) {
        console.log(`${chalk_1.default.blue('[INFO]')} ${message}`);
    },
    success(message) {
        console.log(`${chalk_1.default.green('[✓]')} ${message}`);
    },
    warn(message) {
        console.log(`${chalk_1.default.yellow('[WARN]')} ${message}`);
    },
    error(message) {
        console.error(`${chalk_1.default.red('[ERROR]')} ${message}`);
    },
    critical(message) {
        console.error(`${chalk_1.default.red.bold('[CRITICAL]')} ${message}`);
    },
};
exports.default = exports.logger;
//# sourceMappingURL=logger.js.map