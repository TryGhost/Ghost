import type { CSSProperties, MouseEventHandler, ReactNode } from 'react';

import LoaderIcon from '../../images/icons/loader.svg?react';
import { isCookiesDisabled } from '../../utils/helpers';

export const ActionButtonStyles = `
    .gh-portal-btn-main {
        box-shadow: none;
        position: relative;
        border: none;
    }

    .gh-portal-btn-main:hover,
    .gh-portal-btn-main:focus {
        box-shadow: none;
        border: none;
    }

    .gh-portal-btn-primary {
        color: #fff;
    }

    .gh-portal-btn-primary:hover,
    .gh-portal-btn-primary:focus {
        opacity: 0.92 !important;
    }

    .gh-portal-btn-primary:disabled:hover::before {
        display: none;
    }

    .gh-portal-btn-destructive:not(:disabled):hover {
        color: var(--red);
        border-color: var(--red);
    }

    .gh-portal-btn-text {
        padding: 0;
        font-weight: 500;
        height: unset;
        border: none;
        box-shadow: none;
    }

    button:focus-visible,
    a:focus-visible,
    .gh-portal-btn:focus-visible,
    .gh-portal-btn-text:focus-visible {
        outline: 2px solid var(--brandcolor);
        outline-offset: 2px;
        border-radius: 4px;
        box-shadow: none;
        transition: none;
    }

    html[dir="rtl"] .gh-portal-btn-text span.right-arrow {
        transform: scale(-1, 1);
        display: inline-flex;
    }

    .gh-portal-loadingicon {
        position: absolute;
        left: 50%;
        display: inline-block;
        margin-inline-start: -19px;
        height: 31px;
    }

    .gh-portal-loadingicon path,
    .gh-portal-loadingicon rect {
        fill: var(--white);
    }

    .gh-portal-loadingicon.dark path,
    .gh-portal-loadingicon.dark rect {
        fill: var(--grey0);
    }
`;

type StylesArgs = {
  brandColor?: string | null | undefined;
  disabled?: boolean | undefined;
  retry?: boolean | undefined;
  style?: CSSProperties | null | undefined;
  isPrimary?: boolean | undefined;
};

const Styles = ({ brandColor, disabled, style = {}, isPrimary }: StylesArgs) => {
  const backgroundColor = brandColor || '#3eb0ef';
  let opacity = '1.0';
  let pointerEvents: CSSProperties['pointerEvents'] = 'auto';

  if (disabled) {
    opacity = '0.5';
    pointerEvents = 'none';
  }

  return {
    button: {
      ...(isPrimary ? { backgroundColor } : {}),
      opacity,
      pointerEvents,
      ...(style || {}), // Override any custom style
    },
  };
};

export type ActionButtonProps = {
  label: ReactNode;
  onClick: MouseEventHandler<HTMLButtonElement> | (() => unknown);
  disabled?: boolean | undefined;
  retry?: boolean | undefined;
  brandColor?: string | null | undefined;
  isRunning?: boolean | null | undefined;
  isPrimary?: boolean | undefined;
  isDestructive?: boolean | undefined;
  classes?: string | undefined;
  style?: CSSProperties | undefined;
  tabIndex?: number | undefined;
  dataTestId?: string | undefined;
};

function ActionButton({
  label,
  onClick,
  disabled = false,
  retry = false,
  brandColor,
  isRunning,
  isPrimary = true,
  isDestructive = false,
  classes = '',
  style = {},
  tabIndex = undefined,
  dataTestId,
}: ActionButtonProps) {
  const Style = Styles({ disabled, retry, brandColor, style, isPrimary });

  let className = 'gh-portal-btn';
  if (isPrimary) {
    className += ' gh-portal-btn-main gh-portal-btn-primary';
  }
  if (isDestructive) {
    className += ' gh-portal-btn-destructive';
  }
  if (classes) {
    className += ' ' + classes;
  }
  if (isCookiesDisabled()) {
    disabled = true;
  }
  const loaderClassName = isPrimary ? 'gh-portal-loadingicon' : 'gh-portal-loadingicon dark';
  return (
    <button
      className={className}
      data-test-button={dataTestId}
      disabled={disabled}
      style={Style.button}
      tabIndex={tabIndex}
      type="submit"
      onClick={(e) => onClick(e)}
    >
      {isRunning ? <LoaderIcon className={loaderClassName} /> : label}
    </button>
  );
}

export default ActionButton;
