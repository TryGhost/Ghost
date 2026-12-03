import CloseButton from '../../common/close-button';
import copyTextToClipboard from '../../../utils/copy-to-clipboard';
import useShareData from './use-share-data';
import BlueSkyIcon from '../../../images/icons/share-bluesky.svg?react';
import CheckmarkIcon from '../../../images/icons/checkmark.svg?react';
import EnvelopeIcon from '../../../images/icons/envelope.svg?react';
import EllipsisIcon from '../../../images/icons/ellipsis.svg?react';
import FacebookIcon from '../../../images/icons/share-facebook.svg?react';
import LinkIcon from '../../../images/icons/share-link.svg?react';
import LinkedinIcon from '../../../images/icons/share-linkedin.svg?react';
import ThreadsIcon from '../../../images/icons/share-threads.svg?react';
import XIcon from '../../../images/icons/share-x.svg?react';
import { useEffect, useRef, useState } from 'react';
import { t } from '../../../utils/i18n';

// The modal renders inside Portal's iframe, whose nodes are not instances of this window's Node, so instanceof would miss them
const isNode = (target: EventTarget | null): target is Node =>
  target !== null && 'nodeType' in target;

const ShareModal = () => {
  const [copied, setCopied] = useState(false);
  const [isMoreMenuOpen, setIsMoreMenuOpen] = useState(false);
  const copyTimeoutRef = useRef<ReturnType<typeof setTimeout>>();
  const moreMenuRef = useRef<HTMLDivElement>(null);

  const {
    shareUrl,
    shareTitle,
    shareExcerpt,
    shareImage,
    shareFavicon,
    shareSiteName,
    shareAuthor,
    socialLinks,
  } = useShareData();

  useEffect(() => {
    return () => {
      clearTimeout(copyTimeoutRef.current);
    };
  }, []);

  useEffect(() => {
    if (!isMoreMenuOpen) {
      return;
    }

    // Portal renders inside an iframe via createPortal, so `document` here
    // refers to the parent page's document — not the iframe's. We must use
    // ownerDocument of the rendered element to attach listeners in the
    // correct document context where the click events actually fire.
    const doc = moreMenuRef.current?.ownerDocument || document;

    const onDocumentClickCapture = (event: MouseEvent) => {
      const target = event.target;
      if (moreMenuRef.current && !(isNode(target) && moreMenuRef.current.contains(target))) {
        event.stopPropagation();
        event.preventDefault();
        setIsMoreMenuOpen(false);
      }
    };

    // Captured, so it runs before the listener on this document that closes Portal's popup, and
    // marked handled by preventing its default, since the popup closes only on an Escape nothing
    // has handled. Escape closes the menu and leaves the popup open.
    const onDocumentKeyDownCapture = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.isComposing) {
        event.preventDefault();
        setIsMoreMenuOpen(false);
      }
    };

    doc.addEventListener('click', onDocumentClickCapture, true);
    doc.addEventListener('keydown', onDocumentKeyDownCapture, true);

    return () => {
      doc.removeEventListener('click', onDocumentClickCapture, true);
      doc.removeEventListener('keydown', onDocumentKeyDownCapture, true);
    };
  }, [isMoreMenuOpen]);

  const onCopy = async () => {
    const copySuccess = await copyTextToClipboard(shareUrl);
    if (!copySuccess) {
      return;
    }

    setCopied(true);
    clearTimeout(copyTimeoutRef.current);
    copyTimeoutRef.current = setTimeout(() => {
      setCopied(false);
    }, 2000);
  };

  const onToggleMoreMenu = () => {
    setIsMoreMenuOpen((isOpen) => !isOpen);
  };

  const onClickMoreItem = () => {
    setIsMoreMenuOpen(false);
  };

  return (
    <div className="gh-portal-content gh-portal-share">
      <CloseButton />
      <div className="gh-portal-share-header">
        <h1 className="gh-portal-main-title">{t('Share')}</h1>
      </div>

      <div className="gh-portal-share-preview">
        {shareImage && (
          <img
            alt=""
            className="gh-portal-share-preview-image"
            data-testid="share-preview-image"
            src={shareImage}
          />
        )}
        <div className="gh-portal-share-preview-content">
          {shareTitle && <h2 className="gh-portal-share-preview-title">{shareTitle}</h2>}
          {shareExcerpt && <p className="gh-portal-share-preview-excerpt">{shareExcerpt}</p>}
          {(shareFavicon || shareSiteName || shareAuthor) && (
            <div className="gh-portal-share-preview-footer">
              {shareFavicon && (
                <img
                  alt=""
                  className="gh-portal-share-preview-favicon"
                  data-testid="share-preview-favicon"
                  src={shareFavicon}
                />
              )}
              <div className="gh-portal-share-preview-meta">
                {shareSiteName && (
                  <span className="gh-portal-share-preview-site">{shareSiteName}</span>
                )}
                {shareSiteName && shareAuthor && (
                  <span aria-hidden="true" className="gh-portal-share-preview-separator">
                    |
                  </span>
                )}
                {shareAuthor && (
                  <span className="gh-portal-share-preview-author">{shareAuthor}</span>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="gh-portal-share-actions">
        <button
          aria-label={copied ? t('Copied') : t('Copy link')}
          className="gh-portal-btn gh-portal-share-action copy"
          title={copied ? t('Copied') : t('Copy link')}
          type="button"
          onClick={onCopy}
        >
          {copied ? (
            <span aria-hidden="true" className="gh-portal-share-icon copied">
              <CheckmarkIcon />
            </span>
          ) : (
            <span aria-hidden="true" className="gh-portal-share-icon">
              <LinkIcon />
            </span>
          )}
          <span className="gh-portal-share-label">{copied ? t('Copied') : t('Copy link')}</span>
        </button>

        <a
          aria-label={t('X (Twitter)')}
          className="gh-portal-btn gh-portal-share-action twitter"
          href={socialLinks.twitter}
          rel="noopener noreferrer"
          target="_blank"
          title={t('X (Twitter)')}
        >
          <span aria-hidden="true" className="gh-portal-share-icon x">
            <XIcon />
          </span>
        </a>

        <a
          aria-label={t('LinkedIn')}
          className="gh-portal-btn gh-portal-share-action linkedin"
          href={socialLinks.linkedin}
          rel="noopener noreferrer"
          target="_blank"
          title={t('LinkedIn')}
        >
          <span aria-hidden="true" className="gh-portal-share-icon">
            <LinkedinIcon />
          </span>
        </a>

        <a
          aria-label={t('Email')}
          className="gh-portal-btn gh-portal-share-action email"
          href={socialLinks.email}
          rel="noopener noreferrer"
          target="_blank"
          title={t('Email')}
        >
          <span aria-hidden="true" className="gh-portal-share-icon">
            <EnvelopeIcon />
          </span>
        </a>

        <div ref={moreMenuRef} className="gh-portal-share-more">
          <button
            aria-expanded={isMoreMenuOpen}
            aria-haspopup="menu"
            aria-label={t('More options')}
            className="gh-portal-btn gh-portal-share-action more"
            title={t('More options')}
            type="button"
            onClick={onToggleMoreMenu}
          >
            <span aria-hidden="true" className="gh-portal-share-icon">
              <EllipsisIcon />
            </span>
          </button>
          {isMoreMenuOpen && (
            <div aria-label={t('More options')} className="gh-portal-share-more-menu" role="menu">
              <a
                className="gh-portal-share-more-item"
                href={socialLinks.facebook}
                rel="noopener noreferrer"
                role="menuitem"
                target="_blank"
                onClick={onClickMoreItem}
              >
                <span aria-hidden="true" className="gh-portal-share-more-item-icon">
                  <FacebookIcon />
                </span>
                <span>{t('Facebook')}</span>
              </a>
              <a
                className="gh-portal-share-more-item"
                href={socialLinks.threads}
                rel="noopener noreferrer"
                role="menuitem"
                target="_blank"
                onClick={onClickMoreItem}
              >
                <span aria-hidden="true" className="gh-portal-share-more-item-icon">
                  <ThreadsIcon />
                </span>
                <span>{t('Threads')}</span>
              </a>
              <a
                className="gh-portal-share-more-item"
                href={socialLinks.bluesky}
                rel="noopener noreferrer"
                role="menuitem"
                target="_blank"
                onClick={onClickMoreItem}
              >
                <span aria-hidden="true" className="gh-portal-share-more-item-icon">
                  <BlueSkyIcon />
                </span>
                <span>{t('Bluesky')}</span>
              </a>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default ShareModal;
