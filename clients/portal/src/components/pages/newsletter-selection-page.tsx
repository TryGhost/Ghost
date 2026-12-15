import AppContext from '../../app-context';
import { useContext, useState } from 'react';
import Switch from '../common/switch';
import { getSiteNewsletters, hasOnlyFreePlan } from '../../utils/helpers';
import ActionButton from '../common/action-button';
import LockIcon from '../../images/icons/lock.svg?react';
import { t } from '../../utils/i18n';
import type { PageData } from '../../types/navigation';
import type { Newsletter } from '../../types/site';

type NewsletterListProps = {
  subscribedNewsletters: Newsletter[];
  setSubscribedNewsletters: (newsletters: Newsletter[]) => void;
};

type NewsletterPrefSectionProps = NewsletterListProps & {
  newsletter: Newsletter;
};

export type NewsletterStepData = PageData & { plan: string };

type NewsletterSelectionPageProps = {
  pageData?: NewsletterStepData;
  onBack?: () => void;
};

function NewsletterPrefSection({
  newsletter,
  subscribedNewsletters,
  setSubscribedNewsletters,
}: NewsletterPrefSectionProps) {
  const isChecked = subscribedNewsletters.some((d) => {
    return d.id === newsletter?.id;
  });
  if (newsletter.paid) {
    return (
      <section className="gh-portal-list-toggle-wrapper" data-testid="toggle-wrapper">
        <div className="gh-portal-list-detail gh-portal-list-big">
          <h3>{newsletter.name}</h3>
          <p>{newsletter.description}</p>
        </div>
        <div className="gh-portal-lock-icon-container">
          <LockIcon
            className="gh-portal-lock-icon"
            title={t('Unlock access to all newsletters by becoming a paid subscriber.')}
          />
        </div>
      </section>
    );
  }

  const handleToggle = () => {
    let updatedNewsletters: Newsletter[] = [];
    if (isChecked) {
      updatedNewsletters = subscribedNewsletters.filter((d) => {
        return d.id !== newsletter.id;
      });
    } else {
      updatedNewsletters = subscribedNewsletters
        .filter((d) => {
          return d.id !== newsletter.id;
        })
        .concat(newsletter);
    }
    setSubscribedNewsletters(updatedNewsletters);
  };

  return (
    <section
      aria-pressed={isChecked}
      className="gh-portal-list-toggle-wrapper gh-portal-list-clickable"
      data-testid="toggle-wrapper"
      role="button"
      tabIndex={0}
      onClick={handleToggle}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) {
          return;
        }
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          handleToggle();
        }
      }}
    >
      <div className="gh-portal-list-detail gh-portal-list-big">
        <h3>{newsletter.name}</h3>
        <p>{newsletter.description}</p>
      </div>
      <div onClick={(e) => e.stopPropagation()}>
        <Switch
          checked={isChecked}
          id={newsletter.id}
          label={newsletter.name}
          presentational={true}
          onToggle={handleToggle}
        />
      </div>
    </section>
  );
}

function NewsletterPrefs({ subscribedNewsletters, setSubscribedNewsletters }: NewsletterListProps) {
  const { site } = useContext(AppContext);
  const newsletters = getSiteNewsletters({ site });
  return (
    <>
      {newsletters.map((newsletter) => {
        return (
          <NewsletterPrefSection
            key={newsletter?.id}
            newsletter={newsletter}
            setSubscribedNewsletters={setSubscribedNewsletters}
            subscribedNewsletters={subscribedNewsletters}
          />
        );
      })}
    </>
  );
}

export default function NewsletterSelectionPage({
  pageData,
  onBack,
}: React.PropsWithChildren<NewsletterSelectionPageProps> = {}) {
  const { brandColor, site, doAction, action } = useContext(AppContext);
  const siteNewsletters = getSiteNewsletters({ site });
  const defaultNewsletters = siteNewsletters.filter((d) => {
    return d.subscribe_on_signup;
  });
  // const tier = getProductFromPrice({site, priceId: pageData.plan});
  // const tierName = tier?.name;
  let isRunning = false;
  if (action === 'signup:running') {
    isRunning = true;
  }
  let label = t('Continue');
  if (action === 'signup:failed') {
    label = t('Retry');
  }

  const disabled = action === 'signup:running' ? true : false;

  const [subscribedNewsletters, setSubscribedNewsletters] =
    useState<Newsletter[]>(defaultNewsletters);
  return (
    <div className="gh-portal-content with-footer gh-portal-newsletter-selection">
      <p className="gh-portal-text-center gh-portal-text-large">{t('Choose your newsletters')}</p>
      <div className="gh-portal-section">
        <div className="gh-portal-list">
          <NewsletterPrefs
            setSubscribedNewsletters={setSubscribedNewsletters}
            subscribedNewsletters={subscribedNewsletters}
          />
        </div>
      </div>
      <footer className="gh-portal-action-footer">
        <div style={{ width: '100%' }}>
          <div style={{ marginBottom: '20px' }}>
            <ActionButton
              brandColor={brandColor}
              disabled={disabled}
              isRunning={isRunning}
              label={label}
              style={{ width: '100%' }}
              onClick={() => {
                const newsletters = subscribedNewsletters.map((d) => {
                  return {
                    id: d.id,
                    name: d.name,
                  };
                });
                if (!pageData) {
                  throw new TypeError('Signup details are required to choose newsletters');
                }
                const { name, email, plan, phonenumber, offerId } = pageData;
                doAction('signup', { name, email, plan, phonenumber, newsletters, offerId });
              }}
            />
          </div>
          {!hasOnlyFreePlan({ site }) ? (
            <div>
              <button
                className="gh-portal-btn gh-portal-btn-link gh-portal-btn-different-plan"
                type="button"
                onClick={() => {
                  if (!onBack) {
                    throw new TypeError('The previous signup step is unavailable');
                  }
                  onBack();
                }}
              >
                <span>{t('Choose a different plan')}</span>
              </button>
            </div>
          ) : null}
        </div>
      </footer>
    </div>
  );
}
