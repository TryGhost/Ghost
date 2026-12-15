import AppContext from '../../app-context';
import { useContext, useEffect, useState } from 'react';
import { isPaidMember, getSiteNewsletters, hasNewsletterSendingEnabled } from '../../utils/helpers';
import NewsletterManagement from '../common/newsletter-management';
import Interpolate from '@doist/react-interpolate';
import { t } from '../../utils/i18n';
import type { PageData } from '../../types/navigation';
import type { ActionData } from '../../types/portal-action';

export default function AccountEmailPage() {
  const { member, doAction, site, pageData } = useContext(AppContext);
  let newsletterUuid: PageData['newsletterUuid'];
  let action: PageData['action'];
  if (pageData) {
    newsletterUuid = pageData.newsletterUuid;
    action = pageData.action;
  }
  const [hasInteracted, setHasInteracted] = useState(true);
  const siteNewsletters = getSiteNewsletters({ site });

  const hasNewslettersEnabled = hasNewsletterSendingEnabled({ site });
  // Redirect to signin page if member is not available
  useEffect(() => {
    if (!member) {
      doAction('switchPage', {
        page: 'signin',
      });
    }
  }, [member, doAction]);

  // this results in an infinite loop, needs to run only once...
  useEffect(() => {
    // attempt auto-unsubscribe if we were redirected here from an unsubscribe link
    if (newsletterUuid && action === 'unsubscribe') {
      // Filter out the newsletter that matches the uuid
      const remainingNewsletterSubscriptions = member?.newsletters?.filter(
        (n) => n.uuid !== newsletterUuid,
      );
      if (remainingNewsletterSubscriptions) {
        setSubscribedNewsletters(remainingNewsletterSubscriptions);
        setHasInteracted(false); // this shows the dialog
        doAction('updateNewsletterPreference', { newsletters: remainingNewsletterSubscriptions });
      }
    }
  }, []);

  const HeaderNotification = () => {
    if (pageData?.comments && commentsEnabled) {
      const hideClassName = hasInteracted ? 'gh-portal-hide' : '';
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
    const unsubscribedNewsletter = siteNewsletters?.find((d) => {
      return d.uuid === pageData?.newsletterUuid;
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

  const defaultSubscribedNewsletters = [...(member?.newsletters || [])];
  const [subscribedNewsletters, setSubscribedNewsletters] = useState<{ id: string }[]>(
    defaultSubscribedNewsletters,
  );
  const { comments_enabled: commentsEnabled } = site;
  const canChangeUpdatesAndAnnouncements = !!site.labs?.automations;
  const {
    enable_comment_notifications: enableCommentNotifications,
    enable_updates_and_announcements: enableUpdatesAndAnnouncements,
  } = member || {};

  useEffect(() => {
    setSubscribedNewsletters(member?.newsletters || []);
  }, [member?.newsletters]);

  return (
    <NewsletterManagement
      canChangeUpdatesAndAnnouncements={canChangeUpdatesAndAnnouncements}
      enableCommentNotifications={enableCommentNotifications ?? false}
      enableUpdatesAndAnnouncements={enableUpdatesAndAnnouncements ?? null}
      hasNewslettersEnabled={hasNewslettersEnabled}
      isCommentsEnabled={commentsEnabled !== 'off'}
      isPaidMember={isPaidMember({ member })}
      notification={newsletterUuid ? HeaderNotification : undefined}
      subscribedNewsletters={subscribedNewsletters}
      unsubscribeAll={() => {
        setSubscribedNewsletters([]);
        doAction('showPopupNotification', {
          action: 'updated:success',
          message: t(`Unsubscribed from all emails.`),
        });
        const data: ActionData<'updateNewsletterPreference'> = { newsletters: [] };
        if (commentsEnabled) {
          data.enableCommentNotifications = false;
        }
        if (canChangeUpdatesAndAnnouncements) {
          data.enableUpdatesAndAnnouncements = false;
        }
        doAction('updateNewsletterPreference', data);
      }}
      updateCommentNotifications={(enabled) =>
        doAction('updateNewsletterPreference', {
          enableCommentNotifications: enabled,
          successMessage: t('Comment preferences updated.'),
        })
      }
      updateSubscribedNewsletters={(updatedNewsletters, enableUpdatesAndAnnouncementsValue) => {
        setSubscribedNewsletters(updatedNewsletters);
        doAction('updateNewsletterPreference', {
          newsletters: updatedNewsletters,
          enableUpdatesAndAnnouncements: enableUpdatesAndAnnouncementsValue,
        });
        doAction('showPopupNotification', {
          action: 'updated:success',
          message: t('Email preferences updated.'),
        });
      }}
      updateUpdatesAndAnnouncements={(enabled) =>
        doAction('updateNewsletterPreference', {
          enableUpdatesAndAnnouncements: enabled,
          successMessage: t('Email preferences updated.'),
        })
      }
    />
  );
}
