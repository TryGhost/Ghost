import React, { useEffect, useRef, useState } from 'react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@tryghost/shade/components';
import { LucideIcon } from '@tryghost/shade/utils';
import { buildGiftLinkUrl } from '@/posts/analytics/utils/gift-link';
import { trackEvent } from '@tryghost/admin-x-framework';
import { useCreateGiftLink, useEnsureGiftLink } from '@tryghost/admin-x-framework/api/gift-links';
import { useHandleError } from '@tryghost/admin-x-framework/hooks';

// EXPLORATION ONLY — never merge (see src/shaping/README.md).
//
// The gift link's actions, out of its dialog (posts/analytics/modals/
// gift-link-modal.tsx) and into Overview's "Gift this post" section
// (sidebar.tsx): "Copy gift link", and a ⋯ menu with Reset link. The same
// API calls and events as the dialog: copying ensures (creates or gets) the
// link first when the post has none yet; resetting mints a new one after
// the dialog's own confirmation.

const SOURCE = 'gift-link-card';

// "Copy gift link", a link-style button; "Copied" for 2 seconds after
export const CopyGiftLink: React.FC<{
  postId: string;
  postUrl?: string;
  token?: string;
  visibility?: string;
}> = ({ postId, postUrl, token, visibility }) => {
  const { mutateAsync: ensureGiftLink } = useEnsureGiftLink();
  const handleError = useHandleError();
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();

  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = async () => {
    try {
      // No active link yet: make one, as the dialog does when it opens
      const linkToken = token ?? (await ensureGiftLink({ id: postId })).gift_links[0]?.token;
      const url = buildGiftLinkUrl(postUrl, linkToken);
      if (!url) {
        return;
      }
      await navigator.clipboard.writeText(url);
      trackEvent('Gift Link Copied', {
        postType: 'post',
        visibility: visibility ?? '',
        source: SOURCE,
      });
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 2000);
    } catch (e) {
      handleError(e);
    }
  };

  return (
    <button
      className="inline-flex cursor-pointer items-center gap-1.5 self-start text-md hover:underline"
      data-testid="copy-gift-link"
      type="button"
      onClick={() => void copy()}
    >
      {copied ? 'Copied' : 'Copy link'}
      {copied ? (
        <LucideIcon.Check className="shrink-0 text-muted-foreground" size={14} />
      ) : (
        <LucideIcon.Copy className="shrink-0 text-muted-foreground" size={14} />
      )}
    </button>
  );
};

// The ⋯ menu beside the section's title: Reset link, then the dialog's
// confirmation ("Anyone with the current link will lose access")
export const GiftLinkMenu: React.FC<{ postId: string; visibility?: string }> = ({
  postId,
  visibility,
}) => {
  const { mutateAsync: createGiftLink } = useCreateGiftLink();
  const handleError = useHandleError();
  const [confirming, setConfirming] = useState(false);
  const [resetting, setResetting] = useState(false);

  const reset = async () => {
    setResetting(true);
    try {
      await createGiftLink({ id: postId });
      trackEvent('Gift Link Reset', {
        postType: 'post',
        visibility: visibility ?? '',
        source: SOURCE,
      });
      setConfirming(false);
    } catch (e) {
      handleError(e);
    } finally {
      setResetting(false);
    }
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            aria-label="Gift link actions"
            className="-mr-2 text-muted-foreground hover:bg-transparent hover:text-foreground"
            size="icon"
            type="button"
            variant="ghost"
          >
            <LucideIcon.Ellipsis />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem
            className="text-destructive focus:text-destructive"
            data-testid="reset-gift-link"
            onClick={() => setConfirming(true)}
          >
            <LucideIcon.RotateCcw />
            Reset link
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Reset gift link</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to reset this link? Anyone with the current link will lose
              access to this post.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={resetting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              data-testid="confirm-reset-gift-link"
              disabled={resetting}
              onClick={(event) => {
                // Stay open until the reset finishes
                event.preventDefault();
                void reset();
              }}
            >
              {resetting ? 'Resetting' : 'Reset link'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
};
