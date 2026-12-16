import React from 'react';
import Frame from './frame';
import { hasMode } from '../utils/check-mode';
import AppContext from '../app-context';
import { getFrameStyles } from './frame.styles';
import { getActivePage, getPages } from '../pages';
import { signupAccessAllowsGifts } from '../utils/gift-subscriptions';
import PopupNotification from './common/popup-notification';
import PoweredBy from './common/powered-by';
import {
  getSiteProducts,
  hasAvailablePrices,
  isInviteOnly,
  isCookiesDisabled,
  hasFreeProductPrice,
} from '../utils/helpers';
import type { PageName } from '../types/navigation';

type PopupStyles = {
  modalContainer: React.CSSProperties;
  frame: { common: React.CSSProperties };
  page: Record<string, React.CSSProperties | undefined>;
};

const StylesWrapper = (): PopupStyles => {
  return {
    modalContainer: {
      zIndex: '3999999',
      position: 'fixed',
      left: '0',
      top: '0',
      width: '100%',
      height: '100%',
      overflow: 'hidden',
    },
    frame: {
      common: {
        margin: 'auto',
        position: 'relative',
        padding: '0',
        outline: '0',
        width: '100%',
        opacity: '1',
        overflow: 'hidden',
        height: '100%',
      },
    },
    page: {
      links: {
        width: '600px',
      },
    },
  };
};

function CookieDisabledBanner({ message }: { message: string }) {
  const cookieDisabled = isCookiesDisabled();
  if (cookieDisabled) {
    return <div className="gh-portal-cookiebanner">{message}</div>;
  }
  return null;
}

export type PopupContentProps = {
  isMobile: boolean;
};

type DismissEvent = { target: (EventTarget & { tagName?: string; value?: string }) | null };

export class PopupContent extends React.Component<PopupContentProps> {
  static override contextType = AppContext;
  declare context: React.ContextType<typeof AppContext>;
  declare node: HTMLDivElement | null | undefined;
  declare keyDownHandler: ((event: KeyboardEvent) => void) | undefined;
  declare lastContainerHeight: number | undefined;

  override componentDidMount() {
    // Handle Esc to close popup
    if (this.node && !hasMode(['preview']) && !this.props.isMobile) {
      this.node.focus();
      // On the press rather than the release, so a widget in the popup that handles Escape itself,
      // such as a picker that closes on it, can mark it handled by preventing its default before
      // this listener sees it. An Escape pressed while an input method is composing only cancels
      // the composition.
      this.keyDownHandler = (event: KeyboardEvent) => {
        if (event.key === 'Escape' && !event.defaultPrevented && !event.isComposing) {
          this.dismissPopup(event);
        }
      };
      this.node.ownerDocument.removeEventListener('keydown', this.keyDownHandler);
      this.node.ownerDocument.addEventListener('keydown', this.keyDownHandler);
    }
    this.sendContainerHeightChangeEvent();
  }

  dismissPopup(event: DismissEvent) {
    const eventTargetTag = event.target && event.target.tagName;
    const isTextField = eventTargetTag === 'INPUT' || eventTargetTag === 'TEXTAREA';
    // If focused on a text field, only allow close if no value is entered.
    const allowClose = !isTextField || !event?.target?.value;
    if (allowClose) {
      this.context.doAction('closePopup');
    }
  }

  sendContainerHeightChangeEvent() {
    if (this.node && hasMode(['preview'])) {
      if (this.node?.clientHeight !== this.lastContainerHeight) {
        this.lastContainerHeight = this.node?.clientHeight;
        window.document.body.style.overflow = 'hidden';
        window.document.body.style.setProperty('scrollbar-width', 'none');
        window.parent.postMessage(
          {
            type: 'portal-preview-updated',
            payload: {
              height: this.lastContainerHeight,
            },
          },
          '*',
        );
      }
    }
  }

  override componentDidUpdate() {
    this.sendContainerHeightChangeEvent();
  }

  override componentWillUnmount() {
    if (this.node && this.keyDownHandler) {
      this.node.ownerDocument.removeEventListener('keydown', this.keyDownHandler);
    }
  }

  handlePopupClose(e: React.MouseEvent<HTMLDivElement>) {
    const { page, otcRef } = this.context;
    if (hasMode(['preview']) || (otcRef && page === 'magiclink')) {
      return;
    }
    // Hard-to-trigger flows: require explicit dismissal via the X button
    if (page === 'giftRedemption' || page === 'giftSuccess' || page === 'giftManage') {
      return;
    }
    if (e.target === e.currentTarget) {
      this.context.doAction('closePopup');
    }
  }

  renderActivePage() {
    const { page, site } = this.context;
    if (!page) {
      throw new TypeError('Popup rendering requires a Portal page');
    }
    getActivePage({ page });
    const Pages = getPages({ site });
    const PageComponent: React.ComponentType = Pages[page];

    return <PageComponent />;
  }

  renderPopupNotification() {
    const { popupNotification } = this.context;
    if (!popupNotification || !popupNotification.type) {
      return null;
    }
    return <PopupNotification />;
  }

  sendPortalPreviewReadyEvent() {
    if (window.self !== window.parent) {
      window.parent.postMessage(
        {
          type: 'portal-preview-ready',
          payload: {},
        },
        '*',
      );
    }
  }

  override render() {
    const { page, pageQuery, site, lastPage } = this.context;
    const products = getSiteProducts({ site, pageQuery });
    const noOfProducts = products.length;

    if (!page) {
      throw new TypeError('Popup rendering requires a Portal page');
    }
    getActivePage({ page });
    const Styles = StylesWrapper();
    const pageStyle = {
      ...Styles.page[page],
    };
    const popupWidthStyle = '';
    let popupSize = 'regular';

    let cookieBannerText = '';
    let pageClass: string = page;
    switch (page) {
      case 'signup':
        cookieBannerText = 'Cookies must be enabled in your browser to sign up.';
        break;
      case 'signin':
        cookieBannerText = 'Cookies must be enabled in your browser to sign in.';
        break;
      case 'accountHome':
        pageClass = 'account-home';
        break;
      case 'accountProfile':
        pageClass = 'account-profile';
        break;
      case 'accountPlan':
        pageClass = 'account-plan';
        break;
      default:
        cookieBannerText = 'Cookies must be enabled in your browser.';
        pageClass = page;
        break;
    }

    if (noOfProducts > 1 && !isInviteOnly({ site }) && hasAvailablePrices({ site, pageQuery })) {
      if (page === 'signup') {
        pageClass += ' full-size';
        popupSize = 'full';
      }
    }

    // sites without gifts get the small invite-only popup instead of the gift checkout
    const isGiftCheckout = page === 'gift' && signupAccessAllowsGifts({ site });
    if (
      isGiftCheckout ||
      page === 'giftSuccess' ||
      page === 'giftRedemption' ||
      page === 'giftManage'
    ) {
      pageClass += ' full-size';
      popupSize = 'full';
    }

    // Magic link page reached via gift redemption: render in the same
    // 50/50 layout (gift card stays visible on the right) instead of as
    // a small centered modal. Reuses the giftRedemption class so the
    // existing full-size CSS rules apply.
    if (page === 'magiclink' && lastPage === 'gift') {
      pageClass += ' full-size giftRedemption';
      popupSize = 'full';
    }

    const freeProduct = hasFreeProductPrice({ site });
    if ((freeProduct && noOfProducts > 2) || (!freeProduct && noOfProducts > 1)) {
      if (page === 'accountPlan') {
        pageClass += ' full-size';
        popupSize = 'full';
      }
    }

    if (page === 'emailSuppressionFAQ' || page === 'emailReceivingFAQ') {
      pageClass += ' large-size';
    }

    let className = 'gh-portal-popup-container';

    if (hasMode(['preview'])) {
      pageClass += ' preview';
    }

    if (hasMode(['preview']) && !site.disableBackground) {
      className += ' preview';
    }

    if (hasMode(['dev'])) {
      className += ' dev';
    }

    const containerClassName = `${className} ${popupWidthStyle} ${pageClass}`;
    const isGiftLayout =
      isGiftCheckout ||
      page === 'giftSuccess' ||
      page === 'giftRedemption' ||
      page === 'giftManage' ||
      (page === 'magiclink' && lastPage === 'gift');
    this.sendPortalPreviewReadyEvent();
    return (
      <>
        <div
          className={'gh-portal-popup-wrapper ' + pageClass}
          onClick={(e) => this.handlePopupClose(e)}
        >
          {this.renderPopupNotification()}
          <div
            ref={(node) => (this.node = node)}
            className={containerClassName}
            style={pageStyle}
            tabIndex={-1}
          >
            <CookieDisabledBanner message={cookieBannerText} />
            {this.renderActivePage()}
            {popupSize === 'full' && !isGiftLayout ? (
              <div
                className={
                  'gh-portal-powered inside ' + (hasMode(['preview']) ? 'hidden ' : '') + pageClass
                }
              >
                <PoweredBy />
              </div>
            ) : (
              ''
            )}
          </div>
        </div>
        {page !== 'share' && !isGiftLayout && (
          <div
            className={
              'gh-portal-powered outside ' + (hasMode(['preview']) ? 'hidden ' : '') + pageClass
            }
          >
            <PoweredBy />
          </div>
        )}
      </>
    );
  }
}

export type PopupModalProps = Record<string, never>;

type PopupModalState = {
  height: number | null;
};

export default class PopupModal extends React.Component<PopupModalProps, PopupModalState> {
  static override contextType = AppContext;
  declare context: React.ContextType<typeof AppContext>;

  constructor(props: PopupModalProps) {
    super(props);
    this.state = {
      height: null,
    };
  }

  renderCurrentPage(page: PageName) {
    const Pages = getPages({ site: this.context.site });
    const PageComponent: React.ComponentType = Pages[page];

    return <PageComponent />;
  }

  onHeightChange(height: number | null) {
    this.setState({ height });
  }

  handlePopupClose(e: React.MouseEvent<HTMLDivElement>) {
    e.preventDefault();
    const { page } = this.context;
    // Hard-to-trigger flows: require explicit dismissal via the X button
    if (page === 'giftRedemption' || page === 'giftSuccess' || page === 'giftManage') {
      return;
    }
    if (e.target === e.currentTarget) {
      this.context.doAction('closePopup');
    }
  }

  renderFrameStyles() {
    const { brandColor } = this.context;
    const FrameStyle = getFrameStyles();
    const styles = brandColor ? `:root { --brandcolor: ${brandColor} }` + FrameStyle : FrameStyle;
    return (
      <>
        <style dangerouslySetInnerHTML={{ __html: styles }} />
        <meta content="width=device-width, initial-scale=1, maximum-scale=1" name="viewport" />
      </>
    );
  }

  renderFrameContainer() {
    const { site } = this.context;
    const Styles = StylesWrapper();
    const isMobile = window.innerWidth < 480;

    const frameStyle = {
      ...Styles.frame.common,
    };

    let className = 'gh-portal-popup-background';
    if (hasMode(['preview'])) {
      Styles.modalContainer.zIndex = '3999997';
    }

    if (hasMode(['preview']) && !site.disableBackground) {
      className += ' preview';
      if (site.preview_theme === 'dark') {
        className += ' preview-dark';
      }
    }

    if (hasMode(['dev'])) {
      className += ' dev';
    }

    return (
      <div style={Styles.modalContainer}>
        <Frame
          dataDir={this.context.dir}
          dataTestId="portal-popup-frame"
          head={this.renderFrameStyles()}
          style={frameStyle}
          title="portal-popup"
        >
          <div className={className} onClick={(e) => this.handlePopupClose(e)}></div>
          <PopupContent isMobile={isMobile} />
        </Frame>
      </div>
    );
  }

  override render() {
    const { showPopup } = this.context;
    if (showPopup) {
      return this.renderFrameContainer();
    }
    return null;
  }
}
