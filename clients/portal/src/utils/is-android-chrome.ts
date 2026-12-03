type NavigatorLike = Readonly<{
  userAgentData?: Readonly<{
    platform?: string;
  }>;
  userAgent: string;
}>;

const isAndroid = (navigator: NavigatorLike): boolean => {
  if (typeof navigator.userAgentData?.platform === 'string') {
    return navigator.userAgentData.platform === 'Android';
  }
  return /android/i.test(navigator.userAgent);
};

const isChrome = (navigator: Readonly<Pick<Navigator, 'userAgent'>>): boolean =>
  /chrome/i.test(navigator.userAgent);

export const isAndroidChrome = (navigator: NavigatorLike): boolean =>
  isAndroid(navigator) && isChrome(navigator);
