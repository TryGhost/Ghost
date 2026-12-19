import * as Sentry from '@sentry/react';
import React, { createContext, useCallback, useContext, useMemo, useRef, useEffect } from 'react';
import {
  type ClientOnErrorFunction,
  createHashRouter,
  Link as ReactRouterLink,
  type LinkProps,
  type Location,
  type RelativeRoutingType,
  resolvePath,
  RouteObject,
  RouterProvider as ReactRouterProvider,
  NavigateOptions as ReactRouterNavigateOptions,
  useNavigate as useReactRouterNavigate,
  useLocation,
  useParams,
  useResolvedPath,
  Navigate as ReactRouterNavigate,
} from 'react-router';
import { useFramework } from './framework-provider';
import { NavigationStackProvider } from './navigation-stack-provider';
import { ErrorPage } from '@tryghost/shade/primitives';
import {
  getStoredFeatureFlagOverrides,
  isAppPagePath,
  syncFeatureFlagOverrides,
} from '../utils/feature-flag-overrides';
import { FeatureFlagOverridesContext } from './feature-flag-overrides-context';

/**
 * This provider uses React Router to provide a router context to React apps
 * in Ghost. For future apps this is the preferred router provider
 * (not RoutingProvider).
 */

/**
 * Wrap React Router in a custom provider to provide a standard, simplified
 * interface for all Ghost apps for routing. It also sanitizes the routes and
 * adds a default error element.
 */
export interface RouterProviderProps {
  routes: RouteObject[];
  prefix?: string;

  // Custom routing props
  errorElement?: React.ReactNode;
  /** Recovers from a route error, e.g. by reloading, and returns true if it did; recovered errors go unreported. */
  recoverFromError?: (error: unknown, location: Location) => boolean;
  children?: React.ReactNode;
}

function FeatureFlagOverridesRouteProvider({ children }: { children: React.ReactNode }) {
  const { pathname, search } = useLocation();
  const { onFeatureFlagOverridesChange } = useFramework();
  const isAppPage = isAppPagePath(pathname);
  const enabledFlags = useMemo(
    () => (isAppPage ? getStoredFeatureFlagOverrides() : syncFeatureFlagOverrides(search)),
    [search, isAppPage],
  );
  const value = useMemo(() => ({ enabledFlags }), [enabledFlags]);

  useEffect(() => {
    return onFeatureFlagOverridesChange?.();
  }, [enabledFlags, onFeatureFlagOverridesChange]);

  return (
    <FeatureFlagOverridesContext.Provider value={value}>
      {children}
    </FeatureFlagOverridesContext.Provider>
  );
}

// Store scroll positions globally
const scrollPositions = new Map<string, number>();

export function resetScrollPosition(location: string) {
  scrollPositions.delete(location);
}

interface ScrollRestorationProps {
  containerRef: React.RefObject<HTMLDivElement>;
}

export function ScrollRestoration({ containerRef }: ScrollRestorationProps) {
  const location = useLocation();
  const previousPathRef = useRef<string | null>(null);
  const lastScrollPositionRef = useRef<number | null>(null);

  // Save scroll position when user scrolls
  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }

    const handleScroll = () => {
      const currentPosition = container.scrollTop;
      scrollPositions.set(location.pathname, currentPosition);
      lastScrollPositionRef.current = currentPosition;
    };

    container.addEventListener('scroll', handleScroll);
    return () => container.removeEventListener('scroll', handleScroll);
  }, [location.pathname, containerRef]);

  // Restore scroll position when pathname changes
  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }

    const savedPosition = scrollPositions.get(location.pathname);
    if (savedPosition !== undefined && previousPathRef.current !== location.pathname) {
      // Only restore if the saved position is significantly different
      // This helps prevent small scroll adjustments
      if (Math.abs(savedPosition - container.scrollTop) > 5) {
        container.scrollTop = savedPosition;
      }
    }
  }, [location.pathname, containerRef]);

  // Update previous path
  useEffect(() => {
    previousPathRef.current = location.pathname;
  }, [location.pathname]);

  return null;
}

/** The router that `RouterProvider` created, for code that reads its state outside a render. */
interface FrameworkRouter {
  router: ReturnType<typeof createHashRouter>;
  /** The destination of a navigation that a screen transition is holding back, while it's held. */
  held: { pathname?: string };
}

const RouterContext = createContext<FrameworkRouter | undefined>(undefined);

// Route error boundaries swallow render crashes, so the SDK never sees them
const reportRouteError: ClientOnErrorFunction = (error, { errorInfo }) => {
  if (Sentry.getClient()) {
    Sentry.captureException(error, {
      contexts: { react: { componentStack: errorInfo?.componentStack } },
    });
  }
};

export function RouterProvider({
  routes,
  prefix,
  errorElement,
  recoverFromError,
  children,
}: RouterProviderProps) {
  // Memoize the router to avoid re-creating it on every render
  const frameworkRouter = useMemo<FrameworkRouter>(() => {
    // Ensure prefix has a leading slash and no double+ or trailing slashes
    const normalizedPrefix = `/${prefix?.replace(/\/+/g, '/').replace(/^\/|\/$/g, '')}`;

    // Create a root route that wraps all routes with NavigationStackProvider
    // and any additional children (providers) so they have access to routing
    const rootRoute: RouteObject = {
      element: (
        <FeatureFlagOverridesRouteProvider>
          <NavigationStackProvider>{children}</NavigationStackProvider>
        </FeatureFlagOverridesRouteProvider>
      ),
      hydrateFallbackElement: <></>,
      children: routes.map((route) => ({
        ...route,
        errorElement: route.errorElement || errorElement || <ErrorPage />,
      })),
    };

    return {
      router: createHashRouter([rootRoute], { basename: normalizedPrefix }),
      held: {},
    };
  }, [routes, prefix, errorElement, children]);

  const onError = useCallback<ClientOnErrorFunction>(
    (error, info) => {
      if (!recoverFromError?.(error, info.location)) {
        reportRouteError(error, info);
      }
    },
    [recoverFromError],
  );

  return (
    <RouterContext.Provider value={frameworkRouter}>
      <ReactRouterProvider router={frameworkRouter.router} onError={onError} />
    </RouterContext.Provider>
  );
}

export type NavigateOptions = ReactRouterNavigateOptions;

/**
 * Returns `pathname` in the form `useLocation` gives it, without the router's basename. The
 * basename is `RouterProvider`'s normalised prefix, and every location the router holds starts with
 * it.
 */
function withinBasename(pathname: string, basename = '/'): string {
  return basename === '/' ? pathname : pathname.slice(basename.length) || '/';
}

/**
 * Returns a function that reads the pathname the router is going to: the destination of a
 * navigation that is in progress or held back by a screen transition, or otherwise the router's
 * current pathname. The router's state changes as soon as a navigation starts and as soon as it
 * finishes. `useLocation` only shows either change once React has committed it, which happens in a
 * transition. Without this, code that runs in between, such as a handler for a message from a
 * frame, would treat Admin as still on the page it's leaving. The function returns `undefined`
 * outside `RouterProvider`.
 */
export function useRouterDestination(): () => string | undefined {
  const frameworkRouter = useContext(RouterContext);
  return useCallback(() => {
    if (!frameworkRouter) {
      return undefined;
    }
    const { router, held } = frameworkRouter;
    if (held.pathname !== undefined) {
      return held.pathname;
    }
    const { navigation, location } = router.state;
    const headedFor = navigation.state === 'idle' ? location : navigation.location;
    return withinBasename(headedFor.pathname, router.basename);
  }, [frameworkRouter]);
}

/**
 * Read the current history entry when a message arrives, even if React has
 * not rendered it yet. An in-progress navigation invalidates the entry.
 */
export function useRouterEntry() {
  const frameworkRouter = useContext(RouterContext);
  return useCallback(() => {
    if (!frameworkRouter || frameworkRouter.held.pathname !== undefined) {
      return undefined;
    }
    const { navigation, location } = frameworkRouter.router.state;
    return navigation.state === 'idle' ? location : undefined;
  }, [frameworkRouter]);
}

/**
 * An async action can finish after the publisher has already left the screen.
 * Check the original entry, including hash links that share the default key.
 */
export function useIsCurrentLocation() {
  const frameworkRouter = useContext(RouterContext);
  const { key, pathname, search, hash } = useLocation();
  return useCallback(() => {
    if (!frameworkRouter || frameworkRouter.held.pathname !== undefined) {
      return false;
    }
    const { router } = frameworkRouter;
    const { navigation, location } = router.state;
    return (
      navigation.state === 'idle' &&
      location.key === key &&
      withinBasename(location.pathname, router.basename) === pathname &&
      location.search === search &&
      location.hash === hash
    );
  }, [frameworkRouter, key, pathname, search, hash]);
}

/**
 * Decides whether an in-router navigation to `pathname` (absolute, without the
 * router's basename) runs as a view transition. Apps provide one with
 * ViewTransitionControllerProvider; without one, navigations never transition.
 */
export interface ViewTransitionController {
  shouldTransition: (pathname: string) => boolean;
  /**
   * Runs before a transitioning navigation, which waits for the promise and is
   * dropped when it resolves false or rejects. Returning nothing navigates at once.
   */
  beforeTransition?: (pathname: string) => Promise<boolean> | undefined;
  /** Runs once a transitioning navigation has settled, whether it landed or a blocker held it. */
  afterTransition?: (pathname: string) => void;
  /**
   * Whether a transitioning navigation runs as a browser view transition (the
   * default), or only through `beforeTransition` and `afterTransition`, e.g.
   * where the app animates the live page itself.
   */
  viewTransition?: (pathname: string) => boolean;
}

const ViewTransitionControllerContext = React.createContext<ViewTransitionController>({
  shouldTransition: () => false,
});

export const ViewTransitionControllerProvider = ViewTransitionControllerContext.Provider;

const ABSOLUTE_URL = /^(?:[a-z][a-z\d+.-]*:|\/\/)/i;

/**
 * Runs `navigate` after the controller's `beforeTransition`, when it has one. While it waits,
 * `held` records the navigation's destination.
 */
function navigateAfterTransitionStart(
  controller: ViewTransitionController,
  held: FrameworkRouter['held'] | undefined,
  pathname: string,
  navigate: () => void | Promise<void>,
): void {
  const navigateAndSettle = () => {
    void Promise.resolve(navigate()).finally(() => controller.afterTransition?.(pathname));
  };
  const ready = controller.beforeTransition?.(pathname);
  if (!ready) {
    navigateAndSettle();
    return;
  }
  if (held) {
    held.pathname = pathname;
  }
  void ready
    .catch(() => false)
    .then((proceed) => {
      if (held?.pathname === pathname) {
        held.pathname = undefined;
      }
      if (proceed) {
        navigateAndSettle();
      }
    });
}

export function useNavigate() {
  const navigate = useReactRouterNavigate();
  const controller = useContext(ViewTransitionControllerContext);
  const held = useContext(RouterContext)?.held;
  const routePathname = useResolvedPath('.').pathname;
  const locationPathname = useLocation().pathname;

  // Read at call time so the returned function keeps its identity across navigations
  const pathnameFor = useRef<(to: string, relative?: RelativeRoutingType) => string>((to) => to);
  pathnameFor.current = (to, relative) =>
    resolvePath(to, relative === 'path' ? locationPathname : routePathname).pathname;

  return useCallback(
    (to: string | number, options?: NavigateOptions) => {
      if (typeof to === 'number') {
        navigate(to);
        return;
      }

      const pathname = pathnameFor.current(to, options?.relative);
      if (options?.viewTransition === undefined && controller.shouldTransition(pathname)) {
        navigateAfterTransitionStart(controller, held, pathname, () =>
          navigate(to, {
            ...options,
            viewTransition: controller.viewTransition?.(pathname) ?? true,
          }),
        );
        return;
      }

      navigate(to, options);
    },
    [controller, held, navigate],
  );
}

function isPlainLeftClick(event: React.MouseEvent<HTMLAnchorElement>, target?: string): boolean {
  return (
    event.button === 0 &&
    (!target || target === '_self') &&
    !(event.metaKey || event.altKey || event.ctrlKey || event.shiftKey)
  );
}

/**
 * React Router's Link, which also runs as a view transition when the app's
 * ViewTransitionController asks for one and the caller has not set it.
 */
export const Link = React.forwardRef<HTMLAnchorElement, LinkProps>(function Link(
  { viewTransition, onClick, ...props },
  ref,
) {
  const controller = useContext(ViewTransitionControllerContext);
  const held = useContext(RouterContext)?.held;
  const navigate = useReactRouterNavigate();
  const { pathname } = useResolvedPath(props.to, { relative: props.relative });
  const isAbsoluteUrl = typeof props.to === 'string' && ABSOLUTE_URL.test(props.to);
  const transitions =
    viewTransition ??
    (!isAbsoluteUrl && !props.reloadDocument && controller.shouldTransition(pathname));
  // Unless the caller set it, the controller may run the transition without a view transition
  const browserTransition =
    transitions && (viewTransition ?? controller.viewTransition?.(pathname) ?? true);

  const handleClick = (event: React.MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event);
    if (
      !transitions ||
      viewTransition !== undefined ||
      !controller.beforeTransition ||
      event.defaultPrevented ||
      !isPlainLeftClick(event, props.target)
    ) {
      return;
    }
    // Take the click from React Router's own handler so the navigation can wait
    event.preventDefault();
    const { to, replace, state, preventScrollReset, relative } = props;
    navigateAfterTransitionStart(controller, held, pathname, () =>
      navigate(to, {
        replace,
        state,
        preventScrollReset,
        relative,
        viewTransition: browserTransition,
      }),
    );
  };

  return (
    <ReactRouterLink
      ref={ref}
      {...props}
      viewTransition={browserTransition || undefined}
      onClick={handleClick}
    />
  );
});

export function useRouteHasParams() {
  const params = useParams();
  return params && Object.keys(params).length > 0;
}

interface CustomNavigateProps {
  to: string;
  replace?: boolean;
  state?: unknown;
}

export function Navigate({ to, replace, state }: CustomNavigateProps) {
  return <ReactRouterNavigate replace={replace} state={state} to={to} />;
}
