import { HeaderTooltipProvider } from '@/providers/header-tooltip-provider';
import { useShade } from '@/providers/shade-context';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Button, type ButtonProps } from '@/components/ui/button';
import { SelectTrigger } from '@/components/ui/select';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Kbd } from '@/components/ui/kbd';
import { H1 } from '@/components/layout/heading';
import { Inline, Stack, Text } from '@/components/primitives';
import { cn } from '@/lib/utils';

import React from 'react';
import { createPortal } from 'react-dom';
import { ListFilter } from 'lucide-react';
import { PageHeaderLargeTitleContext, useListTitleFit } from './page-header-large-title';

type PropsWithChildrenAndClassName = React.PropsWithChildren & {
  className?: string;
};

type PageHeaderProps = PropsWithChildrenAndClassName & {
  sticky?: boolean;
  blurredBackground?: boolean;
};

/**
 * Header tooltips never belong on primary actions. A tooltip without a label
 * shows only the shortcut, for a control whose text already names it.
 */
function PageHeaderTooltip({
  children,
  label,
  shortcut,
}: React.PropsWithChildren<{ label?: string; shortcut?: string }>) {
  return (
    <Tooltip>
      {children}
      <TooltipContent side="bottom" variant="white">
        <Inline align="center" gap="sm">
          {label}
          {shortcut && <Kbd>{shortcut}</Kbd>}
        </Inline>
      </TooltipContent>
    </Tooltip>
  );
}

const PrimaryActionContext = React.createContext(false);

type PageHeaderActionProps = ButtonProps & {
  label: string;
  iconOnly?: boolean;
  primary?: boolean;
  /**
   * A key the screen binds for this action. It shows in the tooltip and sets
   * `aria-keyshortcuts`, so pass it only when the screen handles the key.
   */
  shortcut?: string;
  /** Show an explanation for a changing value; static labels need no tooltip. */
  tooltip?: boolean;
};

const PageHeaderAction = React.forwardRef<HTMLButtonElement, PageHeaderActionProps>(
  (
    {
      label,
      iconOnly = false,
      primary: primaryProp,
      shortcut,
      tooltip = iconOnly || Boolean(shortcut),
      className,
      ...props
    },
    ref,
  ) => {
    const primaryContext = React.useContext(PrimaryActionContext);
    const primary = primaryProp ?? primaryContext;
    const button = (
      <Button
        ref={ref}
        aria-keyshortcuts={shortcut}
        aria-label={label}
        className={cn('[&_svg]:stroke-2!', className)}
        size={iconOnly ? 'icon' : undefined}
        variant={primary ? 'default' : 'ghost'}
        {...props}
      />
    );
    // A labelled action already shows its name, so its shortcut tooltip shows the keys alone.
    const tooltipLabel = iconOnly || !shortcut ? label : undefined;
    return primary || !tooltip ? (
      button
    ) : (
      <PageHeaderTooltip label={tooltipLabel} shortcut={shortcut}>
        <TooltipTrigger asChild>{button}</TooltipTrigger>
      </PageHeaderTooltip>
    );
  },
);
PageHeaderAction.displayName = 'PageHeaderAction';

const PageHeaderFilterTrigger = React.forwardRef<
  HTMLButtonElement,
  Omit<PageHeaderActionProps, 'label'>
>((props, ref) => (
  <PageHeaderAction
    ref={ref}
    data-slot="filters-add"
    label="Filter"
    shortcut="F"
    type="button"
    {...props}
  >
    <ListFilter className="size-4" />
    Filter
  </PageHeaderAction>
));
PageHeaderFilterTrigger.displayName = 'PageHeaderFilterTrigger';

const PageHeaderSelectTrigger = React.forwardRef<
  React.ElementRef<typeof SelectTrigger>,
  React.ComponentPropsWithoutRef<typeof SelectTrigger> & { label: string; tooltip?: boolean }
>(({ label, tooltip = true, className, ...props }, ref) => {
  const { controlShape } = useShade();
  const trigger = (
    <SelectTrigger
      ref={ref}
      aria-label={label}
      className={cn(
        'w-auto gap-1.5 font-medium [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:stroke-2! [&>svg]:mr-0',
        className,
      )}
      shape={controlShape}
      showChevron={false}
      variant="ghost"
      {...props}
    />
  );
  return tooltip ? (
    <PageHeaderTooltip label={label}>
      <TooltipTrigger asChild>{trigger}</TooltipTrigger>
    </PageHeaderTooltip>
  ) : (
    trigger
  );
});
PageHeaderSelectTrigger.displayName = 'PageHeaderSelectTrigger';

// ---------------------------------------------------------------------------
// Title-block primitives
// ---------------------------------------------------------------------------

// The trail sits level with the actions, at the size Breadcrumb gives it.
// Crumbs truncate rather than wrapping under the title or running under the
// actions. Links and the current page render as blocks, since a flex element
// can't show an ellipsis; anything else in a crumb (a badge, a skeleton)
// keeps its own layout. Earlier crumbs keep their width up to a cap, so a
// long one can't crowd out the current page, which shrinks to fit the rest.
const breadcrumbFitClassName = [
  'min-w-0 [&_li]:shrink-0 [&_li:last-child]:min-w-0 [&_li:last-child]:shrink [&_nav]:min-w-0 [&_ol]:flex-nowrap',
  '[&_[data-slot=breadcrumb-link]]:block [&_[data-slot=breadcrumb-link]]:truncate [&_li:not(:last-child)>[data-slot=breadcrumb-link]]:max-w-40',
  '[&_[data-slot=breadcrumb-page]]:block [&_[data-slot=breadcrumb-page]]:truncate',
].join(' ');

/**
 * The trail above the title: pass it a `Breadcrumb`, from the section the page
 * belongs to down to the current page.
 */
function PageHeaderBreadcrumb({ className, children }: PropsWithChildrenAndClassName) {
  return (
    <Inline
      align="center"
      className={cn('text-muted-foreground', breadcrumbFitClassName, className)}
      data-page-header="breadcrumb"
      gap="sm"
    >
      {children}
    </Inline>
  );
}

function PageHeaderCount({ className, children }: PropsWithChildrenAndClassName) {
  return (
    <Text
      as="span"
      className={cn('ml-1 text-base tabular-nums', className)}
      data-page-header="count"
      tone="secondary"
      weight="regular"
    >
      {children}
    </Text>
  );
}

function PageHeaderDescription({ className, children }: PropsWithChildrenAndClassName) {
  return (
    <Text as="p" className={className} data-page-header="description" size="sm" tone="secondary">
      {children}
    </Text>
  );
}

function PageHeaderMeta({ className, children }: PropsWithChildrenAndClassName) {
  return (
    <Text
      as="p"
      className={cn('mt-0.5', className)}
      data-page-header="meta"
      size="sm"
      tone="secondary"
    >
      {children}
    </Text>
  );
}

/**
 * `Title` accepts heading text plus optional `Breadcrumb`, `Count`,
 * `Description`, and `Meta` children. `Count` flows inline inside the H1;
 * `Description` and `Meta` stack below the heading. A `Breadcrumb` stacks
 * above it, so under a large title it is drawn above the large heading
 * rather than in the header row beside it.
 */
function PageHeaderTitle({ className, children }: PropsWithChildrenAndClassName) {
  const largeTitle = React.useContext(PageHeaderLargeTitleContext);
  const [largeHeading, setLargeHeading] = React.useState<HTMLHeadingElement | null>(null);
  const [compact, setCompact] = React.useState<HTMLHeadingElement | null>(null);
  useListTitleFit(largeHeading, compact);
  const registerLargeTitle = largeTitle?.registerTitle;
  React.useLayoutEffect(() => registerLargeTitle?.(), [registerLargeTitle]);

  const headingChildren: React.ReactNode[] = [];
  const subTextChildren: React.ReactNode[] = [];
  const aboveChildren: React.ReactNode[] = [];

  const collect = (nodes: React.ReactNode) =>
    React.Children.forEach(nodes, (child) => {
      if (!React.isValidElement<{ children?: React.ReactNode }>(child)) {
        headingChildren.push(child);
        return;
      }

      switch (child.type) {
        case React.Fragment:
          collect(child.props.children);
          break;
        case PageHeaderBreadcrumb:
          aboveChildren.push(child);
          break;
        case PageHeaderDescription:
        case PageHeaderMeta:
          subTextChildren.push(child);
          break;
        default:
          headingChildren.push(child);
      }
    });
  collect(children);

  // Shown large above the page's header, the title is that heading; the one
  // in the header is a stand-in, shown when the list hands over.
  if (largeTitle) {
    const { slot, titleStartRef } = largeTitle;
    const compactHeading = (
      <H1
        ref={setCompact}
        aria-hidden="true"
        className={cn(
          'large-title-header-title text-lg font-semibold tracking-[0.1px] whitespace-nowrap',
          className,
        )}
        data-page-header="title"
      >
        {headingChildren}
      </H1>
    );
    return (
      <>
        {subTextChildren.length ? (
          <Stack data-page-header="title-with-subtext" gap="none">
            {compactHeading}
            {subTextChildren}
          </Stack>
        ) : (
          compactHeading
        )}
        {slot &&
          createPortal(
            <Stack data-page-header="large-title" gap="none">
              {aboveChildren}
              <H1
                ref={setLargeHeading}
                className="relative flex items-baseline gap-3 font-medium tracking-[-0.03em] whitespace-nowrap [&_[data-page-header=count]]:tracking-normal"
                data-fit-title=""
                data-large-title=""
                // Inline, over Text's own line height
                style={{ fontSize: 'var(--large-title-size)', lineHeight: 1.15 }}
              >
                <span
                  ref={titleStartRef}
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 bottom-full h-px"
                />
                {headingChildren}
              </H1>
            </Stack>,
            slot,
          )}
      </>
    );
  }

  const heading = (
    <H1
      className={cn('text-lg font-semibold tracking-[0.1px] whitespace-nowrap', className)}
      data-page-header="title"
    >
      {headingChildren}
    </H1>
  );

  if (subTextChildren.length > 0 || aboveChildren.length > 0) {
    return (
      <Stack data-page-header="title-body" gap="none">
        {aboveChildren}
        {heading}
        {subTextChildren}
      </Stack>
    );
  }

  return heading;
}

// ---------------------------------------------------------------------------
// Main row — Left (stack: Breadcrumb + Title) + Actions
// ---------------------------------------------------------------------------

function PageHeaderLeft({ className, children }: PropsWithChildrenAndClassName) {
  return (
    <Stack
      className={cn('h-full min-h-(--control-height) min-w-0', className)}
      data-page-header="left"
      gap="xs"
      justify="center"
    >
      {children}
    </Stack>
  );
}

type PageHeaderActionGroupPrimaryProps = PropsWithChildrenAndClassName;
function PageHeaderActionGroupPrimary({ children, className }: PageHeaderActionGroupPrimaryProps) {
  if (React.Children.toArray(children).length === 0) {
    return null;
  }
  return (
    <PrimaryActionContext.Provider value={true}>
      <Inline
        className={cn('ms-3 shrink-0 first:ms-0', className)}
        data-page-header="primary"
        gap="none"
      >
        {children}
      </Inline>
    </PrimaryActionContext.Provider>
  );
}

type PageHeaderActionGroupMobileMenuProps = React.PropsWithChildren;
function PageHeaderActionGroupMobileMenu({ children }: PageHeaderActionGroupMobileMenuProps) {
  return <DropdownMenu>{children}</DropdownMenu>;
}

type PageHeaderActionGroupMobileMenuTriggerProps = React.ComponentPropsWithoutRef<
  typeof DropdownMenuTrigger
>;
function PageHeaderActionGroupMobileMenuTrigger({
  children,
  ...props
}: PageHeaderActionGroupMobileMenuTriggerProps) {
  return (
    <DropdownMenuTrigger asChild {...props}>
      {children}
    </DropdownMenuTrigger>
  );
}

type PageHeaderActionGroupMobileMenuContentProps = React.ComponentPropsWithoutRef<
  typeof DropdownMenuContent
>;
function PageHeaderActionGroupMobileMenuContent({
  children,
  ...props
}: PageHeaderActionGroupMobileMenuContentProps) {
  return (
    <DropdownMenuContent align="end" sideOffset={8} {...props}>
      {children}
    </DropdownMenuContent>
  );
}

const DEFAULT_MOBILE_MENU_BREAKPOINT = 640;

const isBelowBreakpoint = (breakpoint: number) => {
  if (typeof window === 'undefined') {
    return false;
  }

  return window.innerWidth < breakpoint;
};

const useShouldCollapseActionGroup = (breakpoint: number) => {
  const [shouldCollapse, setShouldCollapse] = React.useState(() => isBelowBreakpoint(breakpoint));

  React.useEffect(() => {
    const onResize = () => {
      setShouldCollapse(isBelowBreakpoint(breakpoint));
    };

    onResize();
    window.addEventListener('resize', onResize);

    return () => {
      window.removeEventListener('resize', onResize);
    };
  }, [breakpoint]);

  return shouldCollapse;
};

type PageHeaderActionGroupProps = PropsWithChildrenAndClassName & {
  mobileMenuBreakpoint?: number;
};
type PageHeaderActionGroupComponent = React.FC<PageHeaderActionGroupProps> & {
  Primary: React.FC<PageHeaderActionGroupPrimaryProps>;
  MobileMenu: React.FC<PageHeaderActionGroupMobileMenuProps>;
  MobileMenuTrigger: React.FC<PageHeaderActionGroupMobileMenuTriggerProps>;
  MobileMenuContent: React.FC<PageHeaderActionGroupMobileMenuContentProps>;
};

const PageHeaderActionGroup: PageHeaderActionGroupComponent = Object.assign(
  function PageHeaderActionGroup({
    className,
    children,
    mobileMenuBreakpoint = DEFAULT_MOBILE_MENU_BREAKPOINT,
  }: PageHeaderActionGroupProps) {
    const gap = 'sm';
    const childNodes = React.Children.toArray(children);
    const desktopChildren: React.ReactNode[] = [];
    let mobileMenu: React.ReactElement | null = null;
    let primaryAction: React.ReactNode = null;
    const shouldCollapse = useShouldCollapseActionGroup(mobileMenuBreakpoint);

    childNodes.forEach((child) => {
      if (!React.isValidElement(child)) {
        desktopChildren.push(child);
        return;
      }

      const childElement = child as React.ReactElement<{ children?: React.ReactNode }>;

      if (childElement.type === PageHeaderActionGroupMobileMenu) {
        mobileMenu = childElement;
        return;
      }

      if (childElement.type === PageHeaderActionGroupPrimary) {
        primaryAction = childElement;
        desktopChildren.push(childElement);
        return;
      }

      desktopChildren.push(childElement);
    });

    if (!mobileMenu) {
      return (
        <HeaderTooltipProvider>
          <Inline
            align="center"
            className={className}
            data-page-header="action-group"
            gap={gap}
            justify="end"
          >
            {children}
          </Inline>
        </HeaderTooltipProvider>
      );
    }

    if (!shouldCollapse) {
      return (
        <HeaderTooltipProvider>
          <Inline
            align="center"
            className={className}
            data-page-header="action-group"
            gap={gap}
            justify="end"
          >
            <Inline align="center" data-page-header="action-group-desktop" gap={gap} justify="end">
              {desktopChildren}
            </Inline>
          </Inline>
        </HeaderTooltipProvider>
      );
    }

    return (
      <HeaderTooltipProvider>
        <Inline
          align="center"
          className={className}
          data-page-header="action-group"
          gap={gap}
          justify="end"
        >
          <Inline
            align="center"
            className="ml-auto"
            data-page-header="action-group-mobile"
            gap={gap}
          >
            {mobileMenu}
            {primaryAction}
          </Inline>
        </Inline>
      </HeaderTooltipProvider>
    );
  },
  {
    Primary: PageHeaderActionGroupPrimary,
    MobileMenu: PageHeaderActionGroupMobileMenu,
    MobileMenuTrigger: PageHeaderActionGroupMobileMenuTrigger,
    MobileMenuContent: PageHeaderActionGroupMobileMenuContent,
  },
);

function PageHeaderActions({ className, children }: PropsWithChildrenAndClassName) {
  return (
    <HeaderTooltipProvider>
      <Inline
        align="center"
        className={cn('min-h-(--control-height) shrink-0', className)}
        data-page-header="actions"
        gap="lg"
      >
        {children}
      </Inline>
    </HeaderTooltipProvider>
  );
}

// ---------------------------------------------------------------------------
// Root
// ---------------------------------------------------------------------------

type PageHeaderComponent = React.FC<PageHeaderProps> & {
  Left: React.FC<PropsWithChildrenAndClassName>;
  Breadcrumb: React.FC<PropsWithChildrenAndClassName>;
  Title: React.FC<PropsWithChildrenAndClassName>;
  Count: React.FC<PropsWithChildrenAndClassName>;
  Description: React.FC<PropsWithChildrenAndClassName>;
  Meta: React.FC<PropsWithChildrenAndClassName>;
  Actions: React.FC<PropsWithChildrenAndClassName>;
  ActionGroup: PageHeaderActionGroupComponent;
  Action: typeof PageHeaderAction;
  FilterTrigger: typeof PageHeaderFilterTrigger;
  SelectTrigger: typeof PageHeaderSelectTrigger;
  Tooltip: typeof PageHeaderTooltip;
  TooltipTrigger: typeof TooltipTrigger;
};

/**
 * PageHeader is the canonical page-chrome component for Ghost Admin pages.
 *
 * The main row contains `Left` (Breadcrumb + Title) and `Actions`.
 * Compose optional ViewBar and FilterBar rows beside it in ListPage.Header.
 * `Title` accepts an inline `Count` and stacked `Description`/`Meta` children.
 * See the design contract for the action ordering and interaction rules:
 * https://shade.ghost.org/docs/components/patterns/page-header.md (generated from page-header.mdx).
 */
const PageHeader: PageHeaderComponent = Object.assign(
  function PageHeader({
    className,
    children,
    sticky = true,
    blurredBackground = true,
  }: PageHeaderProps) {
    return (
      <header
        className={cn(
          'flex flex-col',
          sticky && 'sticky top-[var(--ghost-safe-area-inset-top,0px)] z-50',
          blurredBackground &&
            'bg-gradient-to-b from-background via-background/70 to-background/70 backdrop-blur-md',
          className,
        )}
        data-page-header="page-header"
      >
        <Inline align="start" className="w-full" data-page-header="main" gap="lg" justify="between">
          {children}
        </Inline>
      </header>
    );
  },
  {
    Left: PageHeaderLeft,
    Breadcrumb: PageHeaderBreadcrumb,
    Title: PageHeaderTitle,
    Count: PageHeaderCount,
    Description: PageHeaderDescription,
    Meta: PageHeaderMeta,
    Actions: PageHeaderActions,
    ActionGroup: PageHeaderActionGroup,
    Action: PageHeaderAction,
    FilterTrigger: PageHeaderFilterTrigger,
    SelectTrigger: PageHeaderSelectTrigger,
    Tooltip: PageHeaderTooltip,
    TooltipTrigger,
  },
);

export {
  PageHeader,
  PageHeaderLeft,
  PageHeaderBreadcrumb,
  PageHeaderTitle,
  PageHeaderCount,
  PageHeaderDescription,
  PageHeaderMeta,
  PageHeaderActions,
  PageHeaderActionGroup,
  PageHeaderActionGroupPrimary,
  PageHeaderActionGroupMobileMenu,
  PageHeaderActionGroupMobileMenuTrigger,
  PageHeaderActionGroupMobileMenuContent,
};
