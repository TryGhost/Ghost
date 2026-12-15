import { useContext, useEffect, useState } from 'react';
import AppContext from '../../app-context';
import ThumbDownIcon from '../../images/icons/thumbs-down.svg?react';
import ThumbUpIcon from '../../images/icons/thumbs-up.svg?react';
import ThumbErrorIcon from '../../images/icons/thumbs-error.svg?react';
import setupGhostApi from '../../utils/api';
import { chooseBestErrorMessage } from '../../utils/errors';
import ActionButton from '../common/action-button';
import CloseButton from '../common/close-button';
import LoadingPage from './loading-page';
import { t } from '../../utils/i18n';
import type { GhostApi } from '../../utils/api';

export const FeedbackPageStyles = `
    .gh-portal-feedback {

    }

    .gh-portal-feedback .gh-feedback-icon {
        padding: 10px 0;
        text-align: center;
        color: var(--brandcolor);
        width: 48px;
        margin: 0 auto;
    }

    .gh-portal-feedback .gh-feedback-icon.gh-feedback-icon-error {
        color: #f50b23;
        width: 96px;
    }

    .gh-portal-feedback .gh-portal-text-center {
        padding: 16px 32px 12px;
    }

    .gh-portal-confirm-title {
        line-height: inherit;
        text-align: center;
        box-sizing: border-box;
        margin: 0;
        margin-bottom: .4rem;
        font-size: 24px;
        font-weight: 700;
        letter-spacing: -.018em;
    }

    .gh-portal-confirm-button {
        width: 100%;
        margin-top: 3.6rem;
    }

    .gh-feedback-buttons-group {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 16px;
        margin-top: 3.6rem;
    }

    .gh-feedback-button {
        position: relative;
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 8px;
        font-size: 1.4rem;
        line-height: 1.2;
        font-weight: 700;
        border: none;
        border-radius: 22px;
        padding: 12px 8px;
        color: #505050;
        background: none;
        cursor: pointer;
    }

    .gh-feedback-button::before {
        content: '';
        position: absolute;
        width: 100%;
        height: 100%;
        left: 0;
        top: 0;
        border-radius: inherit;
        background: currentColor;
        opacity: 0.10;
    }
    html[dir="rtl"] .gh-feedback-button::before {
        right: 0;
        left: unset;
    }

    .gh-feedback-button-selected {
        box-shadow: inset 0 0 0 2px currentColor;
    }

    .gh-feedback-button svg {
        width: 24px;
        height: 24px;
        color: inherit;
    }

    .gh-feedback-button svg path {
        stroke-width: 4px;
    }

    @media (max-width: 480px) {
        .gh-portal-popup-background {
            animation: none;
        }

        .gh-portal-popup-wrapper.feedback h1 {
            font-size: 2.5rem;
        }

        .gh-portal-popup-wrapper.feedback p {
            margin-bottom: 1.2rem;
        }

        .gh-portal-feedback .gh-portal-text-center {
            padding-inline-start: 8px;
            padding-inline-end: 8px;
        }

        .gh-portal-popup-wrapper.feedback {
            display: block;
            position: relative;
            width: 100%;
            background: none;
            padding-inline-end: 0 !important;
            overflow: hidden;
            overflow-y: hidden !important;
            animation: none;
        }

        .gh-portal-popup-container.feedback {
            position: absolute;
            bottom: 0;
            left: 0;
            right: 0;
            border-radius: 18px 18px 0 0;
            margin: 0 !important;
            animation: none;
            animation: mobile-tray-from-bottom 0.4s ease;
        }

        .gh-portal-popup-wrapper.feedback .gh-portal-closeicon-container {
            display: none;
        }

        .gh-feedback-buttons-group,
        .gh-portal-confirm-button {
            margin-top: 28px;
        }

        .gh-portal-powered.outside.feedback {
            display: none;
        }

        @keyframes mobile-tray-from-bottom {
            0% {
                opacity: 0;
                transform: translateY(300px);
            }
            20% {
                opacity: 1.0;
            }
            100% {
                transform: translateY(0);
            }
        }
    }
`;

function ErrorPage({ error }: { error: string }) {
  const { doAction } = useContext(AppContext);

  return (
    <div className="gh-portal-content gh-portal-feedback with-footer">
      <CloseButton />
      <div className="gh-feedback-icon gh-feedback-icon-error">
        <ThumbErrorIcon />
      </div>
      <h1 className="gh-portal-main-title">{t('Sorry, that didn’t work.')}</h1>
      <div>
        <p className="gh-portal-text-center">{error}</p>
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

type ConfirmDialogProps = {
  onConfirm: (score: number | undefined) => Promise<void>;
  loading: boolean;
  initialScore: number | undefined;
};

const ConfirmDialog = ({ onConfirm, loading, initialScore }: ConfirmDialogProps) => {
  const { doAction, brandColor } = useContext(AppContext);
  const [score, setScore] = useState(initialScore);

  const stopPropagation = (event: React.SyntheticEvent) => {
    event.stopPropagation();
  };

  const close = () => {
    doAction('closePopup');
  };

  const submit = async (event: React.SyntheticEvent) => {
    event.stopPropagation();
    await onConfirm(score);
  };

  const getButtonClassNames = (value: number) => {
    const baseClassName = 'gh-feedback-button';
    return value === score ? `${baseClassName} gh-feedback-button-selected` : baseClassName;
  };

  const getInlineStyles = (value: number) => {
    return value === score ? { color: brandColor } : {};
  };

  return (
    <div className="gh-portal-confirm-dialog" onMouseDown={stopPropagation}>
      <h1 className="gh-portal-confirm-title">{t('Give feedback on this post')}</h1>

      <div className="gh-feedback-buttons-group">
        <button
          className={getButtonClassNames(1)}
          style={getInlineStyles(1)}
          type="button"
          onClick={() => setScore(1)}
        >
          <ThumbUpIcon />
          {t('More like this')}
        </button>

        <button
          className={getButtonClassNames(0)}
          style={getInlineStyles(0)}
          type="button"
          onClick={() => setScore(0)}
        >
          <ThumbDownIcon />
          {t('Less like this')}
        </button>
      </div>

      <ActionButton
        brandColor={brandColor}
        classes="gh-portal-confirm-button"
        disabled={false}
        isRunning={loading}
        label={t('Submit feedback')}
        tabIndex={3}
        onClick={submit}
      />
      <CloseButton onClick={close} />
    </div>
  );
};

type SendFeedbackOptions = {
  siteUrl: string | undefined;
  uuid: string | null | undefined;
  key: string | null | undefined;
  postId: string | undefined;
  score: number | undefined;
};

async function sendFeedback(
  { siteUrl, uuid, key, postId, score }: SendFeedbackOptions,
  api: GhostApi | undefined,
) {
  const ghostApi = api || setupGhostApi({ siteUrl });
  await ghostApi.feedback.add({ uuid, postId, key, score });
}

const LoadingFeedbackView = ({
  action,
  score,
}: {
  action: (score: number | undefined) => Promise<void>;
  score: number | undefined;
}) => {
  useEffect(() => {
    action(score);
  });

  return <LoadingPage />;
};

const ConfirmFeedback = ({ positive }: { positive: boolean }) => {
  const { doAction, brandColor } = useContext(AppContext);

  const icon = positive ? <ThumbUpIcon /> : <ThumbDownIcon />;

  return (
    <div className="gh-portal-content gh-portal-feedback">
      <CloseButton />

      <div className="gh-feedback-icon">{icon}</div>
      <h1 className="gh-portal-main-title">{t('Thanks for the feedback!')}</h1>
      <p className="gh-portal-text-center">{t('Your input helps shape what gets published.')}</p>
      <ActionButton
        brandColor={brandColor}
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
};

export default function FeedbackPage() {
  const { site, member, api, pageData } = useContext(AppContext);
  if (!pageData) {
    throw new TypeError(`Cannot destructure property 'uuid' of 'pageData' as it is ${pageData}.`);
  }
  const { uuid, key, postId, score: initialScore } = pageData;
  const [score, setScore] = useState(initialScore);
  const positive = score === 1;
  const isLoggedIn = !!member;
  const fromEmailLink = !!(uuid && key);

  const [confirmed, setConfirmed] = useState(fromEmailLink && isLoggedIn);
  const [loading, setLoading] = useState(fromEmailLink && isLoggedIn);
  const [error, setError] = useState<string | null>(null);

  const doSendFeedback = async (selectedScore: number | undefined) => {
    setLoading(true);
    try {
      await sendFeedback({ siteUrl: site.url, uuid, key, postId, score: selectedScore }, api);
      setScore(selectedScore);
    } catch (e) {
      const text = chooseBestErrorMessage(
        e,
        t('There was a problem submitting your feedback. Please try again a little later.'),
      );
      setError(text);
    }
    setLoading(false);
  };

  const onConfirm = async (selectedScore: number | undefined) => {
    await doSendFeedback(selectedScore);
    setConfirmed(true);
  };

  // Case: failed
  if (error) {
    return <ErrorPage error={error} />;
  }

  if (!confirmed) {
    return <ConfirmDialog initialScore={score} loading={loading} onConfirm={onConfirm} />;
  } else {
    if (loading) {
      return <LoadingFeedbackView action={doSendFeedback} score={score} />;
    }
  }
  return <ConfirmFeedback positive={positive} />;
}
