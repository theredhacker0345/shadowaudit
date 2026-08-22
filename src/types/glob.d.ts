declare module 'glob' {
  export interface GlobOptions {
    cwd?: string;
    dot?: boolean;
    absolute?: boolean;
    nodir?: boolean;
    ignore?: string | string[];
    [key: string]: unknown;
  }

  type CallBack = (err: Error | null, matches: string[]) => void;

  function glob(
    pattern: string,
    options: GlobOptions,
    cb: CallBack,
  ): void;
  function glob(pattern: string, cb: CallBack): void;
  function glob(pattern: string, options?: GlobOptions): string[];

  namespace glob {
    export function sync(
      pattern: string,
      options?: GlobOptions,
    ): string[];
  }

  export = glob;
}

declare module 'minimatch' {
  export interface MinimatchOptions {
    dot?: boolean;
    nocase?: boolean;
    noglobstar?: boolean;
    [key: string]: unknown;
  }

  /**
   * Test whether a string matches a glob pattern.
   * Returns true if the string matches the pattern.
   */
  function minimatch(target: string, pattern: string, options?: MinimatchOptions): boolean;

  namespace minimatch {
    export class Minimatch {
      constructor(pattern: string, options?: MinimatchOptions);
      match(name: string): boolean;
    }
  }

  export = minimatch;
}
