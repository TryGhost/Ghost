export function segmentPath(slug: string): string {
  return `/members/segments/${encodeURIComponent(slug)}`;
}
