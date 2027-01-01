import React from 'react';
import type { CSSProperties } from 'react';
import Frame from './frame';
import MemberGravatar from './common/member-gravatar';
import AppContext from '../app-context';
import UserIcon from '../images/icons/user.svg?react';
import ButtonIcon1 from '../images/icons/button-icon-1.svg?react';
import ButtonIcon2 from '../images/icons/button-icon-2.svg?react';
import ButtonIcon3 from '../images/icons/button-icon-3.svg?react';
import ButtonIcon4 from '../images/icons/button-icon-4.svg?react';
import ButtonIcon5 from '../images/icons/button-icon-5.svg?react';
import TriggerButtonStyle from './trigger-button.styles';
import { hasAvailablePrices, isInviteOnly, isSigninAllowed } from '../utils/helpers';
import { hasMode } from '../utils/check-mode';
import { t } from '../utils/i18n';

const ICON_MAPPING = {
  'icon-1': ButtonIcon1,
  'icon-2': ButtonIcon2,
  'icon-3': ButtonIcon3,
  'icon-4': ButtonIcon4,
  'icon-5': ButtonIcon5,
};

const isIconName = (name: string): name is keyof typeof ICON_MAPPING => {
  return Object.keys(ICON_MAPPING).includes(name);
};

type TriggerStyles = {
  frame: CSSProperties;
  userIcon: CSSProperties;
  buttonIcon: CSSProperties;
  closeIcon: CSSProperties;
};

const Styles = ({
  hasText,
}: {
  hasText?: unknown;
  brandColor?: string | undefined;
}): TriggerStyles => {
  const frame = {
    ...(!hasText ? { width: '105px' } : {}),
    ...(hasMode(['preview']) ? { opacity: 1 } : {}),
  };
  return {
    frame: {
      zIndex: '3999998',
      position: 'fixed',
      bottom: '0',
      right: '0',
      width: '500px',
      maxWidth: '500px',
      height: '98px',
      animation: '250ms ease 0s 1 normal none running animation-bhegco',
      transition: 'opacity 0.3s ease 0s',
      overflow: 'hidden',
      ...frame,
    },
    userIcon: {
      width: '34px',
      height: '34px',
      color: '#fff',
    },
    buttonIcon: {
      width: '24px',
      height: '24px',
      color: '#fff',
    },
    closeIcon: {
      width: '20px',
      height: '20px',
      color: '#fff',
    },
  };
};

type TriggerButtonContentProps = {
  isPopupOpen?: boolean | undefined;
  updateHeight?: ((height: number | null) => void) | undefined;
  updateWidth?: ((width: number | null) => void) | undefined;
};

class TriggerButtonContent extends React.Component<
  TriggerButtonContentProps,
  Record<string, never>
> {
  static override contextType = AppContext;
  declare context: React.ContextType<typeof AppContext>;
  declare container: React.RefObject<HTMLDivElement>;
  declare height: number | null;
  declare width: number | null;

  constructor(props: TriggerButtonContentProps) {
    super(props);
    this.state = {};
    this.container = React.createRef();
    this.height = null;
    this.width = null;
  }

  updateHeight(height: number | null) {
    if (this.props.updateHeight) {
      this.props.updateHeight(height);
    }
  }

  updateWidth(width: number | null) {
    if (this.props.updateWidth) {
      this.props.updateWidth(width);
    }
  }

  override componentDidMount() {
    if (this.container) {
      this.height = this.container.current && this.container.current.offsetHeight;
      this.width = this.container.current && this.container.current.offsetWidth;
      this.updateHeight(this.height);
      this.updateWidth(this.width);
    }
  }

  override componentDidUpdate() {
    if (this.container) {
      const height = this.container.current && this.container.current.offsetHeight;
      const width = this.container.current && this.container.current.offsetWidth;
      if (height !== this.height) {
        this.height = height;
        this.updateHeight(this.height);
      }

      if (width !== this.width) {
        this.width = width;
        this.updateWidth(this.width);
      }
    }
  }

  renderTriggerIcon() {
    const { portal_button_icon: buttonIcon = '', portal_button_style: buttonStyle = '' } =
      this.context.site || {};
    const Style = Styles({ brandColor: this.context.brandColor });
    const memberGravatar = this.context.member && this.context.member.avatar_image;

    if (!buttonStyle.includes('icon') && !this.context.member) {
      return null;
    }

    if (memberGravatar) {
      return <MemberGravatar gravatar={memberGravatar} />;
    }

    if (this.context.member) {
      return <UserIcon aria-hidden="true" style={Style.userIcon} />;
    } else {
      if (buttonIcon && isIconName(buttonIcon)) {
        const ButtonIcon = ICON_MAPPING[buttonIcon];
        return <ButtonIcon aria-hidden="true" style={Style.buttonIcon} />;
      } else if (buttonIcon) {
        return <img alt="" src={buttonIcon} style={{ width: '26px', height: '26px' }} />;
      } else {
        if (this.hasText()) {
          Style.userIcon.width = '26px';
          Style.userIcon.height = '26px';
        }
        return <UserIcon aria-hidden="true" style={Style.userIcon} />;
      }
    }
  }

  hasText() {
    const { portal_button_signup_text: buttonText, portal_button_style: buttonStyle } =
      this.context.site;
    return (
      ['icon-and-text', 'text-only'].includes(buttonStyle ?? '') &&
      !this.context.member &&
      buttonText
    );
  }

  renderText() {
    const { portal_button_signup_text: buttonText } = this.context.site;
    if (this.hasText()) {
      return <span className="gh-portal-triggerbtn-label"> {buttonText} </span>;
    }
    return null;
  }

  // The popup page the button opens, or null when it cannot open one.
  getTargetPage() {
    const { member, site } = this.context;
    if (member) {
      return 'accountHome';
    }
    if (isSigninAllowed({ site })) {
      return isInviteOnly({ site }) || !hasAvailablePrices({ site }) ? 'signin' : 'signup';
    }
    return null;
  }

  // An accessible name for the button when it shows only an icon or the member's avatar.
  // The visible text names it otherwise.
  getLabel() {
    if (this.hasText()) {
      return undefined;
    }
    const page = this.getTargetPage();
    if (page === 'accountHome') {
      return t('Your account');
    }
    return page === 'signin' ? t('Sign in') : t('Sign up');
  }

  onToggle() {
    if (this.context.showPopup) {
      this.context.doAction('closePopup');
      return;
    }

    const page = this.getTargetPage();
    if (page) {
      this.context.doAction('openPopup', { page });
    }
  }

  override render() {
    const hasText = this.hasText();
    const { member } = this.context;
    const triggerBtnClass = member ? 'halo' : '';

    if (hasText) {
      return (
        <div ref={this.container} className="gh-portal-triggerbtn-wrapper">
          <button
            aria-haspopup="dialog"
            className="gh-portal-triggerbtn-container with-label"
            data-testid="portal-trigger-button"
            type="button"
            onClick={() => this.onToggle()}
          >
            {this.renderTriggerIcon()}
            {hasText ? this.renderText() : ''}
          </button>
        </div>
      );
    }
    return (
      <div className="gh-portal-triggerbtn-wrapper">
        <button
          aria-haspopup="dialog"
          aria-label={this.getLabel()}
          className={'gh-portal-triggerbtn-container ' + triggerBtnClass}
          data-testid="portal-trigger-button"
          type="button"
          onClick={() => this.onToggle()}
        >
          {this.renderTriggerIcon()}
        </button>
      </div>
    );
  }
}

type TriggerButtonState = {
  width: number | null;
  isMobile: boolean;
};

export default class TriggerButton extends React.Component<
  Record<string, never>,
  TriggerButtonState
> {
  static override contextType = AppContext;
  declare context: React.ContextType<typeof AppContext>;
  declare buttonRef: React.RefObject<Frame>;
  declare buttonMargin: string | undefined;

  constructor(props: Record<string, never>) {
    super(props);
    this.state = {
      width: null,
      isMobile: window.innerWidth < 640,
    };
    this.buttonRef = React.createRef();
    this.handleResize = this.handleResize.bind(this);
  }

  override componentDidMount() {
    window.addEventListener('resize', this.handleResize);
    this.handleResize();

    setTimeout(() => {
      if (this.buttonRef.current) {
        const iframeElement = this.buttonRef.current.node;
        if (iframeElement) {
          this.buttonMargin = window
            .getComputedStyle(iframeElement)
            .getPropertyValue('margin-right');
        }
      }
    }, 0);
  }

  override componentWillUnmount() {
    window.removeEventListener('resize', this.handleResize);
  }

  handleResize() {
    this.setState({
      isMobile: window.innerWidth < 640,
    });
  }

  onWidthChange(width: number | null) {
    this.setState({ width });
  }

  hasText() {
    const { portal_button_signup_text: buttonText, portal_button_style: buttonStyle } =
      this.context.site;
    return (
      ['icon-and-text', 'text-only'].includes(buttonStyle ?? '') &&
      !this.context.member &&
      buttonText
    );
  }

  renderFrameStyles() {
    const { brandColor } = this.context;
    const styles = brandColor
      ? `:root { --brandcolor: ${brandColor} }` + TriggerButtonStyle
      : TriggerButtonStyle;
    return <style dangerouslySetInnerHTML={{ __html: styles }} />;
  }

  override render() {
    const site = this.context.site;
    const { portal_button: portalButton } = site;
    const { showPopup, scrollbarWidth } = this.context;

    if (this.state.isMobile) {
      return null;
    }

    if (!portalButton || !isSigninAllowed({ site }) || hasMode(['offerPreview'])) {
      return null;
    }

    const hasText = this.hasText();
    const Style = Styles({ brandColor: this.context.brandColor, hasText });

    const frameStyle = {
      ...Style.frame,
    };
    if (this.state.width) {
      const updatedWidth = this.state.width + 2;
      frameStyle.width = `${updatedWidth}px`;
    }

    if (scrollbarWidth && showPopup) {
      frameStyle.marginRight = `calc(${scrollbarWidth}px + ${this.buttonMargin})`;
    }

    return (
      <Frame
        ref={this.buttonRef}
        className="gh-portal-triggerbtn-iframe"
        dataTestId="portal-trigger-frame"
        head={this.renderFrameStyles()}
        style={frameStyle}
        title="portal-trigger"
      >
        <TriggerButtonContent
          isPopupOpen={showPopup}
          updateWidth={(width) => this.onWidthChange(width)}
        />
      </Frame>
    );
  }
}
