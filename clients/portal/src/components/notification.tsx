import React from 'react';
import Interpolate from '@doist/react-interpolate';
import Frame from './frame';
import AppContext from '../app-context';
import NotificationStyle from './notification.styles';
import CloseIcon from '../images/icons/close.svg?react';
import CheckmarkIcon from '../images/icons/checkmark-fill.svg?react';
import WarningIcon from '../images/icons/warning-fill.svg?react';
import NotificationParser, { clearURLParams } from '../utils/notifications';
import { getGiftRedemptionSuccessMessage } from '../utils/gift-redemption-notification';
import { getPortalLink } from '../utils/helpers';
import { t } from '../utils/i18n';
import type { PortalContext } from '../app-context';
import type { Notification as NotificationType, NotificationMessage } from '../types/notification';

const Styles = (): { frame: React.CSSProperties } => {
  return {
    frame: {
      zIndex: '4000000',
      position: 'fixed',
      top: '0',
      right: '0',
      maxWidth: '481px',
      width: '100%',
      height: '220px',
      animation: '250ms ease 0s 1 normal none running animation-bhegco',
      transition: 'opacity 0.3s ease 0s',
      overflow: 'hidden',
    },
  };
};

type NotificationTextProps = {
  type: string | undefined;
  status: string | undefined;
  message: NotificationMessage;
  context: PortalContext;
};

const NotificationText = ({ type, status, message, context }: NotificationTextProps) => {
  const signinPortalLink = getPortalLink({ page: 'signin', siteUrl: context.site.url });
  const signupPortalLink = getPortalLink({ page: 'signup', siteUrl: context.site.url });

  if (message) {
    if (typeof message === 'object') {
      return (
        <p>
          {message.title ? <strong>{message.title}</strong> : null}
          {message.title && message.subtitle ? <br /> : null}
          {message.subtitle || null}
        </p>
      );
    }

    return <p>{message}</p>;
  }

  if (type === 'signin' && status === 'success' && context.member) {
    const firstname = context.member.firstname || '';
    return (
      <p>
        <strong>
          {firstname ? t('Welcome back, {name}!', { name: firstname }) : t('Welcome back!')}
        </strong>
        <br />
        {t("You've successfully signed in.")}
      </p>
    );
  } else if (type === 'signin' && status === 'error') {
    return (
      <p>
        {t('Could not sign in. Login link expired.')} <br />
        <a href={signinPortalLink} target="_parent">
          {t('Click here to retry')}
        </a>
      </p>
    );
  } else if (type === 'signup' && status === 'success') {
    return (
      <p>
        <Interpolate
          mapping={{
            strong: <strong />,
          }}
          string={t("You've successfully subscribed to <strong>{siteTitle}</strong>", {
            siteTitle: context.site.title,
          })}
        />
      </p>
    );
  } else if (type === 'signup-paid' && status === 'success') {
    return (
      <p>
        <Interpolate
          mapping={{
            strong: <strong />,
          }}
          string={t("You've successfully subscribed to <strong>{siteTitle}</strong>", {
            siteTitle: context.site.title,
          })}
        />
      </p>
    );
  } else if (type === 'updateEmail' && status === 'success') {
    return <p>{t('Success! Your email is updated.')}</p>;
  } else if (type === 'updateEmail' && status === 'error') {
    return <p>{t('Could not update email! Invalid link.')}</p>;
  } else if (type === 'signup' && status === 'error') {
    return (
      <p>
        {t('Signup error: Invalid link')}
        <br />
        <a href={signupPortalLink} target="_parent">
          {t('Click here to retry')}
        </a>
      </p>
    );
  } else if (type === 'signup-paid' && status === 'error') {
    return (
      <p>
        {t('Signup error: Invalid link')}
        <br />
        <a href={signupPortalLink} target="_parent">
          {t('Click here to retry')}
        </a>
      </p>
    );
  } else if (type === 'giftRedeem' && status === 'success') {
    const successMessage =
      getGiftRedemptionSuccessMessage({ member: context.member }) ||
      t("Gift redeemed! You're all set.");

    return <p>{successMessage}</p>;
  } else if (type === 'stripe:checkout' && status === 'success') {
    if (context.member) {
      return (
        <p>{t('Success! Your account is fully activated, you now have access to all content.')}</p>
      );
    }
    return <p>{t('Success! Check your email for magic link to sign-in.')}</p>;
  } else if (type === 'stripe:checkout' && status === 'warning') {
    // Stripe checkout flow was cancelled
    if (context.member) {
      return <p>{t('Plan upgrade was cancelled.')}</p>;
    }
    return <p>{t('Plan checkout was cancelled.')}</p>;
  } else if (type === 'support' && status === 'success') {
    return <p>{t('Thank you for your support!')}</p>;
  }
  return <p>{status === 'success' ? t('Success') : t('Error')}</p>;
};

type NotificationContentProps = {
  type: string | undefined;
  status: string | undefined;
  message: NotificationMessage;
  autoHide?: boolean | undefined;
  duration?: number | undefined;
  onHideNotification: (e?: React.AnimationEvent<HTMLDivElement>) => void;
};

type NotificationContentState = {
  className: string;
};

class NotificationContent extends React.Component<
  NotificationContentProps,
  NotificationContentState
> {
  static override contextType = AppContext;
  declare context: React.ContextType<typeof AppContext>;
  declare timeoutId: ReturnType<typeof setTimeout> | undefined;

  constructor(props: NotificationContentProps) {
    super(props);
    this.state = {
      className: '',
    };
  }

  override componentWillUnmount() {
    clearTimeout(this.timeoutId);
  }

  scheduleAutoHide() {
    const { autoHide, duration = 2400 } = this.props;

    clearTimeout(this.timeoutId);

    if (!autoHide) {
      return;
    }

    this.timeoutId = setTimeout(() => {
      this.setState({
        className: 'slideout',
      });
    }, duration);
  }

  onNotificationClose() {
    this.props.onHideNotification();
  }

  override componentDidUpdate(prevProps: NotificationContentProps) {
    if (prevProps.autoHide !== this.props.autoHide || prevProps.duration !== this.props.duration) {
      this.scheduleAutoHide();
    }
  }

  override componentDidMount() {
    this.scheduleAutoHide();
  }

  onAnimationEnd(e: React.AnimationEvent<HTMLDivElement>) {
    if (
      e.animationName === 'notification-slideout' ||
      e.animationName === 'notification-slideout-mobile'
    ) {
      this.props.onHideNotification(e);
    }
  }

  override render() {
    const { type, status, message } = this.props;
    const { className = '' } = this.state;
    const statusClass = status ? `  ${status}` : ' neutral';
    const slideClass = className ? ` ${className}` : '';
    return (
      <div className="gh-portal-notification-wrapper">
        <div
          className={`gh-portal-notification${statusClass}${slideClass}`}
          onAnimationEnd={(e) => this.onAnimationEnd(e)}
        >
          {status === 'error' ? (
            <WarningIcon className="gh-portal-notification-icon error" />
          ) : (
            <CheckmarkIcon className="gh-portal-notification-icon success" />
          )}
          <NotificationText context={this.context} message={message} status={status} type={type} />
          <CloseIcon
            className="gh-portal-notification-closeicon"
            onClick={() => this.onNotificationClose()}
          />
        </div>
      </div>
    );
  }
}

type NotificationState = {
  active: boolean;
  type: string | undefined;
  status: string | undefined;
  message: NotificationMessage;
  autoHide: boolean | undefined;
  duration: number | undefined;
  className: string;
  source: 'url' | 'state' | null;
  notificationCount: number | null;
};

export default class Notification extends React.Component<
  Record<string, never>,
  NotificationState
> {
  static override contextType = AppContext;
  declare context: React.ContextType<typeof AppContext>;
  declare timeoutId: ReturnType<typeof setTimeout> | undefined;

  constructor(props: Record<string, never>) {
    super(props);
    const {
      type,
      status,
      message,
      autoHide,
      duration,
    }: {
      type?: string;
      status?: string;
      message?: NotificationMessage;
      autoHide?: boolean;
      duration?: number;
    } = NotificationParser() || {};
    this.state = {
      active: true,
      type,
      status,
      message: message || '',
      autoHide,
      duration,
      className: '',
      source: type && status ? 'url' : null,
      notificationCount: null,
    };
  }

  override componentDidMount() {
    const { showPopup } = this.context;
    if (this.context.notification) {
      this.showNotification(this.context.notification, 'state');
    } else if (showPopup && !this.state.source) {
      // Don't show a notification if there is a popup visible on page load
      this.setState({
        active: false,
      });
    }
  }

  override componentDidUpdate() {
    const { notification } = this.context;

    if (notification && notification.count !== this.state.notificationCount) {
      this.showNotification(notification, 'state');
    }
  }

  showNotification(notification: Partial<NotificationType>, source: 'url' | 'state') {
    clearTimeout(this.timeoutId);

    this.setState({
      active: true,
      className: '',
      type: notification.type,
      status: notification.status,
      message: notification.message || '',
      autoHide: notification.autoHide,
      duration: notification.duration,
      source,
      notificationCount: notification.count || 0,
    });
  }

  onHideNotification() {
    const { type, source } = this.state;

    if (source === 'url') {
      const deleteParams: string[] = [];
      if (type && ['signin', 'signup', 'giftRedeem'].includes(type)) {
        deleteParams.push('action', 'success');
        if (type === 'giftRedeem') {
          deleteParams.push('giftRedemption', 'errorCode');
        }
      } else if (type && ['stripe:checkout'].includes(type)) {
        deleteParams.push('stripe');
      }
      clearURLParams(deleteParams);
      this.context.doAction('refreshMemberData');
    } else if (source === 'state') {
      this.context.doAction('closeNotification');
    }

    this.setState({
      active: false,
      source: null,
    });
  }

  renderFrameStyles() {
    const { brandColor } = this.context;
    const styles = brandColor
      ? `:root { --brandcolor: ${brandColor} }` + NotificationStyle
      : NotificationStyle;
    return <style dangerouslySetInnerHTML={{ __html: styles }} />;
  }

  override render() {
    const Style = Styles();
    const frameStyle = {
      ...Style.frame,
    };
    if (!this.state.active) {
      return null;
    }
    const { type, status, message, autoHide, duration, notificationCount } = this.state;
    if (type && status) {
      return (
        <Frame
          className="gh-portal-notification-iframe"
          data-testid="portal-notification-frame"
          head={this.renderFrameStyles()}
          style={frameStyle}
          title="portal-notification"
        >
          <NotificationContent
            key={notificationCount}
            {...{ type, status, message, autoHide, duration }}
            onHideNotification={() => this.onHideNotification()}
          />
        </Frame>
      );
    }
    return null;
  }
}
