import type { ComponentType } from 'react';
import AppContext from '../../app-context';
import CloseButton from './close-button';
import BackButton from './back-button';
import { useContext, useRef } from 'react';
import Switch from './switch';
import { getSiteNewsletters, hasMemberGotEmailSuppression } from '../../utils/helpers';
import ActionButton from './action-button';
import { t } from '../../utils/i18n';
import type { Newsletter } from '../../types/site';

function AccountHeader() {
  const { brandColor, lastPage, doAction } = useContext(AppContext);
  return (
    <header className="gh-portal-detail-header">
      <BackButton
        brandColor={brandColor}
        hidden={!lastPage}
        onClick={() => {
          doAction('back');
        }}
      />
      <h3 className="gh-portal-main-title">{t('Email preferences')}</h3>
    </header>
  );
}

type NewsletterRef = { id: string };

type NewsletterPrefSectionProps = {
  newsletter: Newsletter;
  subscribedNewsletters: NewsletterRef[];
  setSubscribedNewsletters: (newsletters: NewsletterRef[]) => void;
};

function NewsletterPrefSection({
  newsletter,
  subscribedNewsletters,
  setSubscribedNewsletters,
}: NewsletterPrefSectionProps) {
  const isChecked = subscribedNewsletters.some((d) => {
    return d.id === newsletter?.id;
  });

  const handleToggle = () => {
    let updatedNewsletters: NewsletterRef[] = [];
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
      data-testid="newsletter-toggle"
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
      <div className="gh-portal-list-detail">
        <h3>{newsletter.name}</h3>
        <p>{newsletter?.description}</p>
      </div>
      <div style={{ display: 'flex', alignItems: 'center' }} onClick={(e) => e.stopPropagation()}>
        <Switch
          checked={isChecked}
          dataTestId="switch-input"
          id={newsletter.id}
          label={newsletter.name}
          presentational={true}
          onToggle={handleToggle}
        />
      </div>
    </section>
  );
}

type CommentsSectionProps = {
  updateCommentNotifications: (enabled: boolean) => unknown;
  isCommentsEnabled: boolean;
  enableCommentNotifications: boolean;
};

function CommentsSection({
  updateCommentNotifications,
  isCommentsEnabled,
  enableCommentNotifications,
}: CommentsSectionProps) {
  const isChecked = !!enableCommentNotifications;
  // Ref-based guard so rapid synchronous clicks see the in-flight state
  // immediately — state updates wouldn't be visible until the next render.
  const isUpdatingRef = useRef(false);

  if (!isCommentsEnabled) {
    return null;
  }

  // Guard inside handleToggle so both the row click path and the inner
  // Switch's onToggle path are protected from concurrent updates.
  const handleToggle = async () => {
    if (isUpdatingRef.current) {
      return;
    }
    isUpdatingRef.current = true;
    try {
      await updateCommentNotifications(!isChecked);
    } finally {
      isUpdatingRef.current = false;
    }
  };

  return (
    <section
      aria-pressed={isChecked}
      className="gh-portal-list-toggle-wrapper gh-portal-list-clickable"
      data-testid="comment-toggle"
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
      <div className="gh-portal-list-detail">
        <h3>{t('Comments')}</h3>
        <p>{t('Get notified when someone replies to your comment')}</p>
      </div>
      <div style={{ display: 'flex', alignItems: 'center' }} onClick={(e) => e.stopPropagation()}>
        <Switch
          checked={isChecked}
          dataTestId="switch-input"
          id="comments"
          label={t('Comments')}
          presentational={true}
          onToggle={handleToggle}
        />
      </div>
    </section>
  );
}

type UpdatesAndAnnouncementsSectionProps = {
  updateUpdatesAndAnnouncements: (enabled: boolean) => unknown;
  canChangeUpdatesAndAnnouncements: boolean;
  enableUpdatesAndAnnouncements: boolean;
};

function UpdatesAndAnnouncementsSection({
  updateUpdatesAndAnnouncements,
  canChangeUpdatesAndAnnouncements,
  enableUpdatesAndAnnouncements,
}: UpdatesAndAnnouncementsSectionProps) {
  const { site } = useContext(AppContext);
  // Ref-based guard so rapid synchronous clicks see the in-flight state
  // immediately — state updates wouldn't be visible until the next render.
  const isUpdatingRef = useRef(false);

  if (!canChangeUpdatesAndAnnouncements) {
    return null;
  }

  // Guard inside handleToggle so both the row click path and the inner
  // Switch's onToggle path are protected from concurrent updates.
  const handleToggle = async () => {
    if (isUpdatingRef.current) {
      return;
    }
    isUpdatingRef.current = true;
    try {
      await updateUpdatesAndAnnouncements(!enableUpdatesAndAnnouncements);
    } finally {
      isUpdatingRef.current = false;
    }
  };

  return (
    <section
      aria-pressed={!!enableUpdatesAndAnnouncements}
      className="gh-portal-list-toggle-wrapper gh-portal-list-clickable"
      data-testid="updates-and-announcements-toggle"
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
      <div className="gh-portal-list-detail">
        <h3>{t('Updates & announcements')}</h3>
        <p>{t('Occasional updates from {siteTitle}', { siteTitle: site?.title })}</p>
      </div>
      <div style={{ display: 'flex', alignItems: 'center' }} onClick={(e) => e.stopPropagation()}>
        <Switch
          checked={enableUpdatesAndAnnouncements}
          dataTestId="switch-input"
          id="updates-and-announcements"
          label={t('Updates & announcements')}
          presentational={true}
          onToggle={handleToggle}
        />
      </div>
    </section>
  );
}

type NewsletterPrefsProps = {
  subscribedNewsletters: NewsletterRef[];
  setSubscribedNewsletters: (newsletters: NewsletterRef[]) => void;
  hasNewslettersEnabled: boolean;
};

function NewsletterPrefs({
  subscribedNewsletters,
  setSubscribedNewsletters,
  hasNewslettersEnabled,
}: NewsletterPrefsProps) {
  const { site } = useContext(AppContext);
  const newsletters = getSiteNewsletters({ site });
  if (!hasNewslettersEnabled) {
    return null;
  }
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

function EmailHelpSection() {
  const { doAction } = useContext(AppContext);
  return (
    <section className="gh-portal-list-help">
      <span className="gh-portal-list-help-label">{t('Not receiving emails?')}</span>
      <button
        className="gh-portal-btn-text gh-email-faq-page-button"
        type="button"
        onClick={() =>
          doAction('switchPage', { page: 'emailReceivingFAQ', pageData: { direct: false } })
        }
      >
        {t('Get help')} <span className="right-arrow">&rarr;</span>
      </button>
    </section>
  );
}

type ShowPaidMemberMessageProps = {
  site: { title?: string | undefined } | null | undefined;
  isPaid: boolean | null | undefined;
};

function ShowPaidMemberMessage({ site, isPaid }: ShowPaidMemberMessageProps) {
  if (isPaid) {
    return (
      <p className="gh-portal-btn-unsubscribe-note">
        {t('Unsubscribing from emails will not cancel your paid subscription to {title}', {
          title: site?.title,
        })}
      </p>
    );
  }
  return null;
}

export type NewsletterManagementProps = {
  hasNewslettersEnabled: boolean;
  notification?: ComponentType | undefined;
  subscribedNewsletters: NewsletterRef[];
  updateSubscribedNewsletters: (
    newsletters: NewsletterRef[],
    enableUpdatesAndAnnouncements?: boolean,
  ) => unknown;
  updateCommentNotifications: (enabled: boolean) => unknown;
  updateUpdatesAndAnnouncements: (enabled: boolean) => unknown;
  unsubscribeAll: () => unknown;
  isPaidMember: boolean | null | undefined;
  isCommentsEnabled: boolean;
  enableCommentNotifications: boolean;
  canChangeUpdatesAndAnnouncements: boolean;
  enableUpdatesAndAnnouncements: boolean | null;
};

export default function NewsletterManagement({
  hasNewslettersEnabled,
  notification,
  subscribedNewsletters,
  updateSubscribedNewsletters,
  updateCommentNotifications,
  updateUpdatesAndAnnouncements,
  unsubscribeAll,
  isPaidMember,
  isCommentsEnabled,
  enableCommentNotifications,
  canChangeUpdatesAndAnnouncements,
  enableUpdatesAndAnnouncements,
}: NewsletterManagementProps) {
  const { brandColor, member, site } = useContext(AppContext);

  // Snapshot the updates & announcements value when the modal opens. When the member has no
  // explicit preference yet (null), derive it from whether any newsletter is subscribed at open
  // time and keep it fixed while open, so toggling a newsletter doesn't also appear to flip
  // updates & announcements.
  const wasInitiallySubscribedToAnyNewsletters = useRef(!!subscribedNewsletters?.length).current;
  const hasExplicitUpdatesPreference =
    enableUpdatesAndAnnouncements !== null && enableUpdatesAndAnnouncements !== undefined;
  const effectiveEnableUpdatesAndAnnouncements = hasExplicitUpdatesPreference
    ? enableUpdatesAndAnnouncements
    : wasInitiallySubscribedToAnyNewsletters;

  const hasNoCommentSubscription =
    (isCommentsEnabled && !enableCommentNotifications) || !isCommentsEnabled;
  const hasNoUpdatesSubscription =
    (canChangeUpdatesAndAnnouncements && !effectiveEnableUpdatesAndAnnouncements) ||
    !canChangeUpdatesAndAnnouncements;
  const isDisabled =
    !subscribedNewsletters?.length && hasNoCommentSubscription && hasNoUpdatesSubscription;
  const EmptyNotification = () => {
    return null;
  };
  const FinalNotification = notification || EmptyNotification;
  return (
    <div className="gh-portal-content with-footer">
      <div className="gh-portal-email-preferences-header">
        <AccountHeader />
        <FinalNotification />
      </div>
      <CloseButton brandColor={brandColor} />
      <div className="gh-portal-section flex">
        <div className="gh-portal-list">
          <NewsletterPrefs
            hasNewslettersEnabled={hasNewslettersEnabled}
            setSubscribedNewsletters={(updatedNewsletters) => {
              const newsletters = updatedNewsletters.map((d) => {
                return {
                  id: d.id,
                };
              });
              if (canChangeUpdatesAndAnnouncements && !hasExplicitUpdatesPreference) {
                updateSubscribedNewsletters(newsletters, effectiveEnableUpdatesAndAnnouncements);
              } else {
                updateSubscribedNewsletters(newsletters);
              }
            }}
            subscribedNewsletters={subscribedNewsletters}
          />
          <CommentsSection
            enableCommentNotifications={enableCommentNotifications}
            isCommentsEnabled={isCommentsEnabled}
            updateCommentNotifications={updateCommentNotifications}
          />
          <UpdatesAndAnnouncementsSection
            canChangeUpdatesAndAnnouncements={canChangeUpdatesAndAnnouncements}
            enableUpdatesAndAnnouncements={effectiveEnableUpdatesAndAnnouncements}
            updateUpdatesAndAnnouncements={updateUpdatesAndAnnouncements}
          />
          {hasMemberGotEmailSuppression({ member }) && !isDisabled && <EmailHelpSection />}
        </div>
      </div>
      <div className="gh-portal-btn-unsubscribe">
        <ActionButton
          brandColor={brandColor}
          dataTestId="unsubscribe-from-all-emails"
          disabled={isDisabled}
          isDestructive={true}
          isPrimary={false}
          isRunning={false}
          label={t('Unsubscribe from all emails')}
          style={{ width: '100%' }}
          onClick={() => {
            unsubscribeAll();
          }}
        />
        <ShowPaidMemberMessage isPaid={isPaidMember} site={site} />
      </div>
    </div>
  );
}
