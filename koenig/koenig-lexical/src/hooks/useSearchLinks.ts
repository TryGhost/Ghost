import EarthIcon from '../assets/icons/kg-earth.svg?react';
import React from 'react';
import debounce from 'lodash/debounce';
import type {LinkSearchGroup} from '../context/KoenigComposerContext';

const DEBOUNCE_MS = 100;
const URL_QUERY_REGEX = /^http|^#|^\/|^mailto:|^tel:/;

type ListItemType = 'url' | 'no-results' | 'internal' | 'default';

interface ListItem {
    label: string;
    value: string | null;
    Icon?: React.ComponentType;
    metaText?: string;
    MetaIcon?: React.ComponentType;
    metaIconTitle?: string;
    highlight?: boolean;
    type: ListItemType;
}

interface ListOption {
    label: string;
    items?: ListItem[];
}

function urlQueryOptions(query: string): ListOption[] {
    return [{
        label: 'Link to web page',
        items: [{
            label: query,
            value: query,
            Icon: EarthIcon,
            highlight: false,
            type: 'url'
        }]
    }];
}

function defaultNoResultOptions(): ListOption[] {
    return [{
        label: 'Link to web page',
        items: [{
            label: `Enter URL to create link`,
            value: null,
            Icon: EarthIcon,
            highlight: false,
            type: 'no-results'
        }]
    }];
}

function convertSearchResultsToListOptions(results: LinkSearchGroup[] | undefined, {noResultOptions, type}: {noResultOptions?: () => ListOption[]; type?: 'default'} = {}): ListOption[] {
    if (!results || !results.length) {
        return (noResultOptions || defaultNoResultOptions)();
    }

    return results.map((result) => {
        const items = result.items.map((item): ListItem => {
            return {
                label: item.title,
                value: item.url,
                Icon: item.Icon,
                metaText: item.metaText,
                MetaIcon: item.MetaIcon,
                metaIconTitle: item.metaIconTitle,
                type: type || 'internal'
            };
        });

        return {...result, items};
    });
}

interface SearchResults {
    term: string;
    listOptions: ListOption[];
}

// Lists the links that match a query: a "Link to web page" option for a URL,
// the results of a debounced search for other text, or the default links for an
// empty query. A URL's option and the searching state come from the query
// itself, so they're never left over from an earlier query
export const useSearchLinks = (query: string, searchLinks: (term?: string) => Promise<LinkSearchGroup[] | undefined>, {noResultOptions}: {noResultOptions?: () => ListOption[]} = {}) => {
    const [defaultListOptions, setDefaultListOptions] = React.useState<ListOption[] | null>(null);
    const [searchResults, setSearchResults] = React.useState<SearchResults | null>(null);
    // the term of the search whose results the list is waiting for, if any
    const pendingTermRef = React.useRef<string | null>(null);

    const isUrlQuery = URL_QUERY_REGEX.test(query);

    const search = React.useMemo(() => {
        return async function _search(term: string) {
            const results = await searchLinks(term);

            // searchLinks returns undefined for a search that a later one
            // cancelled, and a search for another term finishes after the
            // query has moved on; neither is for the list being shown
            if (results === undefined || term !== pendingTermRef.current) {
                return;
            }

            setSearchResults({term, listOptions: convertSearchResultsToListOptions(results, {noResultOptions})});
        };
    }, [searchLinks, noResultOptions]);

    const debouncedSearch = React.useMemo(() => {
        return debounce(search, DEBOUNCE_MS);
    }, [search]);

    // Fetch default search results when first rendering
    React.useEffect(() => {
        const fetchDefaultOptions = async () => {
            const results = await searchLinks();
            setDefaultListOptions(convertSearchResultsToListOptions(results, {type: 'default'}));
        };

        fetchDefaultOptions().catch(console.error);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    React.useEffect(() => {
        if (!query || isUrlQuery) {
            pendingTermRef.current = null;
            debouncedSearch.cancel();
            return;
        }

        pendingTermRef.current = query;
        debouncedSearch(query);
    }, [query, isUrlQuery, debouncedSearch]);

    React.useEffect(() => {
        return () => debouncedSearch.cancel();
    }, [debouncedSearch]);

    const urlListOptions = React.useMemo(() => {
        return isUrlQuery ? urlQueryOptions(query) : null;
    }, [query, isUrlQuery]);

    if (!query) {
        return {
            isSearching: defaultListOptions === null,
            listOptions: defaultListOptions ?? []
        };
    }

    if (urlListOptions) {
        return {
            isSearching: false,
            listOptions: urlListOptions
        };
    }

    // while searching, keep showing the last results so the list doesn't flash empty
    return {
        isSearching: searchResults?.term !== query,
        listOptions: searchResults?.listOptions ?? []
    };
};
