import type { MouseEventHandler } from 'react';
import { t } from '../../../../utils/i18n';

type AccountFooterProps = {
  handleSignout: MouseEventHandler<HTMLButtonElement>;
  supportAddress?: string;
};

const AccountFooter = ({ handleSignout, supportAddress = '' }: AccountFooterProps) => {
  const supportAddressMail = `mailto:${supportAddress}`;
  return (
    <footer className="gh-portal-account-footer">
      <ul className="gh-portal-account-footermenu">
        <li>
          <button
            aria-label="logout"
            className="gh-portal-btn"
            data-test-button="footer-signout"
            name="logout"
            type="button"
            onClick={(e) => handleSignout(e)}
          >
            {t('Sign out')}
          </button>
        </li>
      </ul>
      <div className="gh-portal-account-footerright">
        <ul className="gh-portal-account-footermenu">
          <li>
            <a
              className="gh-portal-btn gh-portal-btn-branded"
              data-test-link="footer-support"
              href={supportAddressMail}
              rel="noopener noreferrer"
              target="_blank"
            >
              {t('Contact support')}
            </a>
          </li>
        </ul>
      </div>
    </footer>
  );
};

export default AccountFooter;
