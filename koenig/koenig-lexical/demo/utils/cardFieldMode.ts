// Where the demo's editors keep card fields: `?cardFields=slots` or
// `?cardFields=nested` on a page's URL, or else the VITE_CARD_FIELD_MODE the
// dev server was started with, which is how the acceptance tests run the
// whole suite one way or the other. Nested editors are the default, as they
// are for a host that passes nothing.
export function getDemoCardFieldMode(searchParams: URLSearchParams): 'nested' | 'slots' {
    const mode = searchParams.get('cardFields') ?? import.meta.env.VITE_CARD_FIELD_MODE;
    return mode === 'slots' ? 'slots' : 'nested';
}
