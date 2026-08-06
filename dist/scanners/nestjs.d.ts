import { Route } from '../types';
/**
 * Parse a NestJS TypeScript source string and return the routes detected in it.
 *
 * NestJS uses a two-level routing system:
 *   1. @Controller('prefix') — sets a path prefix for all routes in the class
 *   2. @Get('/path'), @Post('/path'), etc. — individual route handlers
 *
 * The full route path = controller prefix + method path.
 *
 * Auth detection:
 *   - @UseGuards on the controller class → all methods have auth
 *   - @UseGuards on the method → that method has auth
 *   - @Public() on the method → overrides controller-level guards (no auth)
 */
export declare function parseRoutesFromNestJS(code: string, filename: string, authPatterns: string[]): Promise<Route[]>;
/**
 * Recursively scan a directory for NestJS route definitions.
 *
 * Detects @Controller('prefix') + @Get('/path') / @Post('/path') / etc.
 * Combines controller prefix with method path for full route path.
 * Detects @UseGuards for auth, @Public() for public routes.
 *
 * Supports:
 *   - Controller-level @UseGuards (applies to all methods)
 *   - Method-level @UseGuards (overrides per method)
 *   - @Public() decorator (marks route as public, overrides guards)
 *   - Express :param syntax (converted to {param} for OpenAPI)
 */
export declare function scanNestJS(dir: string, ignore: string[], authPatterns: string[], concurrency?: number): Promise<Route[]>;
export default scanNestJS;
//# sourceMappingURL=nestjs.d.ts.map