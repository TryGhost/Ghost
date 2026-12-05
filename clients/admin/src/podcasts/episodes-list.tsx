// THROWAWAY PROTOTYPE: "Podcasts" as its own page, built like the Posts list.
// A publisher can run several shows, so the filter bar narrows the list to one.
import React, { useMemo, useState } from 'react';
import { Link } from '@tryghost/admin-x-framework';
import { Button } from '@tryghost/shade/components';
import { Box, Container, Inline } from '@tryghost/shade/primitives';
import { ListPage } from '@tryghost/shade/page-templates';
import { type Filter, FilterBar, Filters, PageHeader } from '@tryghost/shade/patterns';
import { LucideIcon } from '@tryghost/shade/utils';
import { TYPE_OPERATOR } from '@/posts/list/post-filter-query';
import { EpisodeRows } from './episode-rows';
import { startNewEpisode, usePodcastState } from './store';

const PODCAST_FIELD = 'podcast';

const EpisodesList: React.FC = () => {
  const { activeShows } = usePodcastState();
  const [filters, setFilters] = useState<Filter<string>[]>([]);
  const fields = useMemo(
    () => [
      {
        key: PODCAST_FIELD,
        label: 'Podcast',
        type: 'multiselect' as const,
        icon: <LucideIcon.Podcast className="size-4" />,
        operators: [{ value: TYPE_OPERATOR, label: 'is any of' }],
        defaultOperator: TYPE_OPERATOR,
        options: activeShows.map((show) => ({ value: show.id, label: show.name })),
      },
    ],
    [activeShows],
  );
  const hasFilters = filters.length > 0;
  const showIds = filters.find((filter) => filter.field === PODCAST_FIELD)?.values;

  return (
    <Box className="size-full">
      <Container className="relative flex h-full flex-col" size="page">
        <ListPage data-testid="podcasts-page">
          <ListPage.Header>
            <PageHeader blurredBackground={false} sticky={false}>
              <PageHeader.Left>
                <PageHeader.Title>Podcasts</PageHeader.Title>
              </PageHeader.Left>
              <PageHeader.Actions>
                <PageHeader.ActionGroup>
                  {/* As on Posts: the filter button sits here until a filter is
                      applied, then the chips move into a row below. */}
                  {!hasFilters && (
                    <Filters
                      addButton={<Filters.Trigger />}
                      allowMultiple={false}
                      className="w-auto [&>button]:order-last"
                      fields={fields}
                      filters={filters}
                      keyboardShortcut="f"
                      popoverAlign="end"
                      showSearchInput={false}
                      onChange={setFilters}
                    />
                  )}
                  <Button asChild>
                    <Link
                      to="/editor/post"
                      onClick={() => startNewEpisode('/podcasts', showIds?.[0])}
                    >
                      <LucideIcon.Plus />
                      New episode
                    </Link>
                  </Button>
                </PageHeader.ActionGroup>
              </PageHeader.Actions>
            </PageHeader>
            {hasFilters && (
              <FilterBar>
                <Inline align="center" className="w-full" gap="sm">
                  <Filters
                    addButton={<Filters.Trigger />}
                    allowMultiple={false}
                    className="w-full sm:!pr-40 [&>button]:order-last"
                    clearButton={
                      <FilterBar.Actions>
                        <FilterBar.Action
                          className="hidden items-center lg:inline-flex"
                          type="button"
                          variant="ghost"
                          onClick={() => setFilters([])}
                        >
                          Clear
                        </FilterBar.Action>
                      </FilterBar.Actions>
                    }
                    fields={fields}
                    filters={filters}
                    keyboardShortcut="f"
                    popoverAlign="start"
                    showSearchInput={false}
                    showClearButton
                    onChange={setFilters}
                  />
                </Inline>
              </FilterBar>
            )}
          </ListPage.Header>
          <ListPage.Body>
            <EpisodeRows origin="/podcasts" showIds={showIds} />
          </ListPage.Body>
        </ListPage>
      </Container>
    </Box>
  );
};

export default EpisodesList;
