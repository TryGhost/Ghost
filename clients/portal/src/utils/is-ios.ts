export const isIos = (
  navigator: Readonly<Pick<Navigator, 'maxTouchPoints' | 'platform' | 'userAgent'>>,
): boolean =>
  /iPad|iPhone|iPod/.test(navigator.userAgent) ||
  // Checks for modern iPads (iPadOS) which mimic macOS
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
