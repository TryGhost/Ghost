import APAvatar from '@components/global/ap-avatar';
import ActivityItem from '@components/activities/activity-item';
import FollowButton from '@components/global/follow-button';
import ProfilePreviewHoverCard from '../global/profile-preview-hover-card';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActorProperties } from '@tryghost/admin-x-framework/api/activitypub';
import {
  Button,
  Input,
  LoadingIndicator,
  NoValueLabel,
  NoValueLabelIcon,
} from '@tryghost/shade/components';
import { H4 } from '@tryghost/shade/primitives';
import { type HashtagSearchResult } from '@src/api/activitypub';
import { LucideIcon } from '@tryghost/shade/utils';
import { SuggestedProfiles } from '../global/suggested-profiles';
import { getHashtagPath, normalizeHashtag, parseHashtagQuery } from '@src/utils/hashtags';
import {
  useAccountForUser,
  useHashtagSupportForUser,
  useSearchForUser,
  useSuggestedProfilesForUser,
  useTopicsForUser,
} from '@hooks/use-activity-pub-queries';
import { useDebounce } from 'use-debounce';
import { useNavigateWithBasePath } from '@src/hooks/use-navigate-with-base-path';

interface AccountSearchResult {
  id: string;
  name: string;
  handle: string;
  avatarUrl: string;
  followedByMe: boolean;
  blockedByMe: boolean;
  domainBlockedByMe: boolean;
}

interface TopicSearchResult {
  slug: string;
  name: string;
}

type SearchResult =
  | { type: 'topic'; data: TopicSearchResult }
  | { type: 'hashtag'; data: HashtagSearchResult }
  | { type: 'account'; data: AccountSearchResult };

interface SearchProps {
  onOpenChange?: (open: boolean) => void;
  query: string;
  setQuery: (query: string) => void;
}

const STICKY_HEADER_HEIGHT = 80;

const Search: React.FC<SearchProps> = ({ onOpenChange, query, setQuery }) => {
  const queryInputRef = useRef<HTMLInputElement>(null);
  const itemRefs = useRef<(HTMLDivElement | null)[]>([]);
  const lastKeyPressRef = useRef(0);

  const navigate = useNavigateWithBasePath();
  const [debouncedQuery] = useDebounce(query, 300);

  const shouldSearch = query.length >= 2;

  const { searchQuery, updateAccountSearchResult: updateResult } = useSearchForUser(
    'index',
    shouldSearch ? debouncedQuery : '',
  );
  const { data, isFetching, isFetched } = searchQuery;

  const { suggestedProfilesQuery } = useSuggestedProfilesForUser('index', 5);
  const { data: suggestedProfilesData, isLoading: isLoadingSuggestedProfiles } =
    suggestedProfilesQuery;

  const hasSuggestedProfiles =
    isLoadingSuggestedProfiles || (suggestedProfilesData && suggestedProfilesData.length > 0);

  const { topicsQuery } = useTopicsForUser();
  const { data: topicsData } = topicsQuery;

  const currentAccountQuery = useAccountForUser('index', 'me');
  const { data: currentUser } = currentAccountQuery;

  const hashtagsSupported = useHashtagSupportForUser();
  const [displayResults, setDisplayResults] = useState<AccountSearchResult[]>([]);
  const [displayHashtags, setDisplayHashtags] = useState<HashtagSearchResult[]>([]);
  const [lastResultState, setLastResultState] = useState<'results' | 'none' | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);

  // Filter topics client-side
  const matchingTopics = useMemo(() => {
    const topics = topicsData?.topics || [];

    if (!shouldSearch || topics.length === 0) {
      return [];
    }

    const normalizedQuery = query.toLowerCase();

    return topics.filter((topic) => {
      if (topic.slug === 'following') {
        return false;
      }

      return (
        topic.name.toLowerCase().startsWith(normalizedQuery) ||
        topic.slug.toLowerCase().startsWith(normalizedQuery)
      );
    });
  }, [query, shouldSearch, topicsData?.topics]);

  // A query like "#foo" can always be opened as a hashtag, even when the
  // server didn't return it, unless the service has no hashtag support. It's
  // listed first, followed by the server's hashtag results.
  const matchingHashtags = useMemo(() => {
    const typedHashtag = shouldSearch && hashtagsSupported ? parseHashtagQuery(query) : null;

    if (!typedHashtag) {
      return displayHashtags;
    }

    return [
      { name: typedHashtag },
      ...displayHashtags.filter((hashtag) => normalizeHashtag(hashtag.name) !== typedHashtag),
    ];
  }, [displayHashtags, hashtagsSupported, query, shouldSearch]);

  // Merge hashtags, topics and accounts into a single list
  const searchResults: SearchResult[] = useMemo(
    () => [
      ...matchingHashtags.map((hashtag) => ({ type: 'hashtag' as const, data: hashtag })),
      ...matchingTopics.map((topic) => ({ type: 'topic' as const, data: topic })),
      ...displayResults.map((account) => ({ type: 'account' as const, data: account })),
    ],
    [matchingHashtags, matchingTopics, displayResults],
  );

  useEffect(() => {
    if (!shouldSearch) {
      setDisplayResults([]);
      setDisplayHashtags([]);
      setLastResultState(null);
      return;
    }

    if (!isFetched) {
      return;
    }

    const accounts = data?.accounts ?? [];
    const hashtags = data?.hashtags ?? [];

    setDisplayResults(accounts);
    setDisplayHashtags(hashtags);
    setLastResultState(accounts.length > 0 || hashtags.length > 0 ? 'results' : 'none');
    setSelectedIndex(0);
  }, [data?.accounts, data?.hashtags, isFetched, shouldSearch]);

  const showLoading = isFetching && shouldSearch;
  const showSuggested =
    query.length < 2 ||
    (!lastResultState &&
      shouldSearch &&
      matchingTopics.length === 0 &&
      matchingHashtags.length === 0);
  const showNoResults =
    !showSuggested &&
    lastResultState === 'none' &&
    matchingTopics.length === 0 &&
    matchingHashtags.length === 0;
  const showSearchResults =
    !showSuggested &&
    (displayResults.length > 0 || matchingTopics.length > 0 || matchingHashtags.length > 0);

  // Focus input on mount
  useEffect(() => {
    queryInputRef.current?.focus();
  }, []);

  // Scroll selected item into view
  useEffect(() => {
    const element = itemRefs.current[selectedIndex];
    if (!element) {
      return;
    }

    const container =
      element.closest('[data-radix-scroll-area-viewport]') || element.closest('.overflow-y-auto');
    if (!container) {
      element.scrollIntoView({ block: 'nearest' });

      return;
    }

    const containerRect = container.getBoundingClientRect();
    const elementRect = element.getBoundingClientRect();

    if (elementRect.top < containerRect.top + STICKY_HEADER_HEIGHT) {
      container.scrollTo({
        top: container.scrollTop - (containerRect.top + STICKY_HEADER_HEIGHT - elementRect.top),
        behavior: 'smooth',
      });
    } else if (elementRect.bottom > containerRect.bottom - STICKY_HEADER_HEIGHT) {
      container.scrollTo({
        top:
          container.scrollTop + (elementRect.bottom - containerRect.bottom + STICKY_HEADER_HEIGHT),
        behavior: 'smooth',
      });
    }
  }, [selectedIndex]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (!showSearchResults || searchResults.length === 0) {
      return;
    }

    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();

      // Throttle rapid key presses
      const now = Date.now();
      if (now - lastKeyPressRef.current < 50) {
        return;
      }
      lastKeyPressRef.current = now;

      if (e.key === 'ArrowDown') {
        setSelectedIndex((prev) => (prev + 1) % searchResults.length);
      } else {
        setSelectedIndex((prev) => (prev - 1 + searchResults.length) % searchResults.length);
      }
    } else if (e.key === 'Enter') {
      const item = searchResults[selectedIndex];
      if (!item) {
        return;
      }

      e.preventDefault();
      onOpenChange?.(false);

      if (item.type === 'topic') {
        navigate(`/explore/${item.data.slug}`);
      } else if (item.type === 'hashtag') {
        navigate(getHashtagPath(item.data.name));
      } else {
        navigate(`/profile/${item.data.handle}`);
      }
    }
  };

  return (
    <>
      <div className='sticky -top-6 z-30 -mt-6 flex h-[72px] shrink-0 items-center gap-2 bg-white pt-3 pb-2 before:pointer-events-none before:absolute before:-inset-x-6 before:bottom-0 before:h-0 before:border-b before:border-b-gray-200 before:content-[""] dark:bg-surface-elevated-2 dark:before:border-b-gray-950'>
        <LucideIcon.Search className="text-gray-600" size={18} strokeWidth={1.5} />
        <Input
          ref={queryInputRef}
          autoComplete="off"
          className="flex h-10 w-full items-center rounded-lg border-0 bg-transparent px-0 py-1.5 text-lg !shadow-none !outline-none focus-visible:!border-0 focus-visible:bg-transparent focus-visible:!shadow-none focus-visible:!ring-0 focus-visible:!outline-0 dark:bg-surface-elevated-2 dark:text-white dark:placeholder:text-gray-800"
          placeholder="Search by name, handle, or URL..."
          title="Search"
          type="text"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            // The typed hashtag and topics follow the query right away, before
            // new results arrive, so the selection starts over with it
            setSelectedIndex(0);
          }}
          onKeyDown={handleKeyDown}
        />
        {showLoading && (
          <LoadingIndicator className="absolute! right-0 mr-0.5 shrink-0" size="sm" />
        )}
      </div>
      <div className="h-full">
        {showNoResults && (
          <div className="flex h-full items-center justify-center pb-14">
            <NoValueLabel>
              <NoValueLabelIcon>
                <LucideIcon.UserRound />
              </NoValueLabelIcon>
              No users matching this handle or account URL
            </NoValueLabel>
          </div>
        )}
        {showSearchResults && (
          <div className="mt-[-14px] pb-2">
            {searchResults.map((item, index) => {
              const isSelected = index === selectedIndex;

              if (item.type === 'hashtag') {
                return (
                  <div
                    key={`hashtag-${item.data.name}`}
                    ref={(el) => (itemRefs.current[index] = el)}
                  >
                    <ActivityItem
                      isSelected={isSelected}
                      onClick={() => {
                        onOpenChange?.(false);
                        navigate(getHashtagPath(item.data.name));
                      }}
                    >
                      <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-gray-100 dark:bg-gray-900">
                        <LucideIcon.Hash
                          className="text-gray-700 dark:text-gray-500"
                          size={18}
                          strokeWidth={1.5}
                        />
                      </div>
                      <div className="break-anywhere flex flex-col">
                        <span className="line-clamp-1 font-semibold text-black dark:text-white">
                          #{item.data.name}
                        </span>
                        <span className="text-sm text-gray-700 dark:text-gray-600">Hashtag</span>
                      </div>
                    </ActivityItem>
                  </div>
                );
              }

              if (item.type === 'topic') {
                return (
                  <div key={item.data.slug} ref={(el) => (itemRefs.current[index] = el)}>
                    <ActivityItem
                      isSelected={isSelected}
                      onClick={() => {
                        onOpenChange?.(false);
                        navigate(`/explore/${item.data.slug}`);
                      }}
                    >
                      <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-gray-100 dark:bg-gray-900">
                        <LucideIcon.Globe
                          className="text-gray-700 dark:text-gray-500"
                          size={18}
                          strokeWidth={1.5}
                        />
                      </div>
                      <div className="flex flex-col">
                        <span className="font-semibold text-black dark:text-white">
                          {item.data.name}
                        </span>
                        <span className="text-sm text-gray-700 dark:text-gray-600">Topic</span>
                      </div>
                    </ActivityItem>
                  </div>
                );
              }

              const account = item.data;
              const isCurrentUser = account.handle === currentUser?.handle;

              return (
                <ProfilePreviewHoverCard
                  key={account.id}
                  actor={account as unknown as ActorProperties}
                  align="center"
                  isCurrentUser={isCurrentUser}
                  side="left"
                >
                  <div ref={(el) => (itemRefs.current[index] = el)}>
                    <ActivityItem
                      isSelected={isSelected}
                      onClick={() => {
                        onOpenChange?.(false);
                        navigate(`/profile/${account.handle}`);
                      }}
                    >
                      <APAvatar
                        author={{
                          icon: { url: account.avatarUrl },
                          name: account.name,
                          handle: account.handle,
                        }}
                      />
                      <div className="break-anywhere flex flex-col">
                        <span className="line-clamp-1 font-semibold text-black dark:text-white">
                          {account.name}
                        </span>
                        <span className="line-clamp-1 text-sm text-gray-700 dark:text-gray-600">
                          {account.handle}
                        </span>
                      </div>
                      {account.blockedByMe || account.domainBlockedByMe ? (
                        <Button
                          className="pointer-events-none ml-auto min-w-[90px]"
                          variant="destructive"
                        >
                          Blocked
                        </Button>
                      ) : !isCurrentUser ? (
                        <FollowButton
                          className="ml-auto"
                          following={account.followedByMe}
                          handle={account.handle}
                          type="secondary"
                          onFollow={() => updateResult(account.id, { followedByMe: true })}
                          onUnfollow={() => updateResult(account.id, { followedByMe: false })}
                        />
                      ) : null}
                    </ActivityItem>
                  </div>
                </ProfilePreviewHoverCard>
              );
            })}
          </div>
        )}
        {showSuggested && hasSuggestedProfiles && (
          <>
            <H4>More people to follow</H4>
            <SuggestedProfiles onOpenChange={onOpenChange} />
          </>
        )}
      </div>
    </>
  );
};

export default Search;
