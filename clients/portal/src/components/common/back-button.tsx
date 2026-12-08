import type { MouseEventHandler, ReactNode } from 'react';
import LeftArrowIcon from '../../images/icons/arrow-left.svg?react';
import { t } from '../../utils/i18n';

export const BackButtonStyles = `
    .gh-portal-btn-back,
    .gh-portal-btn-back:hover {
        box-shadow: none;
        position: relative;
        height: unset;
        min-width: unset;
        position: fixed;
        top: 29px;
        left: 20px;
        background: none;
        padding: 8px;
        margin: 0;
        box-shadow: none;
        color: var(--grey3);
        border: none;
        z-index: 10000;
    }
    html[dir="rtl"] .gh-portal-btn-back {
        right: 20px;
        left: unset;
    }
    @media (max-width: 480px) {
        .gh-portal-btn-back,
        .gh-portal-btn-back:hover {
            left: 16px;
        }
        html[dir="rtl"] .gh-portal-btn-back {
            right: 16px;
            left: unset;
        }
    }

    .gh-portal-btn-back:hover {
        color: var(--grey1);
        transform: translateX(-4px);
    }

    .gh-portal-btn-back svg {
        width: 17px;
        height: 17px;
        margin-top: 1px;
        margin-inline-end: 2px;
    }
    html[dir="rtl"] .gh-portal-btn-back svg {
        transform: scaleX(-1);
    }
`;

type BackButtonProps = {
  brandColor?: string;
  label?: ReactNode;
  hidden?: boolean;
  onClick: MouseEventHandler<HTMLButtonElement>;
};

function ActionButton({ brandColor, label = null, hidden = false, onClick }: BackButtonProps) {
  if (hidden) {
    return null;
  }

  if (label === null) {
    label = t('Back');
  }

  return (
    <button
      className="gh-portal-btn gh-portal-btn-back"
      style={brandColor ? { color: brandColor } : undefined}
      type="button"
      onClick={(e) => onClick(e)}
    >
      <LeftArrowIcon /> {label}
    </button>
  );
}

export default ActionButton;
