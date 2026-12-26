import { describe, expect, it } from 'vitest';
import { privateSiteUrl } from './site-frame-url';

function parts(address: string) {
  const url = new URL(address);
  return {
    page: `${url.origin}${url.pathname}`,
    grant: url.searchParams.get('grant'),
    r: url.searchParams.get('r'),
    hash: url.hash,
  };
}

describe('privateSiteUrl', () => {
  it('goes through /private/ with the grant and the page path and query', () => {
    expect(
      parts(
        privateSiteUrl(
          'https://example.com/',
          'https://example.com/p/abc/?member_status=free',
          'g1',
        ),
      ),
    ).toEqual({
      page: 'https://example.com/private/',
      grant: 'g1',
      r: '/p/abc/?member_status=free',
      hash: '',
    });
  });

  it('keeps the page hash after the query', () => {
    const address = privateSiteUrl(
      'https://example.com',
      'https://example.com/?v=modal-portal-settings#/portal/preview?page=signup&button=true',
      'g1',
    );

    expect(address.endsWith('#/portal/preview?page=signup&button=true')).toBe(true);
    expect(parts(address)).toMatchObject({
      r: '/?v=modal-portal-settings',
      hash: '#/portal/preview?page=signup&button=true',
    });
  });

  it('gives the path relative to a site in a subdirectory', () => {
    expect(
      parts(privateSiteUrl('https://example.com/blog/', 'https://example.com/blog/about/', 'g1')),
    ).toMatchObject({ page: 'https://example.com/blog/private/', r: '/about/' });
  });

  it('gives the root of a site in a subdirectory written without its trailing slash', () => {
    expect(
      parts(privateSiteUrl('https://example.com/blog/', 'https://example.com/blog?ref=x', 'g1')),
    ).toMatchObject({ page: 'https://example.com/blog/private/', r: '/?ref=x' });
  });
});
