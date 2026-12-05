import staffEmailLayout from './layout';
import { type Geolocate, geolocateWithGeojs, getDeviceDetails } from './sign-in-code';

/** A change to a staff user's two-step verification, which they are always told about */
export type TwoFactorChange = 'enabled' | 'disabled' | 'backup_codes' | 'reset';

export type TwoFactorNoticeMessage = {
  email: string;
  change: TwoFactorChange;
  /** Where the change was made: the user's own browser, or the Administrator's for a reset */
  userAgent: string | null;
  ipAddress: string | null;
  /** Who reset it, for `reset` */
  actorName?: string;
};

export type TwoFactorNoticeEmailDeps = {
  mailer: { send(message: { to: string; subject: string; html: string }): Promise<unknown> };
  t: (key: string, options?: Record<string, unknown>) => string;
  getSiteTitle(): string;
  getSiteLogo(): string;
  getSiteUrl(): string;
  geolocate?: Geolocate;
};

const TEXT_STYLE =
  "font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif, 'Apple Color Emoji', 'Segoe UI Emoji', 'Segoe UI Symbol'; font-size: 16px; color: #3A464C; font-weight: normal; line-height: 24px; margin: 0;";
const HEADING_STYLE =
  "font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif, 'Apple Color Emoji', 'Segoe UI Emoji', 'Segoe UI Symbol'; font-size: 20px; color: #15212A; font-weight: 600; line-height: 24px; margin: 0; margin-bottom: 15px; margin-top: 50px;";
const CELL_STYLE =
  "font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif, 'Apple Color Emoji', 'Segoe UI Emoji', 'Segoe UI Symbol'; font-size: 14px; vertical-align: top;";

const escapeHtml = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!,
  );

/** Emails a staff user when their two-step verification changes */
export function createTwoFactorNoticeEmail(deps: TwoFactorNoticeEmailDeps) {
  const geolocate = deps.geolocate ?? geolocateWithGeojs;

  return async function sendTwoFactorNotice({
    email,
    change,
    userAgent,
    ipAddress,
    actorName,
  }: TwoFactorNoticeMessage): Promise<void> {
    const { t } = deps;
    const siteTitle = deps.getSiteTitle();
    const vars = { siteTitle, interpolation: { escapeValue: false } };
    const copy: Record<TwoFactorChange, { subject: string; heading: string; body: string }> = {
      enabled: {
        subject: t('Two-step verification is on for {siteTitle}', vars),
        heading: t('Two-step verification is on'),
        body: t(
          "You turned on two-step verification for your staff account on {siteTitle}. When you sign in, you'll enter a code from your authenticator app.",
          vars,
        ),
      },
      disabled: {
        subject: t('Two-step verification is off for {siteTitle}', vars),
        heading: t('Two-step verification is off'),
        body: t(
          'You turned off two-step verification for your staff account on {siteTitle}, and signed out everywhere else.',
          vars,
        ),
      },
      backup_codes: {
        subject: t('New backup codes for {siteTitle}', vars),
        heading: t('New backup codes'),
        body: t(
          'You made new backup codes for your staff account on {siteTitle}. Your old backup codes no longer work.',
          vars,
        ),
      },
      reset: {
        subject: t('Two-step verification was reset for {siteTitle}', vars),
        heading: t('Two-step verification was reset'),
        body: t(
          '{actorName} reset two-step verification for your staff account on {siteTitle}, and signed you out. Sign in again with your password to set it up.',
          { ...vars, actorName },
        ),
      },
    };
    const { subject, heading, body } = copy[change];

    const siteUrl = deps.getSiteUrl();
    const siteDomain = siteUrl.match(/^https?:\/\/([^/:?#]+)(?:[/:?#]|$)/i)?.[1];
    const details = await getDeviceDetails(userAgent, ipAddress, geolocate);
    const detail = (label: string, value: string) =>
      `<p style="${TEXT_STYLE} margin-bottom: 4px;">${label} <strong style="font-weight: 600;">${escapeHtml(value)}</strong></p>`;

    const content = `
                    <tr>
                      <td style="${CELL_STYLE}">
                        <p style="${HEADING_STYLE}">${escapeHtml(heading)}</p>
                        <p style="${TEXT_STYLE} margin-bottom: 24px;">${escapeHtml(body)}</p>
                        ${details.device ? detail(t('Device:'), details.device) : ''}
                        ${detail(t('Where:'), details.location)}
                        ${detail(t('When:'), details.time)}
                        <p style="${TEXT_STYLE} margin-bottom: 11px; margin-top: 24px;">${escapeHtml(t("If this wasn't you, contact the site Owner or an Administrator straight away."))}</p>
                      </td>
                    </tr>
`;

    await deps.mailer.send({
      to: email,
      subject,
      html: staffEmailLayout({
        title: escapeHtml(subject),
        preheader: escapeHtml(body),
        content,
        siteLogo: deps.getSiteLogo(),
        siteUrl,
        siteDomain,
        email,
      }),
    });
  };
}
