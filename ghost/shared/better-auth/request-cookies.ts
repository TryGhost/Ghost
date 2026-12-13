/** One `name=value` pair of a Cookie header, as sent */
export type CookiePair = { name: string; value: string; pair: string };

/** The Cookie header's pairs in wire form, duplicates and all, unlike parseCookies */
export function cookiePairs(header: string | null | undefined): CookiePair[] {
  return (header ?? '')
    .split(';')
    .map((pair) => pair.trim())
    .filter(Boolean)
    .map((pair) => {
      const eq = pair.indexOf('=');
      return {
        pair,
        name: (eq === -1 ? pair : pair.slice(0, eq)).trim(),
        value: eq === -1 ? '' : pair.slice(eq + 1).trim(),
      };
    });
}

/** A pair's value as parseCookies reads it */
export function decodeCookieValue(value: string): string {
  const unquoted = value.startsWith('"') ? value.slice(1, -1) : value;
  try {
    return decodeURIComponent(unquoted);
  } catch {
    return unquoted;
  }
}

/** Headers carrying only these pairs, in wire form: parseCookies decodes values, which Headers can reject */
export const cookieHeaders = (pairs: CookiePair[]): Headers =>
  new Headers({ cookie: pairs.map(({ pair }) => pair).join('; ') });

/** Outcome of choosing between copies of one cookie name, for the log line */
export const duplicateOutcome = (valid: number) =>
  valid === 1 ? 'one valid' : valid === 0 ? 'none valid' : 'several valid';
