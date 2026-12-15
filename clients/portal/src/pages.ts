import SigninPage from './components/pages/signin-page';
import SignupPage from './components/pages/signup-page';
import AccountHomePage from './components/pages/AccountHomePage/account-home-page';
import MagicLinkPage from './components/pages/magic-link-page';
import LoadingPage from './components/pages/loading-page';
import AccountPlanPage from './components/pages/account-plan-page';
import AccountProfilePage from './components/pages/account-profile-page';
import AccountEmailPage from './components/pages/account-email-page';
import OfferPage from './components/pages/offer-page';
import NewsletterSelectionPage from './components/pages/newsletter-selection-page';
import UnsubscribePage from './components/pages/unsubscribe-page';
import FeedbackPage from './components/pages/feedback-page';
import EmailSuppressedPage from './components/pages/email-suppressed-page';
import EmailSuppressionFAQ from './components/pages/email-suppression-faq';
import EmailReceivingFAQ from './components/pages/email-receiving-faq';
import SupportPage from './components/pages/support-page';
import SupportSuccess from './components/pages/support-success';
import SupportError from './components/pages/support-error';
import RecommendationsPage from './components/pages/recommendations-page';
import GiftPage from './components/pages/gift-page';
import GiftInviteOnlyPage from './components/pages/gift-invite-only-page';
import GiftRedemptionPage from './components/pages/gift-redemption-page';
import GiftSuccessPage from './components/pages/gift-success-page';
import GiftManagePage from './components/pages/gift-manage-page';
import ShareModal from './components/pages/share/share-modal';
import { signupAccessAllowsGifts } from './utils/gift-subscriptions';
import type { PageName } from './types/navigation';
import type { Site } from './types/site';

/** List of all available pages in Portal, mapped to their UI component
 * Any new page added to portal needs to be mapped here
 */
const Pages = {
  signin: SigninPage,
  signup: SignupPage,
  accountHome: AccountHomePage,
  accountPlan: AccountPlanPage,
  accountProfile: AccountProfilePage,
  accountEmail: AccountEmailPage,
  signupNewsletter: NewsletterSelectionPage,
  unsubscribe: UnsubscribePage,
  magiclink: MagicLinkPage,
  loading: LoadingPage,
  offer: OfferPage,
  feedback: FeedbackPage,
  emailSuppressed: EmailSuppressedPage,
  emailSuppressionFAQ: EmailSuppressionFAQ,
  emailReceivingFAQ: EmailReceivingFAQ,
  support: SupportPage,
  supportSuccess: SupportSuccess,
  supportError: SupportError,
  recommendations: RecommendationsPage,
  gift: GiftPage,
  giftRedemption: GiftRedemptionPage,
  giftSuccess: GiftSuccessPage,
  giftManage: GiftManagePage,
  share: ShareModal,
} satisfies Record<PageName, unknown>;

export const getPages = function ({ site }: { site?: Site | null | undefined } = {}) {
  if (!signupAccessAllowsGifts({ site })) {
    return { ...Pages, gift: GiftInviteOnlyPage };
  }
  return Pages;
};

function isPageName(page: string): page is PageName {
  return Object.keys(Pages).includes(page);
}

/** Return page if valid, fallback to signup */
export const getActivePage = function ({ page }: { page: string }): PageName {
  if (isPageName(page)) {
    return page;
  }
  return 'signup';
};

export const isAccountPage = function ({ page }: { page: string }) {
  return page.includes('account');
};

export const isOfferPage = function ({ page }: { page: string }) {
  return page.includes('offer');
};

export const isSupportPage = function ({ page }: { page: string }) {
  return page.includes('support');
};

export default Pages;
