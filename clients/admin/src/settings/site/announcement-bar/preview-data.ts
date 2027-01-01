// The announcement bar settings a preview asks the site to apply, shared by both previews

export const getPreviewData = (
  announcementBackgroundColor?: string,
  announcementContent?: string,
  visibility?: string[],
) => {
  const params = new URLSearchParams();
  params.append('announcement_bg', announcementBackgroundColor || 'accent');
  params.append('announcement', announcementContent || '');
  if (visibility && visibility.length > 0) {
    params.append('announcement_vis', visibility?.join(',') || '');
  }
  return params.toString();
};

export type AnnouncementBarSettings = {
  announcementBackgroundColor?: string;
  announcementContent?: string;
  url: string;
  visibility?: string[];
};
