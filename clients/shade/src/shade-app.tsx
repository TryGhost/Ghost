import clsx from 'clsx';
import React from 'react';
import { type AppOverlay, AppOverlayContext, useOverlayToasts } from '@/lib/app-overlay';
import ShadeProvider from '@/providers/shade-provider';
import type { ControlShape } from '@/providers/shade-context';
import {
  PageChromeProvider,
  useResponsivePageChrome,
} from '@/components/page-templates/large-page-title';
import { useAppSafeAreaLeft } from '@/lib/safe-area';
import { useSafeAreaSlide } from '@/lib/safe-area-slide';
import { cn } from '@/lib/utils';

/**
 * The className is used to scope the styles of the app to the app's namespace.
 * Some components in radixUI/ShadCN need to be wrapped in a div with the className
 * in order to work correctly.
 */
export const SHADE_APP_NAMESPACES = 'shade shade-admin shade-activitypub';

const SAFE_AREA_PADDING = cn(
  'pt-[var(--ghost-safe-area-inset-top,0px)] pr-[var(--ghost-safe-area-inset-right,0px)]',
  'pb-[var(--ghost-safe-area-inset-bottom,0px)] pl-[var(--ghost-safe-area-inset-left,0px)]',
);

export interface ShadeAppProps extends React.HTMLProps<HTMLDivElement> {
  darkMode: boolean;
  controlShape?: ControlShape;
  /**
   * Admin's `admin7Design` Labs flag. Admin passes the flag's value; isolated Shade
   * previews and standalone apps default to the Admin 7 design. Removed with the flag.
   */
  admin7Design?: boolean;
  /** Temporary Admin mobile-hardening flag. Standalone surfaces stay off by default. */
  admin7Mobile?: boolean;
  /** In a Ghost app, where dialogs and sheets render. Pass the app SDK's `ghost.overlay`. */
  overlay?: AppOverlay;
}

const ShadeApp: React.FC<ShadeAppProps> = ({
  darkMode,
  controlShape,
  admin7Design = true,
  admin7Mobile = false,
  overlay,
  className,
  children,
  ...props
}) => {
  const root = React.useRef<HTMLDivElement>(null);
  const safeAreaLeft = useAppSafeAreaLeft();
  const responsive = admin7Design && (safeAreaLeft ?? 0) > 0;
  const pageChrome = useResponsivePageChrome(root, responsive);
  useSafeAreaSlide(root);
  // Last, so a className's own padding wins. Outside an app there's no padding to merge, and
  // `clsx` leaves Admin's `className` as written.
  const appClassName =
    safeAreaLeft !== undefined
      ? cn(
          'shade',
          SAFE_AREA_PADDING,

          className,
        )
      : clsx('shade', className);
  const toasts = useOverlayToasts(overlay);

  return (
    <div
      ref={root}
      className={appClassName}
      {...props}
      data-admin7-design={admin7Design}
      data-admin7-mobile={admin7Mobile}
      data-responsive-page={responsive ? 'app' : undefined}
    >
      <ShadeProvider
        admin7Design={admin7Design}
        admin7Mobile={admin7Mobile}
        controlShape={controlShape}
        darkMode={darkMode}
        toasterContainer={toasts.toasterContainer}
      >
        <AppOverlayContext.Provider value={toasts.overlay}>
          <PageChromeProvider value={pageChrome}>{children}</PageChromeProvider>
        </AppOverlayContext.Provider>
      </ShadeProvider>
    </div>
  );
};

export default ShadeApp;
