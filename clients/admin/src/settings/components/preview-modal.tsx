import React, { useEffect } from 'react';

import {
  Box,
  Inline,
  Text,
  type TextElement,
  type TextLeading,
  type TextSize,
} from '@tryghost/shade/primitives';
import {
  Button,
  type ButtonProps,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@tryghost/shade/components';
import {
  DirtyConfirmDialog,
  PageHeader,
  SettingsModal,
  type SettingsModalSize,
  useDirtyConfirmation,
} from '@tryghost/shade/patterns';
import { LucideIcon, cn, useGlobalDirtyState } from '@tryghost/shade/utils';

type HeadingLevel = 1 | 2 | 3 | 4 | 5 | 6;

const headingSizes: Record<HeadingLevel, TextSize> = {
  1: '3xl',
  2: '2xl',
  3: 'xl',
  4: 'lg',
  5: 'md',
  6: 'md',
};

const headingClasses: Record<HeadingLevel, string> = {
  1: 'text-4xl',
  2: 'md:text-3xl',
  3: 'md:text-2xl',
  4: 'md:text-xl',
  5: 'md:text-lg',
  6: 'text-base',
};

const headingLeading: Record<HeadingLevel, TextLeading> = {
  1: 'supertight',
  2: 'heading',
  3: 'heading',
  4: 'heading',
  5: 'supertight',
  6: 'body',
};

/**
 * Consumer-controlled shell for the settings preview dialogs (design, portal,
 * newsletters, offers). New modal flows should use Shade compositions directly.
 */
export interface PreviewModalProps {
  testId?: string;
  title?: string;
  titleHeadingLevel?: HeadingLevel;
  size?: SettingsModalSize;
  width?: 'full' | number;
  height?: 'full' | number;
  sidebar?: React.ReactNode;
  preview?: React.ReactNode;
  dirty?: boolean;
  cancelLabel?: string;
  okLabel?: string;
  okVariant?: ButtonProps['variant'];
  buttonsDisabled?: boolean;
  previewToolbar?: boolean;
  leftToolbar?: boolean;
  rightToolbar?: boolean;
  deviceSelector?: React.ReactNode;
  siteLink?: string;
  /** Replaces the site link with a button that opens a menu of these choices. */
  siteLinkMenu?: {
    label: string;
    items: Array<{ key: string; label: string; onSelect: () => void }>;
  };
  previewToolbarURLs?: React.ReactNode;
  previewToolbarBreadcrumbs?: React.ReactNode;
  previewBgColor?: 'grey' | 'white' | 'greygradient';
  previewToolbarTabs?: React.ReactNode;
  sidebarButtons?: React.ReactNode;
  sidebarHeader?: React.ReactNode;
  sidebarPadding?: boolean;
  sidebarContentClasses?: string;
  enableCMDS?: boolean;
  backDropClick?: boolean;

  onCancel?: () => void;
  /** May be async; the modal fires it without awaiting, so the handler owns its own error handling. */
  onOk?: () => void | Promise<void>;
  onClose: () => void;
  afterClose?: () => void;
}

export const PreviewModalContent: React.FC<PreviewModalProps> = ({
  onClose,
  testId,
  title,
  titleHeadingLevel = 4,
  size = 'full',
  width,
  height,
  sidebar = '',
  preview,
  dirty = false,
  cancelLabel = 'Cancel',
  okLabel = 'OK',
  okVariant = 'default',
  previewToolbar = true,
  leftToolbar = true,
  rightToolbar = true,
  deviceSelector,
  siteLink,
  siteLinkMenu,
  previewToolbarURLs,
  previewBgColor = 'grey',
  previewToolbarTabs,
  previewToolbarBreadcrumbs,
  buttonsDisabled,
  sidebarButtons,
  sidebarHeader,
  sidebarPadding = true,
  sidebarContentClasses,
  enableCMDS = true,
  backDropClick,

  onCancel,
  onOk,
  afterClose,
}) => {
  const { setGlobalDirtyState } = useGlobalDirtyState();
  const { confirm, dialogProps } = useDirtyConfirmation();

  useEffect(() => {
    setGlobalDirtyState(dirty);
  }, [dirty, setGlobalDirtyState]);

  useEffect(() => {
    if (onOk) {
      const handleCMDS = (e: KeyboardEvent) => {
        if ((e.metaKey || e.ctrlKey) && e.key === 's') {
          e.preventDefault();
          void onOk();
        }
      };
      if (enableCMDS) {
        window.addEventListener('keydown', handleCMDS);
        return () => {
          window.removeEventListener('keydown', handleCMDS);
        };
      }
    }
  });

  if (previewToolbar) {
    let toolbarLeft: React.ReactNode = <></>;
    if (previewToolbarURLs) {
      toolbarLeft = previewToolbarURLs;
    } else if (previewToolbarTabs) {
      toolbarLeft = previewToolbarTabs;
    } else if (previewToolbarBreadcrumbs) {
      toolbarLeft = previewToolbarBreadcrumbs;
    }

    let previewBgClass = '';
    if (previewBgColor === 'grey') {
      previewBgClass = 'bg-preview-canvas';
    } else if (previewBgColor === 'greygradient') {
      previewBgClass = 'bg-gradient-to-tr from-preview-gradient-start to-preview-gradient-end';
    }

    const containerClasses = cn(
      'absolute inset-y-0 right-[400px] left-0 flex w-full min-w-100 grow flex-col overflow-y-auto',
      previewBgClass,
    );

    preview = (
      <Box className={containerClasses}>
        {previewToolbar && (
          <Inline
            as="header"
            className="relative h-[80px] shrink-0 px-8 py-5"
            data-testid="design-toolbar"
            justify="center"
          >
            {leftToolbar && (
              <Inline align="center" className="absolute left-8 h-full">
                {toolbarLeft}
              </Inline>
            )}
            {rightToolbar && (
              <Inline align="center" className="absolute right-8 h-full" gap="md">
                {deviceSelector}
                {siteLinkMenu && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button type="button" variant="outline">
                        <LucideIcon.ExternalLink />
                        {siteLinkMenu.label}
                        <LucideIcon.ChevronDown />
                      </Button>
                    </DropdownMenuTrigger>
                    {/* legacy SettingsModal overlay is z-[1000]; keep the portalled menu above it */}
                    <DropdownMenuContent
                      align="end"
                      className="z-[9999] min-w-[var(--radix-dropdown-menu-trigger-width)]"
                    >
                      {siteLinkMenu.items.map((item) => (
                        <DropdownMenuItem key={item.key} onSelect={item.onSelect}>
                          {item.label}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
                {siteLink && !siteLinkMenu && (
                  <Button variant="outline" asChild>
                    <a href={siteLink} rel="noopener noreferrer" target="_blank">
                      <LucideIcon.ExternalLink />
                      View site
                    </a>
                  </Button>
                )}
              </Inline>
            )}
          </Inline>
        )}
        <Inline align="center" className="relative grow text-muted-foreground" justify="center">
          {preview}
        </Inline>
      </Box>
    );
  }

  const handleCancel =
    onCancel ||
    (() => {
      confirm(dirty, () => {
        onClose();
        afterClose?.();
      });
    });

  return (
    <SettingsModal
      afterClose={afterClose}
      animate={false}
      aria-label={title}
      backDropClick={backDropClick}
      dirty={dirty}
      footer={false}
      height={height}
      padding={false}
      size={size}
      testId={testId}
      title=""
      width={width}
      hideXOnMobile
      onClose={onClose}
    >
      <Inline align="stretch" className="h-full grow" gap="none">
        <Box
          className={cn(
            'relative hidden grow flex-col [@media(min-width:801px)]:!visible [@media(min-width:801px)]:!flex',
            previewBgColor === 'grey' ? 'bg-preview-canvas' : 'bg-surface-panel',
          )}
        >
          {preview}
        </Box>
        {sidebar && (
          <Box className="relative flex size-full flex-col border-l border-border-default bg-surface-elevated-2 in-data-[admin7-mobile=true]:max-[801px]:border-l-0 [@media(min-width:801px)]:w-auto [@media(min-width:801px)]:basis-[400px]">
            {sidebarHeader ? (
              sidebarHeader
            ) : (
              <Inline
                align="center"
                className="max-h-[82px] px-7 py-6 in-data-[admin7-mobile=true]:max-sm:p-4"
                gap="md"
                justify="between"
              >
                <Text
                  as={`h${titleHeadingLevel}` as TextElement}
                  className={cn(
                    headingClasses[titleHeadingLevel],
                    'in-data-[admin7-design=true]:font-title in-data-[admin7-mobile=true]:max-sm:text-lg in-data-[admin7-mobile=true]:max-sm:font-semibold in-data-[admin7-mobile=true]:max-sm:tracking-[0.1px]',
                  )}
                  leading={headingLeading[titleHeadingLevel]}
                  size={headingSizes[titleHeadingLevel]}
                  tone={titleHeadingLevel === 6 ? 'secondary' : 'primary'}
                  weight={titleHeadingLevel === 6 ? 'semibold' : 'bold'}
                >
                  {title}
                </Text>
                {sidebarButtons || (
                  <Inline gap="md">
                    <PageHeader.Action
                      disabled={buttonsDisabled}
                      label={cancelLabel}
                      type="button"
                      onClick={handleCancel}
                    >
                      {cancelLabel}
                    </PageHeader.Action>
                    <Button
                      disabled={buttonsDisabled}
                      type="button"
                      variant={okVariant}
                      onClick={() => void onOk?.()}
                    >
                      {okLabel}
                    </Button>
                  </Inline>
                )}
              </Inline>
            )}
            <Box
              className={cn(
                'flex flex-col justify-between overflow-y-auto',
                !sidebarHeader &&
                  'absolute inset-x-0 top-[80px] bottom-0 grow in-data-[admin7-mobile=true]:max-sm:top-16',
                sidebarPadding && 'p-7 pt-0 in-data-[admin7-mobile=true]:max-sm:px-4',
                sidebarContentClasses,
              )}
            >
              {sidebar}
            </Box>
          </Box>
        )}
      </Inline>
      <DirtyConfirmDialog {...dialogProps} />
    </SettingsModal>
  );
};
