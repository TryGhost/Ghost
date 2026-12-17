import { AdminLink } from '@/shared/admin-link';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@tryghost/shade/components';
import { IMPLEMENTED_POST_ACTIONS } from '@/posts/list/hooks/use-post-actions';
import type { PostContextMenuItem, PostContextMenuKey } from '@/posts/list/post-context-menu-items';
import { Fragment, type ReactNode } from 'react';
import { LucideIcon } from '@tryghost/shade/utils';

/**
 * One icon per action. Kept here rather than on the item itself so
 * `post-context-menu-items.ts` stays a plain module with no React in it — it is
 * the piece the unit tests lean on hardest.
 */
const POST_MENU_ICONS: Record<PostContextMenuKey, typeof LucideIcon.Link> = {
  'copy-link': LucideIcon.Link,
  'copy-preview': LucideIcon.Link,
  'gift-link': LucideIcon.Gift,
  unpublish: LucideIcon.Undo2,
  unschedule: LucideIcon.CalendarX,
  feature: LucideIcon.Star,
  unfeature: LucideIcon.StarOff,
  'add-tag': LucideIcon.Tag,
  'change-access': LucideIcon.Lock,
  duplicate: LucideIcon.Copy,
  delete: LucideIcon.Trash2,
};

interface PostsContextMenuProps {
  children: ReactNode;
  /**
   * Read when the menu opens rather than passed as a value: the items change
   * on every selection change, and a changing prop would defeat the row's
   * memo, which is the whole point of rendering the menu inside it.
   */
  getItems: () => PostContextMenuItem[];
  analyticsPath?: string;
  /**
   * Off for authors and contributors, who keep the browser's own menu;
   * anything else would swap a working native menu for an empty box.
   */
  enabled: boolean;
  onOpenChange: (open: boolean) => void;
  onAction: (key: PostContextMenuKey) => void | Promise<void>;
}

/**
 * The right-click menu, rendered inside a row. Which items appear is decided
 * by `post-context-menu-items.ts` from the whole selection, not from the row
 * under the cursor.
 */
export function PostsContextMenu({
  children,
  getItems,
  analyticsPath,
  enabled,
  onOpenChange,
  onAction,
}: PostsContextMenuProps) {
  // Roles that cannot act keep the browser's own menu rather than getting an
  // empty box.
  //
  // Deliberately *not* also gating on `visible.length === 0`: with nothing
  // selected the list is empty until the right-click's transient selection
  // lands, so refusing to render the trigger would mean the menu could never
  // open at all.
  if (!enabled) {
    return <>{children}</>;
  }

  const items = getItems();

  return (
    <ContextMenu onOpenChange={onOpenChange}>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent>
        {analyticsPath && (
          <ContextMenuItem asChild>
            <AdminLink to={analyticsPath}>
              <LucideIcon.ChartNoAxesColumn />
              View analytics
            </AdminLink>
          </ContextMenuItem>
        )}
        {items.map((item, index) => {
          const Icon = POST_MENU_ICONS[item.key];

          return (
            // Fragment, not a div: a `role="menu"` may only contain
            // menuitem, group and separator children.
            <Fragment key={item.key}>
              {index > 0 && item.group !== items[index - 1].group && <ContextMenuSeparator />}
              <ContextMenuItem
                data-testid={`post-menu-${item.key}`}
                disabled={!IMPLEMENTED_POST_ACTIONS.has(item.key)}
                variant={item.destructive ? 'destructive' : undefined}
                onSelect={() => {
                  void onAction(item.key);
                }}
              >
                <Icon />
                {item.label}
              </ContextMenuItem>
            </Fragment>
          );
        })}
      </ContextMenuContent>
    </ContextMenu>
  );
}
