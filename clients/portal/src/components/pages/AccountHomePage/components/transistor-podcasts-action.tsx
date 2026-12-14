import { t } from '../../../../utils/i18n';
import { isHttpUrl } from '../../../../utils/safe-url';
import type { TransistorPortalSettings } from '../../../../types/site';

export const TransistorPodcastsActionStyles = `
    .gh-portal-action-transistor {
        animation: fadeIn 0.3s ease-in-out;
    }

    @keyframes fadeIn {
        from {
            opacity: 0;
        }
        to {
            opacity: 1;
        }
    }

    .gh-portal-action-transistor .gh-portal-list-detail p {
        word-break: break-word;
    }
`;

export const TRANSISTOR_DEFAULTS = {
  heading: 'Podcasts',
  description: 'Access your RSS feeds',
  button_text: 'Manage',
  url_template: 'https://partner.transistor.fm/ghost/{memberUuid}',
};

/**
 * Builds the member's Transistor link from a URL template. Only http and https
 * links are used; anything else falls back to the default template.
 */
export function getTransistorUrl(urlTemplate: unknown, memberUuid: string) {
  const url =
    typeof urlTemplate === 'string' ? urlTemplate.replace('{memberUuid}', memberUuid) : '';

  if (isHttpUrl(url)) {
    return new URL(url).href;
  }

  return TRANSISTOR_DEFAULTS.url_template.replace('{memberUuid}', memberUuid);
}

type TransistorPodcastsActionProps = {
  hasPodcasts: boolean | undefined;
  memberUuid: string | null | undefined;
  settings?: TransistorPortalSettings | undefined;
};

const TransistorPodcastsAction = ({
  hasPodcasts,
  memberUuid,
  settings = {},
}: TransistorPodcastsActionProps) => {
  if (!hasPodcasts || !memberUuid) {
    return null;
  }

  const isValidUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    memberUuid,
  );

  if (!isValidUuid) {
    return null;
  }

  // Translate default strings for i18n; custom admin-configured strings are displayed as-is
  const isDefault = (value: string | null | undefined, key: keyof typeof TRANSISTOR_DEFAULTS) =>
    !value || value === TRANSISTOR_DEFAULTS[key];
  const heading = isDefault(settings.heading, 'heading') ? t('Podcasts') : settings.heading;
  const description = isDefault(settings.description, 'description')
    ? t('Access your RSS feeds')
    : settings.description;
  const buttonText = isDefault(settings.button_text, 'button_text')
    ? t('Manage')
    : settings.button_text;
  const transistorUrl = getTransistorUrl(settings.url_template, memberUuid);

  return (
    <section className="gh-portal-action-transistor">
      <div className="gh-portal-list-detail">
        <h3>{heading}</h3>
        <p>{description}</p>
      </div>
      <a
        className="gh-portal-btn gh-portal-btn-list"
        href={transistorUrl}
        rel="noopener noreferrer"
        target="_parent"
      >
        {buttonText}
      </a>
    </section>
  );
};

export default TransistorPodcastsAction;
