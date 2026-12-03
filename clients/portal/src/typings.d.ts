declare namespace NodeJS {
  interface ProcessEnv {
    // Replaced at build time by Vite; `test` under Vitest.
    NODE_ENV?: string;
  }
}

declare module '*.svg' {
  const src: string;
  export default src;
}

declare module '*.svg?react' {
  import type { FunctionComponent, SVGProps } from 'react';
  const ReactComponent: FunctionComponent<SVGProps<SVGSVGElement>>;
  export default ReactComponent;
}

// A stylesheet's text, which Vite returns for an import ending in `?inline`.
declare module '*.css?inline' {
  const css: string;
  export default css;
}
