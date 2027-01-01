import type * as http from 'node:http';
import onHeaders from 'on-headers';

type SettingsCache = {
  get: (key: 'is_private' | 'llms_enabled') => unknown;
};

type UrlUtils = {
  urlFor: (context: { relativeUrl: string }) => string;
};

function appendHeaderValue(
  existingValue: http.OutgoingHttpHeader | undefined,
  newValue: string,
): string {
  if (!existingValue) {
    return newValue;
  }

  const raw = Array.isArray(existingValue) ? existingValue : [String(existingValue)];
  const values = raw.flatMap((value) => value.split(',').map((part) => part.trim()));

  if (values.includes(newValue)) {
    return raw.join(', ');
  }

  return raw.concat(newValue).join(', ');
}

export function createLlmsDiscovery({
  settingsCache,
  urlUtils,
}: {
  settingsCache: SettingsCache;
  urlUtils: UrlUtils;
}) {
  function isDiscoveryEnabled() {
    return !settingsCache.get('is_private') && settingsCache.get('llms_enabled') !== false;
  }

  return function llmsDiscovery(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    next: () => unknown,
  ) {
    if (!isDiscoveryEnabled()) {
      return next();
    }

    onHeaders(res, function addLlmsDiscoveryHeaders() {
      if (!isDiscoveryEnabled()) {
        return;
      }

      // Sites installed in a subdirectory serve these files under it, not at the domain root
      const llmsPath = urlUtils.urlFor({ relativeUrl: '/llms.txt' });
      const llmsFullPath = urlUtils.urlFor({ relativeUrl: '/llms-full.txt' });

      const linkHeader = appendHeaderValue(this.getHeader('Link'), `<${llmsPath}>; rel="llms-txt"`);
      this.setHeader(
        'Link',
        appendHeaderValue(linkHeader, `<${llmsFullPath}>; rel="llms-full-txt"`),
      );

      if (!this.getHeader('X-Llms-Txt')) {
        this.setHeader('X-Llms-Txt', llmsPath);
      }
    });

    next();
  };
}
