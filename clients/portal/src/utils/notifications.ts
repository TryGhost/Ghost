import { getGiftRedemptionErrorMessage } from './gift-redemption-notification';

type Notification = {
  type: string;
  status: 'success' | 'error' | 'warning';
  duration: number;
  autoHide: boolean;
  closeable?: boolean;
  message?: ReturnType<typeof getGiftRedemptionErrorMessage>;
};

const getHashData = () => {
  const hash = window.location.hash || '';
  const [hashPath = '', hashQueryString = ''] = hash.replace(/^#/, '').split('?');

  return {
    hashPath,
    hashParams: new URLSearchParams(hashQueryString),
  };
};

const getURLParam = (
  { searchParams, hashParams }: { searchParams: URLSearchParams; hashParams: URLSearchParams },
  name: string,
) => {
  return searchParams.get(name) ?? hashParams.get(name);
};

export const handleGiftRedemptionAction = ({
  success,
  errorCode,
}: {
  success: boolean;
  errorCode?: string | null;
}): Notification => {
  return {
    type: 'giftRedeem',
    status: success ? 'success' : 'error',
    duration: success ? 5000 : 3000,
    autoHide: success,
    ...(!success ? { message: getGiftRedemptionErrorMessage({ code: errorCode }) } : {}),
  };
};

export const handleAuthActions = ({
  action,
  status,
}: {
  action: string;
  status?: string | null;
}): Notification | Record<string, never> => {
  if (status && ['true', 'false'].includes(status)) {
    const successStatus = status === 'true';
    const notification: Notification = {
      type: action,
      status: successStatus ? 'success' : 'error',
      duration: 3000,
      autoHide: successStatus ? true : false,
    };

    return notification;
  }
  return {};
};

export const handleStripeActions = ({
  status,
  billingOnly,
}: {
  status: string;
  billingOnly?: boolean;
}): Notification | undefined => {
  if (!billingOnly && ['success'].includes(status)) {
    const statusVal = ['success'].includes(status) ? 'success' : 'warning';
    return {
      type: 'stripe:checkout',
      status: statusVal,
      duration: 3000,
      autoHide: true,
    };
  }

  if (
    billingOnly &&
    ['billing-portal-closed', 'billing-update-success', 'billing-update-cancel'].includes(status)
  ) {
    const statusVal = status === 'billing-update-cancel' ? 'warning' : 'success';
    return {
      type: 'stripe:billing-update',
      status: statusVal,
      duration: 3000,
      autoHide: true,
      closeable: true,
    };
  }
  return undefined;
};

export const clearURLParams = (paramsToClear: readonly string[] = []) => {
  const qsParams = new URLSearchParams(window.location.search || '');
  const { hashPath, hashParams } = getHashData();

  paramsToClear.forEach((param) => {
    qsParams.delete(param);
    hashParams.delete(param);
  });

  const newParams = qsParams.toString() ? `?${qsParams}` : '';
  const newHashQuery = hashParams.toString();
  const newHash = hashPath ? `#${hashPath}${newHashQuery ? `?${newHashQuery}` : ''}` : '';

  window.history.replaceState({}, '', `${window.location.pathname}${newParams}${newHash}`);
};

/** Handle actions in the App, returns updated state */
export default function NotificationParser({
  billingOnly = false,
}: { billingOnly?: boolean } = {}) {
  const searchParams = new URLSearchParams(window.location.search || '');
  const { hashParams } = getHashData();
  const action = getURLParam({ searchParams, hashParams }, 'action');
  const successStatus = getURLParam({ searchParams, hashParams }, 'success');
  const stripeStatus = getURLParam({ searchParams, hashParams }, 'stripe');
  const giftRedemption = getURLParam({ searchParams, hashParams }, 'giftRedemption') === 'true';
  const notificationData = null;

  if (!action && !successStatus && !stripeStatus && !giftRedemption) {
    return null;
  }

  if (stripeStatus) {
    return handleStripeActions({ status: stripeStatus, billingOnly });
  }

  if (giftRedemption && successStatus) {
    const success = successStatus === 'true';
    const errorCode = getURLParam({ searchParams, hashParams }, 'errorCode');
    return handleGiftRedemptionAction({ success, errorCode });
  }

  if (action && successStatus && !billingOnly) {
    return handleAuthActions({ action, status: successStatus });
  }

  return notificationData;
}
