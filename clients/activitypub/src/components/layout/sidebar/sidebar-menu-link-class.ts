import { cn } from '@tryghost/shade/utils';

/**
 * The Network sidebar's menu rows. They take Admin's main
 * sidebar colours, with inactive labels a little lighter (gray-900, black on
 * hover), inactive icons a step lighter again (full colour on hover), and the
 * sidebar accent for hover and the current page.
 */
export function sidebarMenuLinkClassName({ isActive = false }: { isActive?: boolean }) {
  return cn(
    'h-8 justify-start font-medium text-sidebar-foreground hover:bg-sidebar-accent/70 hover:text-sidebar-accent-foreground dark:hover:bg-gray-900/30 [&_svg]:size-[18px]',
    isActive
      ? 'bg-sidebar-accent font-semibold text-sidebar-accent-foreground hover:bg-sidebar-accent dark:hover:bg-sidebar-accent'
      : 'text-gray-900 dark:text-sidebar-foreground [&:not(:hover)_svg]:text-gray-700 dark:[&:not(:hover)_svg]:text-gray-600',
  );
}
