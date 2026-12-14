import AppContext from '../../app-context';
import { useContext } from 'react';
import { t } from '../../utils/i18n';

// Served by Ghost rather than bundled: Portal's UMD build inlines every asset.
export const getGiftCardTextureUrls = (siteUrl: string | null | undefined) => {
  if (!siteUrl) {
    return [];
  }

  const base = `${siteUrl.replace(/\/$/, '')}/gift/assets`;
  return [`${base}/gift-card-orb.webp`, `${base}/gift-card-noise.webp`];
};

export const preloadGiftCardTextures = (siteUrl: string | null | undefined) => {
  getGiftCardTextureUrls(siteUrl).forEach((url) => {
    new Image().src = url;
  });
};

type GiftCardProps = {
  cardRef?: React.Ref<HTMLDivElement> | undefined;
  duration?: string | null | undefined;
  tierName?: string | null | undefined;
  name?: string | null | undefined;
  toName?: string | null | undefined;
  fromName?: string | null | undefined;
  giftValue?: string | null | undefined;
  siteIcon?: string | null | undefined;
  siteTitle: string | null | undefined;
};

const GiftCard = ({
  cardRef,
  duration,
  tierName,
  name,
  toName,
  fromName,
  giftValue,
  siteIcon,
  siteTitle,
}: GiftCardProps) => {
  const { site } = useContext(AppContext);
  const [orbUrl, noiseUrl] = getGiftCardTextureUrls(site?.url);
  const cardStyle: (React.CSSProperties & Record<`--${string}`, string>) | undefined = orbUrl
    ? { '--gh-gift-orb': `url("${orbUrl}")`, '--gh-gift-noise': `url("${noiseUrl}")` }
    : undefined;
  const hasMeta = duration && tierName;
  const hasDetails = name || toName || fromName || giftValue;

  return (
    <div className="gh-portal-gift-checkout-card-frame">
      <div ref={cardRef} className="gh-portal-gift-checkout-card" style={cardStyle}>
        <div aria-hidden="true" className="gh-portal-gift-checkout-card-notch" />
        {hasMeta && (
          <div className="gh-portal-gift-checkout-card-meta">
            <div className="gh-portal-gift-checkout-card-duration" data-testid="gift-card-duration">
              {duration}
            </div>
            <div className="gh-portal-gift-checkout-card-tier">
              {t('{tierName} membership', { tierName })}
            </div>
          </div>
        )}
        {hasDetails && (
          <div className="gh-portal-gift-checkout-card-details">
            {name && (
              <div className="gh-portal-gift-checkout-card-detail">
                <div className="gh-portal-gift-checkout-card-detail-label">{t('Name')}</div>
                <div className="gh-portal-gift-checkout-card-detail-value">{name}</div>
              </div>
            )}
            {toName && (
              <div className="gh-portal-gift-checkout-card-detail">
                <div className="gh-portal-gift-checkout-card-detail-label">{t('To')}</div>
                <div className="gh-portal-gift-checkout-card-detail-value">{toName}</div>
              </div>
            )}
            {fromName && (
              <div className="gh-portal-gift-checkout-card-detail">
                <div className="gh-portal-gift-checkout-card-detail-label">{t('From')}</div>
                <div className="gh-portal-gift-checkout-card-detail-value">{fromName}</div>
              </div>
            )}
            {giftValue && (
              <div className="gh-portal-gift-checkout-card-detail">
                <div className="gh-portal-gift-checkout-card-detail-label">{t('Gift value')}</div>
                <div
                  className="gh-portal-gift-checkout-card-detail-value"
                  data-testid="gift-card-value"
                >
                  {giftValue}
                </div>
              </div>
            )}
          </div>
        )}
        <div className="gh-portal-gift-checkout-card-site">
          {siteIcon && (
            <img alt="" className="gh-portal-gift-checkout-card-site-icon" src={siteIcon} />
          )}
          <span className="gh-portal-gift-checkout-card-site-name">{siteTitle}</span>
        </div>
      </div>
    </div>
  );
};

export default GiftCard;
