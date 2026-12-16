import { useContext } from 'react';
import type { PropsWithChildren } from 'react';
import AppContext from '../../app-context';
import CloseButton from '../common/close-button';
import ActionButton from '../common/action-button';
import WarningIcon from '../../images/icons/warning-outline.svg?react';
import * as Sentry from '@sentry/react';
import { t } from '../../utils/i18n';

export const TipsAndDonationsErrorStyle = `
    .gh-portal-tips-and-donations .gh-tips-and-donations-icon-error {
        padding: 10px 0;
        text-align: center;
        width: 48px;
        margin: 0 auto;
        color: #f50b23;
    }

    .gh-portal-tips-donations .gh-tips-donations-icon.gh-feedback-icon-error {
        color: #f50b23;
        width: 96px;
    }

    .gh-portal-tips-and-donations .gh-portal-text-center {
        padding: 16px 32px 12px;
    }
`;

type SupportErrorProps = {
  error?: string;
};

const SupportError = ({ error }: PropsWithChildren<SupportErrorProps>) => {
  const { doAction } = useContext(AppContext);
  const errorTitle = t('Sorry, that didn’t work.');
  const errorMessage = error || t('There was an error processing your payment. Please try again.');
  const buttonLabel = t('Close');

  if (error) {
    // Log error to Sentry
    Sentry.captureException(error);
  }

  return (
    <div className="gh-portal-content gh-portal-tips-and-donations">
      <CloseButton />

      <div className="gh-tips-and-donations-icon-error">
        <WarningIcon />
      </div>
      <h1 className="gh-portal-main-title">{errorTitle}</h1>
      <p className="gh-portal-text-center">{errorMessage}</p>
      <ActionButton
        brandColor="#000000"
        classes={'sticky bottom'}
        disabled={false}
        isDestructive={true}
        isRunning={false}
        label={buttonLabel}
        style={{ width: '100%' }}
        tabIndex={3}
        onClick={() => doAction('closePopup')}
      />
    </div>
  );
};

export default SupportError;
