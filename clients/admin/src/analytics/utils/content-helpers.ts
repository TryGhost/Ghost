// Shared content type definitions
export const CONTENT_TYPES = {
  POSTS: 'posts',
  PAGES: 'pages',
  POSTS_AND_PAGES: 'posts_and_pages',
  SOURCES: 'sources',
} as const;

export type ContentType = (typeof CONTENT_TYPES)[keyof typeof CONTENT_TYPES];

export const contentOptions = [
  { value: CONTENT_TYPES.POSTS_AND_PAGES, label: 'Posts & pages', column: 'Post or page' },
  { value: CONTENT_TYPES.POSTS, label: 'Posts', column: 'Post' },
  { value: CONTENT_TYPES.PAGES, label: 'Pages', column: 'Page' },
  { value: CONTENT_TYPES.SOURCES, label: 'Sources', column: 'Source' },
];

// Helper functions for content titles and descriptions
export const getContentTitle = (selectedContentType: ContentType) => {
  switch (selectedContentType) {
    case CONTENT_TYPES.POSTS:
      return 'Top posts';
    case CONTENT_TYPES.PAGES:
      return 'Top pages';
    case CONTENT_TYPES.SOURCES:
      return 'Top sources';
    default:
      return 'Top content';
  }
};

export function getContentMenuTitle(type: ContentType) {
  return type === CONTENT_TYPES.POSTS_AND_PAGES ? 'Top posts and pages' : getContentTitle(type);
}

export const getContentDescription = (
  selectedContentType: ContentType,
  rangeValue: number,
  getPeriodText: (range: number) => string,
) => {
  switch (selectedContentType) {
    case CONTENT_TYPES.POSTS:
      return `Your highest viewed posts ${getPeriodText(rangeValue)}`;
    case CONTENT_TYPES.PAGES:
      return `Your highest viewed pages ${getPeriodText(rangeValue)}`;
    case CONTENT_TYPES.POSTS_AND_PAGES:
      return `Your highest viewed posts or pages ${getPeriodText(rangeValue)}`;
    case CONTENT_TYPES.SOURCES:
      return `How readers found your site ${getPeriodText(rangeValue)}`;
    default:
      return `Your highest viewed posts or pages ${getPeriodText(rangeValue)}`;
  }
};

export const getGrowthContentDescription = (
  selectedContentType: ContentType,
  rangeValue: number,
  getPeriodText: (range: number) => string,
) => {
  switch (selectedContentType) {
    case CONTENT_TYPES.POSTS:
      return `Which posts drove the most growth ${getPeriodText(rangeValue)}`;
    case CONTENT_TYPES.PAGES:
      return `Which pages drove the most growth ${getPeriodText(rangeValue)}`;
    case CONTENT_TYPES.POSTS_AND_PAGES:
      return `Which posts or pages drove the most growth ${getPeriodText(rangeValue)}`;
    case CONTENT_TYPES.SOURCES:
      return `Which sources drove the most growth ${getPeriodText(rangeValue)}`;
    default:
      return `Which posts drove the most growth ${getPeriodText(rangeValue)}`;
  }
};
