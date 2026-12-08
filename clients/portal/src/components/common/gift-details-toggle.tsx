import type { GiftBenefit } from '../../utils/gift-subscriptions';
import CheckmarkIcon from '../../images/icons/checkmark.svg?react';
import { t } from '../../utils/i18n';

const ChevronIcon = () => (
  <svg
    aria-hidden="true"
    fill="none"
    stroke="currentColor"
    strokeLinecap="round"
    strokeLinejoin="round"
    strokeWidth="2.5"
    viewBox="0 0 24 24"
    xmlns="http://www.w3.org/2000/svg"
  >
    <polyline points="6 9 12 15 18 9" />
  </svg>
);

type GiftDetailsToggleProps = {
  description?: string | null | undefined;
  benefits?: (string | GiftBenefit | null)[] | null | undefined;
  showDetails: boolean;
  onToggle: () => void;
};

const GiftDetailsToggle = ({
  description,
  benefits,
  showDetails,
  onToggle,
}: GiftDetailsToggleProps) => {
  const visibleBenefits = (benefits || [])
    .map((benefit, index) => {
      const benefitName = typeof benefit === 'string' ? benefit : benefit?.name;
      const benefitKey =
        typeof benefit === 'string' ? benefit : benefit?.id || `gift-benefit-${index}`;

      if (!benefitName) {
        return null;
      }

      return (
        <div key={benefitKey} className="gh-portal-gift-checkout-benefit">
          <CheckmarkIcon aria-hidden="true" focusable="false" />
          <span>{benefitName}</span>
        </div>
      );
    })
    .filter(Boolean);

  if (!description && visibleBenefits.length === 0) {
    return null;
  }

  return (
    <>
      <div
        aria-hidden={!showDetails}
        className="gh-portal-gift-checkout-details"
        data-open={showDetails}
      >
        <div className="gh-portal-gift-checkout-details-inner">
          {description && (
            <p className="gh-portal-gift-checkout-details-description">{description}</p>
          )}
          {visibleBenefits.length > 0 && (
            <div className="gh-portal-gift-checkout-benefits">{visibleBenefits}</div>
          )}
        </div>
      </div>
      <button
        aria-expanded={showDetails}
        className={'gh-portal-gift-checkout-details-toggle' + (showDetails ? ' is-open' : '')}
        type="button"
        onClick={onToggle}
      >
        {showDetails ? t('Hide details') : t('Gift details')}
        <ChevronIcon />
      </button>
    </>
  );
};

export default GiftDetailsToggle;
