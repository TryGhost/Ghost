// THROWAWAY PROTOTYPE: podcasts rolled into Posts. Episodes are a view of the
// Posts list, so there is no Podcasts area of its own. The filter bar is the
// real one the Posts list uses, with a "Podcast" filter added beside Tag and
// Author. The rows are mock episodes, so only Podcast and post type change them.
import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from '@tryghost/admin-x-framework';
import { useCurrentUser } from '@tryghost/admin-x-framework/api/current-user';
import { Button } from '@tryghost/shade/components';
import { Box, Container, Inline } from '@tryghost/shade/primitives';
import { ListPage } from '@tryghost/shade/page-templates';
import { type Filter, FilterBar, Filters, PageHeader } from '@tryghost/shade/patterns';
import { LucideIcon } from '@tryghost/shade/utils';
import { TYPE_OPERATOR } from '@/posts/list/post-filter-query';
import { usePostFilterFields } from '@/posts/list/use-post-filter-fields';
import { EpisodeRows } from './episode-rows';
import {
  PODCAST_FILTER_FIELD,
  startNewPost,
  clearPodcastFilterHandoff,
  peekPodcastFilterHandoff,
  usePodcastState,
} from './store';

const PODCAST_FIELD = PODCAST_FILTER_FIELD;

const PostsEpisodes: React.FC = () => {
  const navigate = useNavigate();
  const { activeShows } = usePodcastState();
  const { data: currentUser } = useCurrentUser();
  const [filters, setFilters] = useState<Filter<string>[]>(() => [
    {
      id: PODCAST_FIELD,
      field: PODCAST_FIELD,
      operator: TYPE_OPERATOR,
      values: peekPodcastFilterHandoff() ?? activeShows.map((show) => show.id),
    },
  ]);
  const fields = usePostFilterFields('posts', currentUser);
  useEffect(() => clearPodcastFilterHandoff(), []);
  const showIds = filters.find((filter) => filter.field === PODCAST_FIELD)?.values;
  const statuses = filters.find((filter) => filter.field === 'type')?.values;

  // A post is an episode by belonging to a podcast, the way it belongs to a tag.
  // Without the Podcast filter this is no longer the Episodes view, so it becomes
  // the real Posts list.
  const changeFilters = (next: Filter<string>[]) => {
    const showsEpisodes = next.some(
      (filter) => filter.field === PODCAST_FIELD && filter.values.length > 0,
    );
    if (!showsEpisodes) {
      void navigate('/posts');
      return;
    }
    setFilters(next);
  };

  return (
    <Box className="size-full">
      <Container className="relative flex h-full flex-col" size="page">
        <ListPage data-testid="posts-episodes-page">
          <ListPage.Header>
            <PageHeader blurredBackground={false} sticky={false}>
              <PageHeader.Left>
                <PageHeader.Title>Posts</PageHeader.Title>
              </PageHeader.Left>
              <PageHeader.Actions>
                <PageHeader.ActionGroup>
                  <Button asChild>
                    <Link to="/editor/post" onClick={() => startNewPost('/posts-episodes')}>
                      <LucideIcon.Plus />
                      New post
                    </Link>
                  </Button>
                </PageHeader.ActionGroup>
              </PageHeader.Actions>
            </PageHeader>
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
                        onClick={() => changeFilters([])}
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
                  onChange={changeFilters}
                />
              </Inline>
            </FilterBar>
          </ListPage.Header>
          <ListPage.Body>
            <EpisodeRows origin="/posts-episodes" showIds={showIds} statuses={statuses} />
          </ListPage.Body>
        </ListPage>
      </Container>
    </Box>
  );
};

export default PostsEpisodes;
