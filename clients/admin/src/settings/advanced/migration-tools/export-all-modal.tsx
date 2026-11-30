import React, { useEffect, useRef, useState } from 'react';
import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Link,
  LoadingIndicator,
} from '@tryghost/shade/components';
import { LucideIcon } from '@tryghost/shade/utils';
import {
  downloadSiteExport,
  useRequestExport,
  type SiteExportComponent,
} from '@tryghost/admin-x-framework/api/exports';
import { useCurrentUser } from '@tryghost/admin-x-framework/api/current-user';
import { isOwnerUser } from '@tryghost/admin-x-framework/api/users';
import { useHandleError } from '@tryghost/admin-x-framework/hooks';

export type ExportMode = 'sync' | 'async';

type ExportComponentKey = 'content' | 'members' | 'analytics' | 'themes' | 'routes' | 'media';

/**
 * An emailed export always goes to the site owner, whoever requests it. The
 * copy says "you" to the owner and names the owner to everyone else.
 */
type ExportRecipient = 'you' | 'siteOwner';

type ExportComponent = {
  key: ExportComponentKey;
  label: string;
  description: string | Record<ExportRecipient, string>;
  defaultChecked: boolean;
  asyncOnly?: boolean;
};

const EXPORT_COMPONENTS: ExportComponent[] = [
  {
    key: 'content',
    label: 'Content & settings',
    description: 'Posts, pages, tags, tiers and settings (JSON)',
    defaultChecked: true,
  },
  {
    key: 'members',
    label: 'Members',
    description: 'All members with labels and subscription status (CSV)',
    defaultChecked: true,
  },
  {
    key: 'analytics',
    label: 'Post analytics',
    description: 'Sends, opens, clicks and conversions per post (CSV)',
    defaultChecked: true,
  },
  {
    key: 'themes',
    label: 'Themes',
    description: 'All installed themes, including custom code',
    defaultChecked: true,
  },
  {
    key: 'routes',
    label: 'Redirects & routes',
    description: 'routes.yaml and redirects configuration',
    defaultChecked: true,
  },
  {
    key: 'media',
    label: 'Media files',
    description: {
      you: 'All images, video and audio files. Exports with media are prepared in the background and emailed to you as a download link.',
      siteOwner:
        'All images, video and audio files. Exports with media are prepared in the background and emailed to the site owner as a download link.',
    },
    defaultChecked: false,
    asyncOnly: true,
  },
];

const EMAILED_EXPORT_COPY: Record<ExportRecipient, { submit: string; confirmation: string }> = {
  you: {
    submit: 'Email me the export',
    confirmation:
      'A link to download your data will be emailed to you once the export is complete. The link will be valid for 7 days. You can now close this window.',
  },
  siteOwner: {
    submit: 'Email export to site owner',
    confirmation:
      'A link to download the data will be emailed to the site owner once the export is complete. The link will be valid for 7 days. You can now close this window.',
  },
};

type ExportPhase = 'select' | 'confirmed' | 'preparing' | 'done';

const ExportAllModal: React.FC<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: ExportMode;
}> = ({ open, onOpenChange, mode }) => {
  const { mutateAsync: requestExport, isPending: isRequestingExport } = useRequestExport();
  const handleError = useHandleError();
  const { data: currentUser } = useCurrentUser();
  // Naming the owner is true for every requester, so it is the fallback too
  const recipient: ExportRecipient = currentUser && isOwnerUser(currentUser) ? 'you' : 'siteOwner';
  const [phase, setPhase] = useState<ExportPhase>('select');
  const [selected, setSelected] = useState<Record<ExportComponentKey, boolean>>(() => {
    const initial = {} as Record<ExportComponentKey, boolean>;
    EXPORT_COMPONENTS.forEach((component) => {
      initial[component.key] = component.defaultChecked;
    });
    return initial;
  });
  const resetTimerRef = useRef<ReturnType<typeof setTimeout>>();
  const abortRef = useRef<AbortController>();

  const visibleComponents = EXPORT_COMPONENTS.filter(
    (component) => mode === 'async' || !component.asyncOnly,
  );
  const noneSelected = visibleComponents.every((component) => !selected[component.key]);
  const isAsyncExport = mode === 'async' && selected.media;

  const handleOpenChange = (next: boolean) => {
    // The export request is not idempotent: closing mid-flight would
    // detach the pending promise and let it flip a later session's phase.
    if (!next && isRequestingExport) {
      return;
    }
    onOpenChange(next);
    if (next) {
      clearTimeout(resetTimerRef.current);
      setPhase('select');
      return;
    }
    abortRef.current?.abort();
    clearTimeout(resetTimerRef.current);
    // Reset for the next open, after the close animation
    resetTimerRef.current = setTimeout(() => setPhase('select'), 200);
  };

  const startExport = async () => {
    if (isAsyncExport) {
      try {
        const components = Object.fromEntries(
          visibleComponents.map((component) => [component.key, selected[component.key]]),
        );
        await requestExport({ components });
        setPhase('confirmed');
      } catch (e) {
        // An older backend without the endpoint 404s into the same path
        handleError(e);
      }
      return;
    }

    const components = visibleComponents
      .filter((component) => selected[component.key] && component.key !== 'media')
      .map((component) => component.key as SiteExportComponent);

    const controller = new AbortController();
    abortRef.current = controller;
    setPhase('preparing');

    try {
      await downloadSiteExport(components, { signal: controller.signal });
      // The functional updates guard against a stale transition after
      // the dialog was closed and reset meanwhile
      setPhase((current) => (current === 'preparing' ? 'done' : current));
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        return;
      }
      handleError(error);
      setPhase((current) => (current === 'preparing' ? 'select' : current));
    }
  };

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      clearTimeout(resetTimerRef.current);
    };
  }, []);

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-h-[85vh] max-w-md overflow-y-auto">
        {phase === 'select' && (
          <>
            <DialogHeader>
              <DialogTitle>Export data</DialogTitle>
              <DialogDescription>
                {mode === 'async' ? (
                  'Choose what to include in your export.'
                ) : (
                  <>
                    Your export will be downloaded as a single zip file. Images, videos and files
                    are not included.{' '}
                    <Link
                      className="whitespace-nowrap"
                      href="https://docs.ghost.org/migration/ghost#images"
                      external
                    >
                      Learn more
                    </Link>
                  </>
                )}
              </DialogDescription>
            </DialogHeader>
            <div className="flex flex-col gap-1 py-1">
              {visibleComponents.map((component) => (
                <label
                  key={component.key}
                  className="flex cursor-pointer items-start gap-3 rounded-md px-2 py-1.5 hover:bg-muted/60"
                  htmlFor={`export-${component.key}`}
                >
                  <Checkbox
                    checked={selected[component.key]}
                    className="mt-0.5"
                    disabled={isRequestingExport}
                    id={`export-${component.key}`}
                    onCheckedChange={(checked) =>
                      setSelected((current) => ({ ...current, [component.key]: checked === true }))
                    }
                  />
                  <span className="flex flex-col">
                    <span className="text-sm font-medium text-foreground">{component.label}</span>
                    <span className="text-xs text-muted-foreground">
                      {typeof component.description === 'string'
                        ? component.description
                        : component.description[recipient]}
                    </span>
                  </span>
                </label>
              ))}
            </div>
            <DialogFooter className="gap-2 sm:justify-end">
              <Button
                disabled={isRequestingExport}
                variant="outline"
                onClick={() => handleOpenChange(false)}
              >
                Cancel
              </Button>
              <Button
                disabled={noneSelected || isRequestingExport}
                onClick={() => void startExport()}
              >
                {isAsyncExport ? (
                  <>
                    <LucideIcon.Mail /> {EMAILED_EXPORT_COPY[recipient].submit}
                  </>
                ) : (
                  <>
                    <LucideIcon.Download /> Download export
                  </>
                )}
              </Button>
            </DialogFooter>
          </>
        )}

        {phase === 'confirmed' && (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <LucideIcon.CircleCheck className="size-5 text-green-600" /> Exporting data&hellip;
              </DialogTitle>
            </DialogHeader>
            <DialogDescription>{EMAILED_EXPORT_COPY[recipient].confirmation}</DialogDescription>
            <DialogFooter className="sm:justify-end">
              <Button onClick={() => handleOpenChange(false)}>Close</Button>
            </DialogFooter>
          </>
        )}

        {phase === 'preparing' && (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <LoadingIndicator size="sm" /> Preparing your export&hellip;
              </DialogTitle>
            </DialogHeader>
            <DialogDescription>
              Your download will start automatically when it&rsquo;s ready. Keep this window open.
            </DialogDescription>
            <DialogFooter className="sm:justify-end">
              <Button variant="outline" onClick={() => handleOpenChange(false)}>
                Cancel
              </Button>
            </DialogFooter>
          </>
        )}

        {phase === 'done' && (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <LucideIcon.CircleCheck className="size-5 text-green-600" /> Export complete
              </DialogTitle>
            </DialogHeader>
            <DialogDescription>Your export has been downloaded as a zip file.</DialogDescription>
            <DialogFooter className="sm:justify-end">
              <Button onClick={() => handleOpenChange(false)}>Close</Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
};

export default ExportAllModal;
