import React from 'react';
import AppContext from '../../app-context';
import CloseIcon from '../../images/icons/close.svg?react';
import CheckmarkIcon from '../../images/icons/checkmark-fill.svg?react';
import WarningIcon from '../../images/icons/warning-fill.svg?react';
import { getSupportAddress } from '../../utils/helpers';
import { clearURLParams } from '../../utils/notifications';
import Interpolate from '@doist/react-interpolate';
import { t } from '../../utils/i18n';
import type { PopupNotification as PopupNotificationData } from '../../types/notification';
import type { Site } from '../../types/site';

export const PopupNotificationStyles = `
    .gh-portal-popupnotification {
        right: 42px;
    }

    html[dir="rtl"] .gh-portal-notification {
        right: unset;
        left: 42px;
    }

    @media (max-width: 480px) {
        .gh-portal-notification {
            max-width: calc(100% - 54px);
        }
    }
`;

type CloseButtonProps = {
  hide?: boolean;
  onClose: (e: React.MouseEvent<HTMLButtonElement>) => void;
};

const CloseButton = ({ hide = false, onClose }: CloseButtonProps) => {
  if (hide) {
    return null;
  }
  return (
    <button
      aria-label="Close notification"
      className="gh-portal-notification-closebutton"
      type="button"
      onClick={onClose}
    >
      <CloseIcon aria-hidden="true" className="gh-portal-notification-closeicon" />
    </button>
  );
};

type NotificationTextProps = {
  message: string | undefined;
  site: Site;
};

const NotificationText = ({ message, site }: NotificationTextProps) => {
  const supportAddress = getSupportAddress({ site });
  const supportAddressMail = `mailto:${supportAddress}`;
  if (message) {
    return <p>{message}</p>;
  }
  return (
    <p>
      <Interpolate
        mapping={{
          a: (
            <a
              href={supportAddressMail}
              onClick={() => {
                if (supportAddressMail) {
                  window.open(supportAddressMail);
                }
              }}
            />
          ),
        }}
        string={t(
          'An unexpected error occured. Please try again or <a>contact support</a> if the error persists.',
        )}
      />
    </p>
  );
};

type PopupNotificationState = {
  className: string;
  notificationCount?: number;
};

export default class PopupNotification extends React.Component<
  Record<string, never>,
  PopupNotificationState
> {
  static override contextType = AppContext;
  declare context: React.ContextType<typeof AppContext>;
  declare timeoutId: ReturnType<typeof setTimeout> | undefined;
  constructor(props: Record<string, never>) {
    super(props);
    this.state = {
      className: '',
    };
  }

  onAnimationEnd(e: React.AnimationEvent<HTMLDivElement>) {
    const { popupNotification } = this.context;
    const { type } = popupNotification || {};
    if (
      e.animationName === 'notification-slideout' ||
      e.animationName === 'notification-slideout-mobile'
    ) {
      if (type === 'stripe:billing-update') {
        clearURLParams(['stripe']);
      }
      this.context.doAction('clearPopupNotification');
    }
  }

  closeNotification() {
    this.context.doAction('clearPopupNotification');
  }

  override componentDidUpdate() {
    const { popupNotification } = this.context;
    if (!popupNotification) {
      return;
    }
    if (popupNotification.count !== this.state.notificationCount) {
      clearTimeout(this.timeoutId);
      this.handlePopupNotification({ popupNotification });
    }
  }

  handlePopupNotification({ popupNotification }: { popupNotification: PopupNotificationData }) {
    this.setState({
      notificationCount: popupNotification.count,
    });
    if (popupNotification.autoHide) {
      const { duration = 2600 } = popupNotification;
      this.timeoutId = setTimeout(() => {
        this.setState((state) => {
          if (state.className !== 'slideout') {
            return {
              className: 'slideout',
              notificationCount: popupNotification.count,
            };
          }
          return null;
        });
      }, duration);
    }
  }

  override componentDidMount() {
    const { popupNotification } = this.context;
    if (!popupNotification) {
      return;
    }
    this.handlePopupNotification({ popupNotification });
  }

  override componentWillUnmount() {
    clearTimeout(this.timeoutId);
  }

  override render() {
    const { popupNotification, site } = this.context;
    const { className } = this.state;
    if (!popupNotification) {
      return null;
    }
    const { status, closeable, message } = popupNotification;
    const statusClass = status ? ` ${status}` : '';
    const slideClass = className ? ` ${className}` : '';

    return (
      <div
        className={`gh-portal-notification gh-portal-popupnotification ${statusClass}${slideClass}`}
        data-testid={status ? `popup-notification-${status}` : 'popup-notification'}
        onAnimationEnd={(e) => this.onAnimationEnd(e)}
      >
        {status === 'error' ? (
          <WarningIcon className="gh-portal-notification-icon error" />
        ) : (
          <CheckmarkIcon className="gh-portal-notification-icon success" />
        )}
        <NotificationText message={message} site={site} />
        <CloseButton hide={!closeable} onClose={() => this.closeNotification()} />
      </div>
    );
  }
}
