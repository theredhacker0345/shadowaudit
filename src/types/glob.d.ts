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
