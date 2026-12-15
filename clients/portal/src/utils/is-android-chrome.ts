type NavigatorUserAgent = Readonly<Pick<Navigator, 'userAgent'>>;
type AndroidNavigator = NavigatorUserAgent & {
  readonly userAgentData?: Readonly<{ platform?: string }>;
};

const isAndroid = (navigator: AndroidNavigator) => {
  if (typeof navigator.userAgentData?.platform === 'string') {
    return navigator.userAgentData.platform === 'Android';
  }
  return /android/i.test(navigator.userAgent);
};

const isChrome = (navigator: NavigatorUserAgent) => /chrome/i.test(navigator.userAgent);

export const isAndroidChrome = (navigator: AndroidNavigator) =>
  isAndroid(navigator) && isChrome(navigator);
