import type { TableRowSelection } from './use-table-selection';
import { cn } from '@tryghost/shade/utils';
import { Fragment, useRef, useState, type ReactElement, type ReactNode } from 'react';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
  rowSurfaceClasses,
} from '@tryghost/shade/components';

export type ListRowAction = {
  label: string;
  icon: ReactNode;
  onSelect: () => void;
  disabled?: boolean;
  destructive?: boolean;
  separated?: boolean;
};

export function ListRowMenu({
  actions,
  children,
  selection,
  onAction,
}: {
  actions: ListRowAction[];
  children: ReactElement;
  selection?: TableRowSelection;
  onAction?: (trigger: HTMLElement) => void;
}) {
  const [open, setOpen] = useState(false);
  const row = useRef<HTMLTableRowElement>(null);
  const selected = selection?.selected ?? open;
  if (!actions.length) {
    return children;
  }

  return (
    <ContextMenu onOpenChange={selection?.onOpenChange ?? setOpen}>
      <ContextMenuTrigger
        ref={row}
        aria-selected={selection?.selected}
        className={cn(
          selected && 'editorial-row-selected select-none',
          selection?.modifierHeld &&
            'cursor-default! select-none [&_a:not([data-ignore-select])]:cursor-default!',
        )}
        data-selected={selected || undefined}
        asChild
        onClickCapture={selection?.onClickCapture}
        onKeyDown={(event) => {
          // Some platforms don't fire contextmenu for the keyboard shortcut.
          if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
            event.preventDefault();
            const target = event.target instanceof HTMLElement ? event.target : event.currentTarget;
            const { left, bottom } = target.getBoundingClientRect();
            target.dispatchEvent(
              new MouseEvent('contextmenu', {
                bubbles: true,
                cancelable: true,
                clientX: left,
                clientY: bottom,
              }),
            );
          }
        }}
        onMouseDownCapture={selection?.onMouseDownCapture}
      >
        {children}
      </ContextMenuTrigger>
      <ContextMenuContent className="max-h-(--radix-context-menu-content-available-height) overflow-y-auto">
        {actions.map(({ label, icon, onSelect, disabled, destructive, separated }, index) => (
          <Fragment key={label}>
            {index > 0 && separated && <ContextMenuSeparator />}
            <ContextMenuItem
              disabled={disabled}
              variant={destructive ? 'destructive' : 'default'}
              onSelect={() => {
                const primary = row.current?.querySelector<HTMLElement>(
                  `.${rowSurfaceClasses.primaryAction}`,
                );
                if (primary) {
                  onAction?.(primary);
                }
                onSelect();
              }}
            >
              {icon}
              {label}
            </ContextMenuItem>
          </Fragment>
        ))}
      </ContextMenuContent>
    </ContextMenu>
  );
}
