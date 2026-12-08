import EmailEditor from './email-editor';
import EmailPreviewFrame from './preview-frame';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import TestEmailDropdown from './test-email-dropdown';
import {
  Button,
  Dialog,
  DialogContent,
  DialogTitle,
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
  Popover,
  PopoverTrigger,
  ToggleGroup,
  ToggleGroupItem,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@tryghost/shade/components';
import { LucideIcon, cn } from '@tryghost/shade/utils';
import { Inline, Stack } from '@tryghost/shade/primitives';
import { type EmailDraft, getEmailValidationErrors } from './validation';
import { useBrowseAutomatedEmails } from '@tryghost/admin-x-framework/api/automated-emails';
import { useEmailPreview } from './use-email-preview';
import { useEmailSenderDetails } from './use-sender-details';
import { useExpandFromCard } from './use-expand-from-card';
import { usePreviewAutomationEmail } from '@tryghost/admin-x-framework/api/automations';
import type { EmailModalMode } from '@/automations/components/types';

interface EmailPreviewModalContentProps {
  title: React.ReactNode;
  headerActions?: React.ReactNode;
  headerBelow?: React.ReactNode;
  children: React.ReactNode;
  isEditMode?: boolean;
}

// The panel doesn't clip, so Koenig's + button can sit outside its left edge.
const EmailPreviewModalContent = React.forwardRef<HTMLDivElement, EmailPreviewModalContentProps>(
  ({ title, headerActions, headerBelow, children, isEditMode = false }, ref) => (
    <div
      ref={ref}
      className={cn(
        'relative mx-auto flex size-full min-h-0 flex-col gap-0 border-border-default p-0 min-[768px]:max-w-[664px] min-[768px]:rounded-xl min-[768px]:border min-[768px]:shadow-sm',
        isEditMode ? 'bg-surface-elevated' : 'bg-muted',
      )}
    >
      <div className="sticky top-0 grid shrink-0 grid-cols-[1fr_auto] items-center bg-surface-elevated px-[max(32px,50%-300px)] py-8 min-[768px]:rounded-t-xl">
        <h3 className="min-w-0 pr-4 text-md font-medium in-data-[admin7-design=true]:font-title">
          {title}
        </h3>
        <Inline gap="sm">{headerActions}</Inline>
        {headerBelow && <div className="col-span-2 mt-6">{headerBelow}</div>}
      </div>
      <div className="-ml-[72px] flex min-h-0 grow [scrollbar-gutter:stable] flex-col overflow-y-auto pr-[max(0px,50%-332px)] pl-[max(72px,50%-260px)]">
        {children}
      </div>
    </div>
  ),
);
EmailPreviewModalContent.displayName = 'EmailPreviewModalContent';

interface EmailPreviewEmailHeaderProps {
  children: React.ReactNode;
  className?: string;
}

const EmailPreviewEmailHeader: React.FC<EmailPreviewEmailHeaderProps> = ({
  children,
  className,
}) => (
  <div
    className={cn(
      'relative isolate z-20 mx-auto w-full max-w-[600px] rounded-t-lg border border-b-0 border-border-default bg-surface-elevated px-6 py-4 transition-[max-width,padding] duration-300 ease-out motion-reduce:transition-none',
      className,
    )}
  >
    {children}
  </div>
);

interface EmailPreviewBodyProps {
  children: React.ReactNode;
  className?: string;
}

const EmailPreviewBody: React.FC<EmailPreviewBodyProps> = ({ children, className }) => (
  <div
    className={cn(
      'mx-auto flex w-full max-w-[600px] grow rounded-b-lg transition-[max-width,height,padding] duration-300 ease-out motion-reduce:transition-none',
      className,
    )}
  >
    {children}
  </div>
);

const HeaderTooltip: React.FC<{ label: string; children: React.ReactElement }> = ({
  label,
  children,
}) => (
  <Tooltip>
    <TooltipTrigger asChild>{children}</TooltipTrigger>
    <TooltipContent>{label}</TooltipContent>
  </Tooltip>
);

export interface EmailContentModalProps {
  automationId: string;
  emailDraft: EmailDraft;
  initialMode?: EmailModalMode;
  // Returns the email card used to animate the editor open and closed.
  getEmailCardElement: () => HTMLElement | null;
  onClose: () => void;
  // Called when the close animation starts; onClose runs when it ends.
  onCloseStart?: () => void;
  // Applies edits to the automation draft as they're made. The automation's own
  // Save / Publish changes persists them.
  onChange: (emailDraft: EmailDraft) => void;
}

// Koenig popups (link input, emoji picker, card settings) handle Escape
// themselves — the dialog shouldn't also act on it.
const isKoenigPortalFocused = () => {
  const activeElement = document.activeElement;
  return activeElement instanceof HTMLElement && activeElement.closest('[data-kg-portal]') !== null;
};

const EmailContentModal: React.FC<EmailContentModalProps> = ({
  automationId,
  initialMode = 'edit',
  emailDraft,
  getEmailCardElement,
  onClose,
  onCloseStart,
  onChange,
}) => {
  const { panelRef, close: closeIntoCard } = useExpandFromCard(getEmailCardElement);
  const subjectRef = useRef<HTMLInputElement>(null);
  const closeEditor = useCallback(() => {
    onCloseStart?.();
    closeIntoCard(onClose);
  }, [closeIntoCard, onClose, onCloseStart]);
  const { mutateAsync: previewAutomationEmail } = usePreviewAutomationEmail();
  const { data: automatedEmailsData } = useBrowseAutomatedEmails();
  const [showTestDropdown, setShowTestDropdown] = useState(false);
  const [mode, setMode] = useState<EmailModalMode>(automationId ? initialMode : 'edit');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const hasEnteredInitialPreview = useRef(false);
  const editorColumnRef = useRef<HTMLDivElement>(null);
  const automatedEmails = automatedEmailsData?.automated_emails || [];
  const { resolvedSenderName, resolvedSenderEmail, resolvedReplyToEmail, hasDistinctReplyTo } =
    useEmailSenderDetails(automatedEmails);

  // Completeness is only enforced when publishing the automation or sending a test email.
  const validateForTest = useCallback((): boolean => {
    const newErrors = getEmailValidationErrors(emailDraft);
    setErrors(newErrors);
    return Object.values(newErrors).every((error) => !error);
  }, [emailDraft]);
  const { previewFrameState, enterPreview, exitPreview } = useEmailPreview({
    automationId,
    previewAutomationEmail,
    setErrors,
  });

  useEffect(() => {
    if (!automationId || initialMode !== 'preview' || hasEnteredInitialPreview.current) {
      return;
    }
    hasEnteredInitialPreview.current = true;
    void enterPreview(emailDraft);
  }, [automationId, enterPreview, emailDraft, initialMode]);

  const [dialogContentNode, setDialogContentNode] = useState<HTMLDivElement | null>(null);

  // The dialog is non-modal so Radix's focus trap can't fight Koenig's
  // body-level portals (link input, toolbar, emoji picker), which means
  // nothing stops focus from reaching the admin UI behind the editor. Make
  // everything else inert while the editor is open — unfocusable,
  // unclickable, and hidden from screen readers — except the automation
  // header. Koenig portals and stacked dialogs mount after this runs, so
  // they stay interactive.
  useEffect(() => {
    const dialogPortalWrapper = dialogContentNode?.closest('body > *');
    if (!dialogPortalWrapper) {
      return;
    }

    const madeInert: HTMLElement[] = [];
    const editorRoot = document.querySelector<HTMLElement>('[data-testid="automation-editor"]');
    for (const el of document.body.children) {
      if (
        el !== dialogPortalWrapper &&
        el instanceof HTMLElement &&
        !el.inert &&
        !(editorRoot && el.contains(editorRoot))
      ) {
        el.inert = true;
        madeInert.push(el);
      }
    }
    for (const el of editorRoot?.children ?? []) {
      if (el instanceof HTMLElement && el.tagName !== 'HEADER' && !el.inert) {
        el.inert = true;
        madeInert.push(el);
      }
    }

    return () => {
      madeInert.forEach((el) => {
        el.inert = false;
      });
    };
  }, [dialogContentNode]);

  const handleModeChange = useCallback(
    (nextMode: EmailModalMode) => {
      if (nextMode === 'preview' && !automationId) {
        return;
      }
      setMode(nextMode);

      if (nextMode === 'preview') {
        void enterPreview(emailDraft);
      } else {
        setShowTestDropdown(false);
        exitPreview();
      }
    },
    [automationId, enterPreview, exitPreview, emailDraft],
  );

  const subjectField = (
    <div>
      <InputGroup>
        <InputGroupAddon>
          <InputGroupText>Subject</InputGroupText>
        </InputGroupAddon>
        <InputGroupInput
          ref={subjectRef}
          aria-describedby={errors.subject ? 'email-subject-error' : undefined}
          aria-invalid={Boolean(errors.subject)}
          aria-label="Subject line"
          data-testid="email-editor-subject"
          value={emailDraft.subject}
          onChange={(e) => {
            const subject = e.target.value;
            setErrors(({ subject: _cleared, ...rest }) => rest);
            onChange({ ...emailDraft, subject });
          }}
          onKeyDown={(event) => {
            // Tab moves into the body, as from a post's title.
            if (event.key !== 'Tab' || event.shiftKey) {
              return;
            }
            const editable = editorColumnRef.current?.querySelector<HTMLElement>(
              '[contenteditable="true"]',
            );
            if (!editable) {
              return;
            }
            event.preventDefault();
            editable.focus();
            const range = document.createRange();
            range.selectNodeContents(editable);
            range.collapse(true);
            window.getSelection()?.removeAllRanges();
            window.getSelection()?.addRange(range);
          }}
        />
      </InputGroup>
      {errors.subject && (
        <span className="mt-2 block text-xs text-destructive" id="email-subject-error">
          {errors.subject}
        </span>
      )}
    </div>
  );

  return (
    <Dialog
      modal={false}
      open
      onOpenChange={(next) => {
        if (!next) {
          closeEditor();
        }
      }}
    >
      {/* Starts below the automation header (h-14), which stays usable. */}
      <DialogContent
        ref={setDialogContentNode}
        aria-describedby={undefined}
        className="top-14 left-0 h-[calc(100dvh-56px)] w-full max-w-full translate-0 grid-rows-[1fr] gap-0 rounded-none border-0 bg-transparent p-0 shadow-none outline-hidden data-[state=open]:animate-none sm:rounded-none min-[768px]:p-6"
        data-sentry-mask="true"
        onClick={(event) => {
          // A click on the canvas around the panel minimizes the editor.
          if (event.target === event.currentTarget) {
            closeEditor();
          }
        }}
        onEscapeKeyDown={(event) => {
          if (isKoenigPortalFocused()) {
            // prevent Radix dismissing the dialog but let the
            // event through so Koenig can close its popup
            event.preventDefault();
            return;
          }

          event.preventDefault();
          event.stopPropagation();
          closeEditor();
        }}
        onInteractOutside={(event) => {
          // Never auto-dismiss on pointer/focus outside. Without this, a non-modal
          // dialog dismisses when Tab lands focus on anything outside it (e.g. Radix's
          // focus-guard spans, or the automation header).
          event.preventDefault();
        }}
        onOpenAutoFocus={(event) => {
          const subject = subjectRef.current;
          if (subject) {
            event.preventDefault();
            subject.focus({ preventScroll: true });
            subject.setSelectionRange(subject.value.length, subject.value.length);
          } else if (event.currentTarget instanceof HTMLElement) {
            // Focus the dialog in Preview without opening a header tooltip.
            event.preventDefault();
            event.currentTarget.focus({ preventScroll: true });
          }
        }}
      >
        <DialogTitle className="sr-only">Edit email</DialogTitle>
        <EmailPreviewModalContent
          ref={panelRef}
          headerActions={
            <TooltipProvider delayDuration={150}>
              <ToggleGroup
                aria-label="Editor view"
                data-testid="email-mode-toggle"
                type="single"
                value={mode}
                onValueChange={(nextMode) =>
                  nextMode && handleModeChange(nextMode as EmailModalMode)
                }
              >
                <HeaderTooltip label="Content">
                  {/* The tooltip wraps the item, whose own data-state it would otherwise replace. */}
                  <span className="inline-flex">
                    <ToggleGroupItem
                      aria-label="Content"
                      data-testid="email-mode-edit"
                      value="edit"
                    >
                      <LucideIcon.PenLine className="size-3.5!" />
                    </ToggleGroupItem>
                  </span>
                </HeaderTooltip>
                <HeaderTooltip
                  label={automationId ? 'Preview' : 'Save automation to preview or send a test'}
                >
                  <span className="inline-flex">
                    <ToggleGroupItem
                      aria-label="Preview"
                      data-testid="email-mode-preview"
                      disabled={!automationId}
                      value="preview"
                    >
                      <LucideIcon.Eye className="size-3.5!" />
                    </ToggleGroupItem>
                  </span>
                </HeaderTooltip>
              </ToggleGroup>
              <HeaderTooltip label="Minimize">
                <Button
                  aria-label="Minimize editor"
                  size="icon"
                  variant="ghost"
                  onClick={closeEditor}
                >
                  <LucideIcon.Minimize2 />
                </Button>
              </HeaderTooltip>
            </TooltipProvider>
          }
          headerBelow={mode === 'edit' ? subjectField : undefined}
          isEditMode={mode === 'edit'}
          title={
            <span className="flex min-w-0 items-center gap-3">
              <span
                aria-hidden="true"
                className="shrink-0 rounded-md bg-muted p-2.5 text-foreground"
              >
                <LucideIcon.Mail className="size-4" />
              </span>
              <span className="truncate">Edit email</span>
            </span>
          }
        >
          {/* pt-1 fits Koenig's + button, which sits 4px above the first line. */}
          <div
            className={cn(
              'flex grow flex-col items-center',
              mode === 'edit' ? 'px-8 pt-1 pb-8' : 'p-8',
            )}
          >
            {mode === 'preview' && (
              <EmailPreviewEmailHeader className="border-x-0 border-t-0 border-b">
                <Stack gap="none">
                  <div className="flex items-center">
                    <div className="w-20 shrink-0 text-sm font-semibold">From:</div>
                    <div className="min-w-0 grow pr-4 text-sm">
                      <span className="flex gap-1 truncate whitespace-nowrap">
                        <span>{resolvedSenderName}</span>
                        <span className="text-muted-foreground">{`<${resolvedSenderEmail}>`}</span>
                      </span>
                    </div>
                    <Popover open={showTestDropdown} onOpenChange={setShowTestDropdown}>
                      <PopoverTrigger asChild>
                        <Button variant="outline">
                          <LucideIcon.Send className="size-4" />
                          Test
                        </Button>
                      </PopoverTrigger>
                      {showTestDropdown && (
                        <TestEmailDropdown
                          automationId={automationId}
                          lexical={emailDraft.lexical}
                          subject={emailDraft.subject}
                          validateForm={validateForTest}
                        />
                      )}
                    </Popover>
                  </div>
                  {hasDistinctReplyTo && (
                    <Inline className="py-1.5" gap="none">
                      <div className="w-20 shrink-0 text-sm font-semibold">Reply-to:</div>
                      <div className="grow text-sm text-muted-foreground">
                        {resolvedReplyToEmail}
                      </div>
                    </Inline>
                  )}
                  <Inline align="start" className="py-1.5" gap="none">
                    <div className="w-20 shrink-0 text-sm font-semibold">Subject:</div>
                    <div className="grow">
                      <span
                        className={cn(
                          'block truncate text-sm',
                          !emailDraft.subject.trim() && 'text-muted-foreground',
                        )}
                        data-testid="email-preview-subject"
                      >
                        {emailDraft.subject.trim() || 'No subject'}
                      </span>
                      {errors.subject && (
                        <span className="mt-2 block text-xs text-destructive">
                          {errors.subject}
                        </span>
                      )}
                    </div>
                  </Inline>
                </Stack>
              </EmailPreviewEmailHeader>
            )}
            <EmailPreviewBody
              className={cn(
                mode === 'preview' && 'bg-surface-elevated shadow-sm',
                mode === 'edit' && 'rounded-lg',
                mode === 'edit' && errors.lexical && 'border border-destructive',
              )}
            >
              <div
                ref={editorColumnRef}
                className={cn(
                  // Keep the add-card button in the panel's gutter until there is room outside.
                  'mx-auto w-full max-w-[600px] [&_[data-kg-plus-button]]:right-[calc(100%+4px)]! [&_[data-kg-plus-button]]:left-auto! min-[768px]:[&_[data-kg-plus-button]]:right-[calc(100%+min(25vw-151px,56px))]! [&_[data-kg-plus-button]>button]:bg-surface-elevated',
                  mode === 'preview' && 'hidden',
                )}
                data-testid="email-editor"
              >
                {/* Bottom room so the last line and its + menu can scroll into view. */}
                <EmailEditor
                  className="automation-email-editor pb-[30vh]"
                  initialLexical={emailDraft.lexical}
                  placeholder="Begin writing your email..."
                  onChange={(lexical) => onChange({ ...emailDraft, lexical })}
                />
              </div>
              {mode === 'preview' && <EmailPreviewFrame previewState={previewFrameState} />}
            </EmailPreviewBody>
            {mode === 'edit' && errors.lexical && (
              <span className="mt-2 block max-w-[740px] text-xs text-destructive">
                {errors.lexical}
              </span>
            )}
          </div>
        </EmailPreviewModalContent>
      </DialogContent>
    </Dialog>
  );
};

export default EmailContentModal;
