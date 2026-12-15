import React from 'react';
import AppContext from '../../app-context';
import CloseIcon from '../../images/icons/close.svg?react';

type CloseButtonProps = {
  brandColor?: string | undefined;
  onClick?: (() => void) | undefined;
};

export default class CloseButton extends React.Component<CloseButtonProps> {
  declare context: React.ContextType<typeof AppContext>;

  static override contextType = AppContext;

  closePopup = () => {
    this.context.doAction('closePopup');
  };

  override render() {
    const { brandColor, onClick } = this.props;
    const closeIconColor = brandColor || this.context.brandColor;

    return (
      <button
        aria-label="Close popup"
        className="gh-portal-closeicon-container"
        data-test-button="close-popup"
        data-testid="close-popup"
        type="button"
        onClick={onClick || this.closePopup}
      >
        <CloseIcon
          aria-hidden="true"
          className="gh-portal-closeicon"
          style={closeIconColor ? { color: closeIconColor } : undefined}
        />
      </button>
    );
  }
}
