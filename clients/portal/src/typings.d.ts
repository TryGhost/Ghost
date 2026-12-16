declare module '*.svg' {
  const src: string;
  export default src;
}

declare module '*.svg?react' {
  import type { FunctionComponent, SVGProps } from 'react';
  const ReactComponent: FunctionComponent<SVGProps<SVGSVGElement> & { title?: string }>;
  export default ReactComponent;
}

declare module '*.css?inline' {
  const styles: string;
  export default styles;
}

declare module '*.css';

declare const REACT_APP_VERSION: string;

interface Window {
  FPROM?: { data?: { tid?: string } };
  $FPROM?: {
    data?: { tid?: string };
    init(id: string, domain: string): void;
    trackSignup(member: { email: string; uid: string }): void;
  };
  _fprom?: Array<[string, string]>;
}
