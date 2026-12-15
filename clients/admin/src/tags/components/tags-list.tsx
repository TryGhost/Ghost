import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  RowPrimaryAction,
} from '@tryghost/shade/components';
import {
  INLINE_ROW_ESTIMATE,
  LoadMoreButton,
  useInfiniteVirtualScroll,
  useVirtualListWindow,
} from '@/shared/virtual-list';
import { cn, formatNumber, LucideIcon } from '@tryghost/shade/utils';
import { getHomepageUrl, useBrowseSite } from '@tryghost/admin-x-framework/api/site';
import { useDeleteTag, type Tag } from '@tryghost/admin-x-framework/api/tags';
import { forwardRef, useRef, useState } from 'react';
import { useFeatureFlag } from '@tryghost/admin-x-framework/hooks';
import { useNavigate } from '@tryghost/admin-x-framework';
import TagDeleteModal from '@/tags/detail/tag-delete-modal';
import { copyListValue } from '@/shared/copy-list-value';
import { ListRowMenu, type ListRowAction } from '@/shared/list-row-menu';
import { useListRowMenuFocus } from '@/shared/use-list-row-menu-focus';
import { useTableSelection } from '@/shared/use-table-selection';
import { ListBatchDialog } from '@/shared/list-batch-dialog';
import { AdminLink } from '@/shared/admin-link';

const SpacerRow = ({ height }: { height: number }) => (
  <tr aria-hidden="true" style={{ height }}>
    <td />
  </tr>
);

// TODO: Remove forwardRef once we have upgraded to React 19
const PlaceholderRow = forwardRef<HTMLTableRowElement, { inline: boolean }>(function PlaceholderRow(
  { inline, ...props },
  ref,
) {
  return (
    <TableRow
      ref={ref}
      {...props}
      aria-hidden="true"
      className={cn('relative', !inline && 'flex flex-col lg:table-row')}
    >
      <TableCell
        className={cn(
          'relative z-10 animate-pulse',
          inline ? 'h-(--list-table-row-height)' : 'h-24',
        )}
      >
        <div className="h-full rounded-md bg-muted" data-testid="loading-placeholder" />
      </TableCell>
    </TableRow>
  );
});

const postsPath = (tag: Tag) => `/posts?tag=${tag.slug}`;

function getTagActions(
  tags: Tag[],
  notFoundUrl: string | null,
  navigate: ReturnType<typeof useNavigate>,
  onDelete: (tags: Tag[]) => void,
): ListRowAction[] {
  const deleteAction: ListRowAction = {
    label: tags.length > 1 ? 'Delete tags' : 'Delete tag',
    icon: <LucideIcon.Trash />,
    destructive: true,
    onSelect: () => onDelete(tags),
  };
  if (tags.length > 1) {
    return [deleteAction];
  }

  const [tag] = tags;
  const actions: ListRowAction[] = [];
  if (tag.count?.posts) {
    actions.push({
      label: 'View posts in Admin',
      icon: <LucideIcon.FileText />,
      onSelect: () => navigate(postsPath(tag)),
    });
  }

  // Core resolves custom tag routes and returns /404/ for unroutable archives.
  if (
    tag.visibility === 'public' &&
    /^https?:\/\//i.test(tag.url) &&
    notFoundUrl &&
    tag.url !== notFoundUrl
  ) {
    actions.push(
      {
        label: 'View on site',
        icon: <LucideIcon.Globe />,
        onSelect: () => window.open(tag.url, '_blank', 'noopener,noreferrer'),
      },
      {
        label: 'Copy tag link',
        icon: <LucideIcon.Link />,
        onSelect: () => void copyListValue(tag.url, 'Tag link copied'),
      },
    );
  }

  actions.push(
    {
      label: 'Copy slug',
      icon: <LucideIcon.Copy />,
      onSelect: () => void copyListValue(tag.slug, 'Slug copied'),
    },
    { ...deleteAction, separated: true },
  );

  return actions;
}

function TagPostCount({ tag, inline }: { tag: Tag; inline: boolean }) {
  const count = tag.count?.posts ?? 0;
  const label = (
    <>
      {formatNumber(count)}
      <span className={inline ? 'sr-only' : undefined}>{count === 1 ? ' post' : ' posts'}</span>
    </>
  );

  return count ? (
    <a
      className={cn(
        'relative z-10 hover:underline',
        inline
          ? 'inline-flex min-h-11 min-w-11 items-center justify-end'
          : '-my-4 inline-block py-4',
      )}
      href={`#${postsPath(tag)}`}
      data-ignore-select
    >
      {label}
    </a>
  ) : (
    <span className="text-muted-foreground">{label}</span>
  );
}

function TagsList({
  items,
  totalItems,
  hasNextPage,
  isFetchingNextPage,
  fetchNextPage,
}: {
  items: Tag[];
  totalItems: number;
  hasNextPage?: boolean;
  isFetchingNextPage?: boolean;
  fetchNextPage: () => void;
}) {
  const admin7Design = useFeatureFlag('admin7Design');
  const navigate = useNavigate();
  const { data: siteData } = useBrowseSite({ enabled: admin7Design });
  const notFoundUrl = siteData ? `${getHomepageUrl(siteData.site)}404/` : null;
  const { rememberTrigger, restoreFocus } = useListRowMenuFocus();
  const [deleting, setDeleting] = useState<Tag[] | null>(null);
  const selection = useTableSelection(items, {
    enabled: admin7Design,
    scope: items[0]?.visibility ?? '',
    suspended: !!deleting,
  });
  const deleteTag = useDeleteTag();
  const bulkActions =
    selection.selected.length > 1
      ? getTagActions(selection.selected, notFoundUrl, navigate, setDeleting)
      : null;
  const parentRef = useRef<HTMLDivElement>(null);
  const { visibleItemCount, canLoadMore, loadMore } = useVirtualListWindow(totalItems);
  const { visibleItems, spaceBefore, spaceAfter } = useInfiniteVirtualScroll({
    items,
    totalItems: visibleItemCount,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
    estimateSize: admin7Design ? () => INLINE_ROW_ESTIMATE : undefined,
    parentRef,
  });

  return (
    <div ref={parentRef}>
      <Table
        className={cn('table-fixed', !admin7Design && 'flex flex-col lg:table')}
        data-testid="tags-list"
      >
        <TableHeader
          className={admin7Design ? undefined : 'hidden lg:visible! lg:table-header-group!'}
        >
          <TableRow>
            <TableHead className="w-auto px-4">Tag</TableHead>
            <TableHead className={cn('px-4', admin7Design ? 'w-[27%] max-sm:hidden' : 'w-1/5')}>
              Slug
            </TableHead>
            <TableHead
              className={cn('px-4', admin7Design ? 'w-20 text-right sm:w-24 xl:w-[11%]' : 'w-1/5')}
            >
              {admin7Design ? 'Posts' : 'No. of posts'}
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody className={admin7Design ? undefined : 'flex flex-col lg:table-row-group'}>
          <SpacerRow height={spaceBefore} />
          {visibleItems.map(({ key, virtualItem, item, props }) => {
            const shouldRenderPlaceholder = virtualItem.index > items.length - 1;

            if (shouldRenderPlaceholder) {
              return <PlaceholderRow key={key} {...props} inline={admin7Design} />;
            }

            const row = (
              <TableRow
                key={key}
                {...props}
                className={
                  admin7Design
                    ? 'h-(--list-table-row-height) text-base'
                    : 'group grid w-full grid-cols-1 items-center gap-x-4 py-2 max-lg:border-b-border max-lg:py-4 max-lg:[--table-row-hover:transparent] md:grid-cols-[1fr_auto] lg:table-row lg:p-0'
                }
                data-testid="tag-list-row"
              >
                <TableCell
                  className={
                    admin7Design
                      ? 'static px-4 py-0'
                      : 'static col-start-1 col-end-1 row-start-1 row-end-1 flex min-w-0 flex-col p-0 lg:table-cell lg:w-1/2 lg:p-4 xl:w-3/5'
                  }
                >
                  <div className={admin7Design ? 'flex items-baseline gap-2.5' : 'contents'}>
                    <RowPrimaryAction asChild>
                      <AdminLink
                        className={cn(
                          admin7Design && 'min-w-0 shrink-0',
                          admin7Design && (item.description ? 'max-w-[60%]' : 'max-w-full'),
                        )}
                        to={`/tags/${item.slug}`}
                      >
                        <span
                          className={cn(
                            'block truncate text-md',
                            admin7Design ? 'font-[550]' : 'font-semibold',
                          )}
                        >
                          {item.name}
                        </span>
                      </AdminLink>
                    </RowPrimaryAction>
                    {item.description && (
                      <span className="block truncate text-base text-muted-foreground">
                        {item.description}
                      </span>
                    )}
                  </div>
                </TableCell>
                <TableCell
                  className={
                    admin7Design
                      ? 'px-4 py-0 text-text-secondary max-sm:hidden'
                      : 'col-start-1 col-end-1 row-start-2 row-end-2 flex p-0 lg:table-cell lg:p-4'
                  }
                >
                  <span className="block truncate">{item.slug}</span>
                </TableCell>
                <TableCell
                  className={
                    admin7Design
                      ? 'px-4 py-0 text-right tabular-nums'
                      : 'col-start-1 col-end-1 row-start-3 row-end-3 flex p-0 md:col-start-2 md:col-end-2 md:row-start-1 md:row-end-3 lg:table-cell lg:p-4'
                  }
                >
                  <TagPostCount inline={admin7Design} tag={item} />
                </TableCell>
              </TableRow>
            );

            const rowSelection = selection.forRow(item.id);
            return admin7Design ? (
              <ListRowMenu
                key={item.id}
                actions={
                  rowSelection.selected && bulkActions
                    ? bulkActions
                    : getTagActions([item], notFoundUrl, navigate, setDeleting)
                }
                selection={rowSelection}
                onAction={rememberTrigger}
              >
                {row}
              </ListRowMenu>
            ) : (
              row
            );
          })}
          <SpacerRow height={spaceAfter} />
        </TableBody>
      </Table>

      {deleting && deleting.length > 1 && (
        <ListBatchDialog
          confirm="Delete"
          description="These tags will be removed from all posts. This action cannot be undone."
          rows={deleting}
          run={(tag) => deleteTag.mutateAsync(tag.id)}
          success="Tags deleted"
          title={`Delete ${formatNumber(deleting.length)} tags?`}
          destructive
          onClose={() => setDeleting(null)}
          onCloseAutoFocus={restoreFocus}
          onComplete={selection.keepOnly}
        />
      )}
      {deleting?.length === 1 && (
        <TagDeleteModal
          displayName={deleting[0].name}
          tag={deleting[0]}
          open
          onCloseAutoFocus={restoreFocus}
          onOpenChange={() => setDeleting(null)}
        />
      )}
      {canLoadMore && <LoadMoreButton isLoading={isFetchingNextPage} onClick={loadMore} />}
    </div>
  );
}

export default TagsList;
