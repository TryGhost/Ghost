import { Fragment, forwardRef, useRef, useState, type ReactElement, type ReactNode } from 'react';
import {
  Button,
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@tryghost/shade/components';
import { cn, LucideIcon } from '@tryghost/shade/utils';

export type ListRowAction = {
  label: string;
  icon: ReactNode;
  onSelect: () => void;
  disabled?: boolean;
  destructive?: boolean;
  separated?: boolean;
};

function MenuItems({
  actions,
  context,
  onAction,
}: {
  actions: ListRowAction[];
  context: boolean;
  onAction: () => void;
}) {
  const Item = context ? ContextMenuItem : DropdownMenuItem;
  const Separator = context ? ContextMenuSeparator : DropdownMenuSeparator;

  return actions.map(({ label, icon, onSelect, disabled, destructive, separated }, index) => (
    <Fragment key={label}>
      {index > 0 && separated && <Separator />}
      <Item
        className={cn(
          'text-base',
          destructive && 'text-destructive focus:bg-destructive/10 focus:text-destructive',
        )}
        disabled={disabled}
        onSelect={() => {
          onAction();
          onSelect();
        }}
      >
        {icon}
        {label}
      </Item>
    </Fragment>
  ));
}

type MenuButtonProps = { label: string; className?: string; disabled?: boolean };

export const ListRowMenuButton = forwardRef<HTMLButtonElement, MenuButtonProps>(
  function ListRowMenuButton({ label, className, disabled }, ref) {
    return (
      <DropdownMenuTrigger asChild>
        <Button
          ref={ref}
          aria-label={label}
          className={cn(
            'relative z-10 shrink-0 text-muted-foreground opacity-0 group-hover:bg-background group-hover:opacity-100 group-hover:shadow-control-outline hover:text-foreground focus-visible:opacity-100 data-[state=open]:opacity-100 [@media(hover:none)]:opacity-100',
            className,
          )}
          disabled={disabled}
          size="icon"
          variant="ghost"
          data-row-menu-button
          data-row-secondary
        >
          <LucideIcon.MoreHorizontal />
        </Button>
      </DropdownMenuTrigger>
    );
  },
);

// Keep both portals outside the table row so a menu click never follows its primary link.
export function ListRowMenu({
  actions,
  children,
  onAction,
}: {
  actions: ListRowAction[];
  children: ReactElement;
  onAction?: (trigger: HTMLElement) => void;
}) {
  const [contextOpen, setContextOpen] = useState(false);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const row = useRef<HTMLTableRowElement>(null);
  const keyboardTarget = useRef<HTMLElement | null>(null);
  if (!actions.length) {
    return children;
  }

  function rememberTrigger() {
    const trigger =
      keyboardTarget.current ?? row.current?.querySelector<HTMLElement>('[data-row-menu-button]');
    if (trigger) {
      onAction?.(trigger);
    }
  }

  const selected = contextOpen || dropdownOpen;
  return (
    <ContextMenu onOpenChange={setContextOpen}>
      <DropdownMenu open={dropdownOpen} onOpenChange={setDropdownOpen}>
        <ContextMenuTrigger
          ref={row}
          className={selected ? 'editorial-row-selected' : undefined}
          data-selected={selected || undefined}
          asChild
          onKeyDown={(event) => {
            if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
              event.preventDefault();
              keyboardTarget.current = event.target as HTMLElement;
              setDropdownOpen(true);
            }
          }}
        >
          {children}
        </ContextMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="max-h-(--radix-dropdown-menu-content-available-height) overflow-y-auto"
          onCloseAutoFocus={(event) => {
            if (keyboardTarget.current) {
              event.preventDefault();
              keyboardTarget.current.focus({ preventScroll: true });
              keyboardTarget.current = null;
            }
          }}
        >
          <MenuItems actions={actions} context={false} onAction={rememberTrigger} />
        </DropdownMenuContent>
      </DropdownMenu>
      <ContextMenuContent className="max-h-(--radix-context-menu-content-available-height) overflow-y-auto">
        <MenuItems actions={actions} context onAction={rememberTrigger} />
      </ContextMenuContent>
    </ContextMenu>
  );
}
