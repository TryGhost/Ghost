import React from 'react';
import AppContext from '../../app-context';
import { t } from '../../utils/i18n';

type SiteTitleBackButtonProps = {
  onBack?: (() => void) | undefined;
};

export default class SiteTitleBackButton extends React.Component<SiteTitleBackButtonProps> {
  static override contextType = AppContext;
  declare context: React.ContextType<typeof AppContext>;

  override render() {
    return (
      <>
        <button
          className="gh-portal-btn gh-portal-btn-site-title-back"
          type="button"
          onClick={() => {
            if (this.props.onBack) {
              this.props.onBack();
            } else {
              this.context.doAction('closePopup');
            }
          }}
        >
          <span>&larr; </span> {t('Back')}
        </button>
      </>
    );
  }
}
