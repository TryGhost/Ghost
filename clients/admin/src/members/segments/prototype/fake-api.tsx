import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { getGhostPaths } from '@tryghost/admin-x-framework/helpers';
import { type ReactNode, useLayoutEffect, useState } from 'react';

/** What a fake answers a request with, or undefined to let the real API answer it. */
export type FakeHandler = (request: {
  method: string;
  /** The Admin API path, such as `/segments/`. */
  path: string;
  params: URLSearchParams;
}) => Response | Promise<Response> | undefined;

const handlers: { current: FakeHandler }[] = [];
let realFetch: typeof fetch | undefined;

function install() {
  if (realFetch) {
    return;
  }
  const { apiRoot } = getGhostPaths();
  const original = window.fetch.bind(window);
  realFetch = original;
  window.fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), window.location.href);
    if (url.pathname.startsWith(apiRoot)) {
      const request = {
        method: (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase(),
        path: url.pathname.slice(apiRoot.length),
        params: url.searchParams,
      };
      // The newest fake first.
      for (let index = handlers.length - 1; index >= 0; index -= 1) {
        const response = handlers[index].current(request);
        if (response) {
          return Promise.resolve(response);
        }
      }
    }
    return original(input, init);
  };
}

function uninstall() {
  if (realFetch && handlers.length === 0) {
    window.fetch = realFetch;
    realFetch = undefined;
  }
}

/**
 * Prototype only: its children's Admin API requests answered by `handler` where it answers them,
 * with their own cache, so made-up data never reaches the rest of Admin.
 */
export function FakeApi({ handler, children }: { handler: FakeHandler; children: ReactNode }) {
  const [client] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } }),
  );
  // The handler it starts with.
  const [entry] = useState(() => ({ current: handler }));

  // Before the children's first requests, which run in their effects.
  useLayoutEffect(() => {
    handlers.push(entry);
    install();
    return () => {
      handlers.splice(handlers.indexOf(entry), 1);
      uninstall();
    };
  }, [entry]);

  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
