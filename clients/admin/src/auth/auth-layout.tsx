import { type ReactNode, useLayoutEffect } from 'react';
import { useBrowseSite } from '@tryghost/admin-x-framework/api/site';
import { Button, LoadingIndicator } from '@tryghost/shade/components';
import { Stack } from '@tryghost/shade/primitives';
import { cn } from '@tryghost/shade/utils';
import './auth-layout.css';

const GHOST_ORB = 'https://static.ghost.org/v4.0.0/images/ghost-orb-2.png';

/**
 * Settings are unreadable before sign in, so the site's accent colour comes
 * from the public site payload. Shade's `ghostaccent` token resolves
 * `--accent-color` on :root, so it has to be published there.
 */
function useSiteAccentColor() {
  const { data } = useBrowseSite({ defaultErrorHandler: false });
  const accentColor = data?.site.accent_color;

  useLayoutEffect(() => {
    if (!accentColor) {
      return;
    }

    const { style } = document.documentElement;
    const previous = style.getPropertyValue('--accent-color');
    style.setProperty('--accent-color', accentColor);

    return () => {
      if (previous) {
        style.setProperty('--accent-color', previous);
      } else {
        style.removeProperty('--accent-color');
      }
    };
  }, [accentColor]);
}

/** Full-page frame for the auth screens, with larger controls than the rest of Admin. */
export function AuthLayout({ children }: { children: ReactNode }) {
  useSiteAccentColor();

  return (
    <div className="auth-layout flex min-h-screen w-full flex-col items-center overflow-y-auto bg-sidebar px-6 [--control-height:var(--control-height-lg)] [&_input]:text-control-lg">
      <Stack className="my-auto w-full max-w-[400px] py-12" gap="xl">
        {children}
      </Stack>
    </div>
  );
}

export function AuthHeader({ title, children }: { title: ReactNode; children?: ReactNode }) {
  const { data } = useBrowseSite({ defaultErrorHandler: false });

  return (
    <header className="mb-4 flex flex-col items-center gap-5 text-center">
      <img alt="" className="size-15 rounded-sm" src={data?.site.icon || GHOST_ORB} />
      <h1 className="text-4xl leading-tight font-bold tracking-tighter text-foreground">{title}</h1>
      {children}
    </header>
  );
}

/** The line under a form that carries its error, or a confirmation. */
export function FlowMessage({ error, children }: { error?: boolean; children?: ReactNode }) {
  return (
    <p
      className={cn(
        'min-h-5 text-center text-base',
        error ? 'text-destructive' : 'text-muted-foreground',
      )}
    >
      {children}&nbsp;
    </p>
  );
}

export type SubmitState = 'idle' | 'running' | 'failed';

/**
 * The form's submit button: a spinner while the request runs (kept through a
 * successful submit until the page reloads), and "Retry" after a failure.
 * `accent` buttons use the site accent colour and turn red on failure.
 */
export function SubmitButton({
  state,
  label,
  runningLabel,
  accent = false,
  showRetry = true,
  disabled = false,
}: {
  state: SubmitState;
  disabled?: boolean;
  label: string;
  runningLabel?: string;
  accent?: boolean;
  showRetry?: boolean;
}) {
  const failed = showRetry && state === 'failed';

  return (
    <Button
      className={cn(
        'mt-4 h-(--control-height) w-full',
        accent && !failed && 'bg-ghostaccent text-primary-foreground hover:bg-ghostaccent/90',
      )}
      disabled={disabled || state === 'running'}
      size="lg"
      type="submit"
      variant={failed && accent ? 'destructive' : 'default'}
    >
      {state === 'running' ? (
        <>
          <LoadingIndicator color="light" size="sm" />
          {runningLabel ?? <span className="sr-only">{label}</span>}
        </>
      ) : failed ? (
        'Retry'
      ) : (
        label
      )}
    </Button>
  );
}
