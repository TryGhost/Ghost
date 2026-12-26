import { type Ref, useState } from 'react';
import { Stack, type StackProps } from '@/components/primitives/stack';
import { ExpandedTitleContext } from '@/components/patterns/page-header-large-title';
import { usePageTitleScroll } from './large-page-title';

type PageHeaderBandProps = StackProps & {
  headerRef?: Ref<HTMLDivElement>;
  largeTitle?: boolean;
};

/** Keep one scroll marker outside the sticky band for both title layouts. */
export function PageHeaderBand({ children, headerRef, largeTitle, ...props }: PageHeaderBandProps) {
  const [breadcrumb, setBreadcrumb] = useState<HTMLElement | null>(null);
  const [title, setTitle] = useState<HTMLDivElement | null>(null);
  const collapsible = Boolean(breadcrumb && title);
  const { markerRef, condensed, ready } = usePageTitleScroll();

  return (
    <ExpandedTitleContext.Provider value={{ breadcrumb: setBreadcrumb, title: setTitle }}>
      {(largeTitle || collapsible) && (
        <div
          ref={markerRef}
          aria-hidden="true"
          className={largeTitle ? 'mb-(--list-page-title-offset) h-0 shrink-0' : 'h-0 shrink-0'}
        />
      )}
      <Stack
        ref={headerRef}
        data-breadcrumb-header={collapsible ? '' : undefined}
        data-condensed={condensed ? '' : undefined}
        data-large-title-header={largeTitle ? '' : undefined}
        data-title-ready={ready ? '' : undefined}
        {...props}
      >
        {children}
      </Stack>
    </ExpandedTitleContext.Provider>
  );
}
