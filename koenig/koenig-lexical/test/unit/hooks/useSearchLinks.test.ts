import {act, renderHook} from '@testing-library/react';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {useSearchLinks} from '../../../src/hooks/useSearchLinks';
import type {LinkSearchGroup} from '../../../src/context/KoenigComposerContext';

function postsFor(term: string): LinkSearchGroup[] {
    return [{label: 'Posts', items: [{title: `Post about ${term}`, url: `https://example.com/${term}/`}]}];
}

// a searchLinks whose searches finish only when the test finishes them
function deferredSearchLinks() {
    const pending = new Map<string, (results: LinkSearchGroup[]) => void>();
    const searchLinks = vi.fn((term?: string) => {
        if (!term) {
            return Promise.resolve([]);
        }
        return new Promise<LinkSearchGroup[]>((resolve) => {
            pending.set(term, resolve);
        });
    });
    const finish = async (term: string) => {
        await act(async () => {
            pending.get(term)?.(postsFor(term));
        });
    };
    return {searchLinks, finish};
}

function labels(listOptions: ReturnType<typeof useSearchLinks>['listOptions']) {
    return listOptions.flatMap(group => group.items?.map(item => item.label) ?? []);
}

describe('useSearchLinks', () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('lists a URL as soon as it is typed', () => {
        const {searchLinks} = deferredSearchLinks();
        const {result, rerender} = renderHook(({query}) => useSearchLinks(query, searchLinks), {initialProps: {query: 'mailt'}});

        rerender({query: 'mailto:'});

        expect(result.current.isSearching).toBe(false);
        expect(labels(result.current.listOptions)).toEqual(['mailto:']);
    });

    it('is searching as soon as a search term is typed', async () => {
        const {searchLinks} = deferredSearchLinks();
        const {result, rerender} = renderHook(({query}) => useSearchLinks(query, searchLinks), {initialProps: {query: ''}});
        await act(async () => {});
        expect(result.current.isSearching).toBe(false);

        rerender({query: 't'});

        expect(result.current.isSearching).toBe(true);
    });

    it('lists the results of the search for the current term', async () => {
        const {searchLinks, finish} = deferredSearchLinks();
        const {result} = renderHook(({query}) => useSearchLinks(query, searchLinks), {initialProps: {query: 'ghost'}});

        await act(async () => {
            vi.runAllTimers();
        });
        await finish('ghost');

        expect(result.current.isSearching).toBe(false);
        expect(labels(result.current.listOptions)).toEqual(['Post about ghost']);
    });

    it('ignores a search that finishes after a URL is typed', async () => {
        const {searchLinks, finish} = deferredSearchLinks();
        const {result, rerender} = renderHook(({query}) => useSearchLinks(query, searchLinks), {initialProps: {query: 'htt'}});

        await act(async () => {
            vi.runAllTimers();
        });
        rerender({query: 'https://ghost.org/'});
        await finish('htt');

        expect(labels(result.current.listOptions)).toEqual(['https://ghost.org/']);
    });

    it('ignores a search for an earlier term that finishes after a later one', async () => {
        const {searchLinks, finish} = deferredSearchLinks();
        const {result, rerender} = renderHook(({query}) => useSearchLinks(query, searchLinks), {initialProps: {query: 'gh'}});

        await act(async () => {
            vi.runAllTimers();
        });
        rerender({query: 'ghost'});
        await act(async () => {
            vi.runAllTimers();
        });
        await finish('ghost');
        await finish('gh');

        expect(result.current.isSearching).toBe(false);
        expect(labels(result.current.listOptions)).toEqual(['Post about ghost']);
    });
});
