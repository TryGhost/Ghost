import AppContext from '../../app-context';
import ActionButton from '../common/action-button';
import { useContext, useEffect, useState } from 'react';
import { getSiteNewsletters, hasNewsletterSendingEnabled } from '../../utils/helpers';
import NewsletterManagement from '../common/newsletter-management';
import CloseButton from '../common/close-button';
import WarningIcon from '../../images/icons/warning-fill.svg?react';
import Interpolate from '@doist/react-interpolate';
import LoadingPage from './loading-page';
import { t } from '../../utils/i18n';
import type { MemberNewsletterPreferences } from '../../types/member';
import type { PageData } from '../../types/navigation';
import type { Newsletter } from '../../types/site';
import type { GhostApi } from '../../utils/api';

function SiteLogo() {
  const { site } = useContext(AppContext);
  const siteLogo = site.icon;

  if (siteLogo) {
    return <img alt={site.title} className="gh-portal-unsubscribe-logo" src={siteLogo} />;
  }
  return null;
}

function AccountHeader() {
  const { site } = useContext(AppContext);
  const siteTitle = site.title || '';
  return (
    <header className="gh-portal-header">
      <SiteLogo />
      <h2 className="gh-portal-publication-title">{siteTitle}</h2>
    </header>
  );
}

type UnsubscribeErrorPageProps = {
  message: string;
};

function UnsubscribeErrorPage({ message }: UnsubscribeErrorPageProps) {
  const { doAction } = useContext(AppContext);
  return (
    <div className="gh-portal-content gh-portal-feedback with-footer">
      <CloseButton />
      <div className="gh-feedback-icon gh-feedback-icon-error">
        <WarningIcon />
      </div>
      <h1 className="gh-portal-main-title">{t("That didn't go to plan")}</h1>
      <div>
        <p className="gh-portal-text-center">{message}</p>
      </div>
      <ActionButton
        brandColor="#000000"
        classes={'sticky bottom'}
        disabled={false}
        isRunning={false}
        label={t('Close')}
        style={{ width: '100%' }}
        tabIndex={3}
        onClick={() => doAction('closePopup')}
      />
    </div>
  );
}

type NewsletterRef = Pick<Newsletter, 'id'>;

type NewsletterPreferenceUpdate = {
  newsletters?: NewsletterRef[] | undefined;
  enableCommentNotifications?: boolean | undefined;
  enableUpdatesAndAnnouncements?: boolean | undefined;
};

type UpdateMemberNewslettersOptions = NewsletterPreferenceUpdate & {
  api: GhostApi | undefined;
  memberUuid: PageData['uuid'];
  key: PageData['key'];
};

async function updateMemberNewsletters({
  api,
  memberUuid,
  key,
  newsletters,
  enableCommentNotifications,
  enableUpdatesAndAnnouncements,
}: UpdateMemberNewslettersOptions) {
  try {
    if (!api) {
      throw new TypeError('Newsletter preferences require the Portal API');
    }
    return await api.member.updateNewsletters({
      uuid: memberUuid,
      key,
      newsletters,
      enableCommentNotifications,
      enableUpdatesAndAnnouncements,
    });
  } catch (e) {
    // ignore auto unsubscribe error
    return undefined;
  }
}

// NOTE: This modal is available even if not logged in, but because it's possible to also be logged in while making modifications,
//  we need to update the member data in the context if logged in.
export default function UnsubscribePage() {
  const { site, api, pageData, member: loggedInMember, doAction } = useContext(AppContext);
  if (!pageData) {
    throw new TypeError(`Cannot read properties of ${pageData} (reading 'uuid')`);
  }
  // member is the member data fetched from the API based on the uuid and its state is limited to just this modal, not all of Portal
  const [member, setMember] = useState<Partial<MemberNewsletterPreferences> | null | undefined>();
  const loggedInAsDifferentMember = !!loggedInMember && loggedInMember.uuid !== pageData.uuid;
  const [loading, setLoading] = useState(true);
  const siteNewsletters = getSiteNewsletters({ site });
  const defaultNewsletters = siteNewsletters.filter((d) => {
    return d.subscribe_on_signup;
  });
  const [hasInteracted, setHasInteracted] = useState(false);
  const [subscribedNewsletters, setSubscribedNewsletters] =
    useState<NewsletterRef[]>(defaultNewsletters);
  const [showPrefs, setShowPrefs] = useState(false);
  const { comments_enabled: commentsEnabled } = site;
  const canChangeUpdatesAndAnnouncements = !!site.labs?.automations;
  const {
    enable_comment_notifications: enableCommentNotifications = false,
    enable_updates_and_announcements: enableUpdatesAndAnnouncements,
  } = member || {};

  const hasNewslettersEnabled = hasNewsletterSendingEnabled({ site });

  const updateNewsletters = async (
    newsletters: NewsletterRef[],
    enableUpdatesAndAnnouncementsValue?: boolean,
  ) => {
    const update: NewsletterPreferenceUpdate = { newsletters };
    if (enableUpdatesAndAnnouncementsValue !== undefined) {
      update.enableUpdatesAndAnnouncements = enableUpdatesAndAnnouncementsValue;
    }
    if (loggedInMember) {
      doAction('updateNewsletterPreference', update);
    } else {
      await updateMemberNewsletters({
        api,
        memberUuid: pageData.uuid,
        key: pageData.key,
        ...update,
      });
    }
    setSubscribedNewsletters(newsletters);
    const notification = {
      action: `updated:success`,
      message: t('Email preferences updated.'),
    };
    doAction('showPopupNotification', notification);
  };

  const updateMemberPreference = async (
    update: NewsletterPreferenceUpdate,
    successMessage: string,
  ) => {
    let updatedData;
    if (loggedInMember) {
      // when we have a member logged in, we need to update the newsletters in the context
      const result = await doAction('updateNewsletterPreference', { ...update, successMessage });
      updatedData = result?.member;
    } else {
      updatedData = await updateMemberNewsletters({
        api,
        memberUuid: pageData.uuid,
        key: pageData.key,
        ...update,
      });
      doAction(
        'showPopupNotification',
        updatedData
          ? { action: 'updated:success', message: successMessage }
          : {
              action: 'updateNewsletter:failed',
              status: 'error',
              message: t('Failed to update newsletter settings'),
            },
      );
    }
    if (updatedData) {
      setMember(updatedData);
    }
  };

  const updateCommentNotifications = (enabled: boolean) =>
    updateMemberPreference(
      { enableCommentNotifications: enabled },
      t('Comment preferences updated.'),
    );

  const updateUpdatesAndAnnouncements = (enabled: boolean) =>
    updateMemberPreference(
      { enableUpdatesAndAnnouncements: enabled },
      t('Email preferences updated.'),
    );

  const unsubscribeAll = async () => {
    let updatedMember: Partial<MemberNewsletterPreferences>;
    if (loggedInMember) {
      await doAction('updateNewsletterPreference', {
        newsletters: [],
        enableCommentNotifications: false,
        enableUpdatesAndAnnouncements: false,
      });
      updatedMember = { ...loggedInMember };
      updatedMember.newsletters = [];
      updatedMember.enable_comment_notifications = false;
      updatedMember.enable_updates_and_announcements = false;
    } else {
      if (!api) {
        throw new TypeError('Newsletter preferences require the Portal API');
      }
      updatedMember = await api.member.updateNewsletters({
        uuid: pageData.uuid,
        key: pageData.key,
        newsletters: [],
        enableCommentNotifications: false,
        enableUpdatesAndAnnouncements: false,
      });
    }
    setSubscribedNewsletters([]);
    setMember(updatedMember);
    doAction('showPopupNotification', {
      action: 'updated:success',
      message: t(`Unsubscribed from all emails.`),
    });
  };

  // This handles the url query param actions that ultimately launch this component/modal
  useEffect(() => {
    (async () => {
      if (loggedInAsDifferentMember) {
        // the error render below doesn't stop this effect from running, so bail explicitly
        return;
      }
      let memberData;
      try {
        if (!api) {
          throw new TypeError('Newsletter preferences require the Portal API');
        }
        memberData = await api.member.newsletters({ uuid: pageData.uuid, key: pageData.key });
        setMember(memberData ?? null);
        setLoading(false);
      } catch (e) {
        // eslint-disable-next-line no-console
        console.error('[PORTAL] Error fetching member newsletters', e);
        setMember(null);
        setLoading(false);
        return;
      }

      if (memberData === null) {
        return;
      }

      const memberNewsletters = memberData?.newsletters || [];
      setSubscribedNewsletters(memberNewsletters);
      if (siteNewsletters?.length === 1 && !commentsEnabled && !pageData.newsletterUuid) {
        // Unsubscribe from all the newsletters, because we only have one
        await updateNewsletters([]);
      } else if (pageData.newsletterUuid) {
        // Unsubscribe link for a specific newsletter
        await updateNewsletters(
          memberNewsletters?.filter((d) => {
            return d.uuid !== pageData.newsletterUuid;
          }),
        );
      } else if (pageData.comments && commentsEnabled) {
        // Unsubscribe link for comments
        await updateCommentNotifications(false);
      } else if (pageData.updatesAndAnnouncements && canChangeUpdatesAndAnnouncements) {
        // Unsubscribe link for updates & announcements (automation emails)
        await updateUpdatesAndAnnouncements(false);
      }
    })();
  }, [
    commentsEnabled,
    canChangeUpdatesAndAnnouncements,
    loggedInAsDifferentMember,
    pageData.uuid,
    pageData.newsletterUuid,
    pageData.comments,
    pageData.updatesAndAnnouncements,
    site.url,
    siteNewsletters?.length,
  ]);

  if (loggedInAsDifferentMember) {
    return (
      <UnsubscribeErrorPage
        message={t(
          'This unsubscribe link belongs to a different email address than the one you are signed in with.',
        )}
      />
    );
  }

  if (loading) {
    // Loading member data from the API based on the uuid
    return <LoadingPage />;
  }

  // Case: invalid uuid passed
  if (!member) {
    return (
      <UnsubscribeErrorPage
        message={t(
          "We couldn't unsubscribe you as the email address was not found. Please contact the site owner.",
        )}
      />
    );
  }

  // Case: Single active newsletter
  if (siteNewsletters?.length === 1 && !commentsEnabled && !showPrefs) {
    return (
      <div className="gh-portal-content gh-portal-unsubscribe with-footer">
        <CloseButton />
        <AccountHeader />
        <h1 className="gh-portal-main-title">{t('Successfully unsubscribed')}</h1>
        <div>
          <p className="gh-portal-text-center">
            <Interpolate
              mapping={{
                memberEmail: <strong>{member?.email}</strong>,
              }}
              string={t('{memberEmail} will no longer receive this newsletter.')}
            />
          </p>
          <p className="gh-portal-text-center">
            <Interpolate
              mapping={{
                button: (
                  <button
                    className="gh-portal-btn-link gh-portal-btn-branded gh-portal-btn-inline"
                    type="button"
                    onClick={() => {
                      setShowPrefs(true);
                    }}
                  />
                ),
              }}
              string={t("Didn't mean to do this? Manage your preferences <button>here</button>.")}
            />
          </p>
        </div>
      </div>
    );
  }

  const HeaderNotification = () => {
    if (pageData.comments && commentsEnabled) {
      const hideClassName = hasInteracted || enableCommentNotifications ? 'gh-portal-hide' : '';
      return (
        <>
          <p className={`gh-portal-text-center gh-portal-header-message ${hideClassName}`}>
            <Interpolate
              mapping={{
                memberEmail: <strong>{member?.email}</strong>,
              }}
              string={t(
                '{memberEmail} will no longer receive emails when someone replies to your comments.',
              )}
            />
          </p>
        </>
      );
    }
    if (pageData.updatesAndAnnouncements && canChangeUpdatesAndAnnouncements) {
      const hideClassName =
        hasInteracted || enableUpdatesAndAnnouncements !== false ? 'gh-portal-hide' : '';
      return (
        <>
          <p className={`gh-portal-text-center gh-portal-header-message ${hideClassName}`}>
            <Interpolate
              mapping={{
                memberEmail: <strong>{member?.email}</strong>,
              }}
              string={t('{memberEmail} will no longer receive updates & announcements.')}
            />
          </p>
        </>
      );
    }
    const unsubscribedNewsletter = siteNewsletters?.find((d) => {
      return d.uuid === pageData.newsletterUuid;
    });

    if (!unsubscribedNewsletter) {
      return null;
    }

    const hideClassName = hasInteracted ? 'gh-portal-hide' : '';
    return (
      <>
        <p className={`gh-portal-text-center gh-portal-header-message ${hideClassName}`}>
          <Interpolate
            mapping={{
              memberEmail: <strong>{member?.email}</strong>,
              newsletterName: <strong>{unsubscribedNewsletter?.name}</strong>,
            }}
            string={t('{memberEmail} will no longer receive {newsletterName} newsletter.')}
          />
        </p>
      </>
    );
  };

  return (
    <NewsletterManagement
      canChangeUpdatesAndAnnouncements={canChangeUpdatesAndAnnouncements}
      enableCommentNotifications={enableCommentNotifications}
      enableUpdatesAndAnnouncements={enableUpdatesAndAnnouncements ?? null}
      hasNewslettersEnabled={hasNewslettersEnabled}
      isCommentsEnabled={commentsEnabled !== 'off'}
      isPaidMember={member?.status !== 'free'}
      notification={HeaderNotification}
      subscribedNewsletters={subscribedNewsletters}
      unsubscribeAll={async () => {
        await unsubscribeAll();
        setHasInteracted(true);
      }}
      updateCommentNotifications={updateCommentNotifications}
      updateSubscribedNewsletters={async (newsletters, enableUpdatesAndAnnouncementsValue) => {
        await updateNewsletters(newsletters, enableUpdatesAndAnnouncementsValue);
        setHasInteracted(true);
      }}
      updateUpdatesAndAnnouncements={updateUpdatesAndAnnouncements}
    />
  );
}
