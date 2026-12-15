import AppContext from '../../app-context';
import { useContext, useState, useEffect, useCallback, useMemo } from 'react';
import CloseButton from '../common/close-button';
import { clearURLParams } from '../../utils/notifications';
import LoadingPage from './loading-page';
import ArrowIcon from '../../images/icons/arrow-top-right.svg?react';
import LoaderIcon from '../../images/icons/loader.svg?react';
import CheckmarkIcon from '../../images/icons/check-circle.svg?react';

import { getRefDomain } from '../../utils/helpers';
import { t } from '../../utils/i18n';
import type { Recommendation } from '../../utils/api';

export const RecommendationsPageStyles = `
    .gh-portal-recommendations-header .gh-portal-main-title {
        padding: 0 32px;
        text-wrap: balance;
    }

    .gh-portal-recommendation-item {
        min-height: 38px;
    }

    .gh-portal-recommendation-item .gh-portal-list-detail {
        padding: 4px 24px 4px 0px;
    }
    html[dir="rtl"] .gh-portal-recommendation-item .gh-portal-list-detail {
        padding: 4px 0px 4px 24px;
    }

    .gh-portal-recommendation-item-header {
        display: flex;
        align-items: center;
        gap: 10px;
        cursor: pointer;
    }

    .gh-portal-recommendation-item-favicon {
    width: 20px;
    height: 20px;
    border-radius: 3px;
    }

    .gh-portal-recommendations-header {
    display: flex;
    flex-direction: column;
    align-items: center;
    margin-bottom: 20px;
    }

    .gh-portal-recommendations-description {
    text-align: center;
    }

    .gh-portal-recommendation-description-container {
        position: relative;
    }

    .gh-portal-recommendation-item .gh-portal-recommendation-description-container p {
        font-size: 1.35rem;
        padding-inline-start: 30px;
        font-weight: 400;
        letter-spacing: 0.1px;
        margin-top: 4px;
    }

    .gh-portal-recommendation-description-hidden {
        visibility: hidden;
    }

    .gh-portal-recommendation-item .gh-portal-list-detail {
    transition: 0.2s ease-in-out opacity;
    }

    .gh-portal-recommendation-item .gh-portal-list-detail:hover {
    cursor: pointer;
    opacity: 0.8;
    }

    .gh-portal-recommendation-arrow-icon {
    height: 12px;
    opacity: 0;
    margin-inline-start: -6px;
    transition: 0.2s ease-in opacity;
    }

    .gh-portal-recommendation-arrow-icon path {
    stroke-width: 3px;
    stroke: #555;
    }

    .gh-portal-recommendation-item .gh-portal-list-detail:hover .gh-portal-recommendation-arrow-icon {
    opacity: 0.8;
    }

    .gh-portal-recommendation-item .gh-portal-btn-list {
        height: 28px;
    }

    .gh-portal-recommendation-subscribed {
        display: flex;
        padding-inline-start: 30px;
        align-items: center;
        gap: 4px;
        font-size: 1.35rem;
        font-weight: 400;
        letter-spacing: 0.1px;
        line-height: 1.3em;
        animation: 0.5s ease-in-out fadeIn;
    }

    .gh-portal-recommendation-subscribed.with-description {
        position: absolute;
    }

    .gh-portal-recommendation-subscribed.without-description {
        margin-top: 5px;
    }

    .gh-portal-recommendation-subscribed span {
        color: var(--grey6);
    }

    .gh-portal-recommendation-checkmark-icon {
        height: 16px;
        width: 16px;
        padding: 0 2px;
        color: #30cf43;
    }

    .gh-portal-recommendation-item .gh-portal-loadingicon {
        position: relative !important;
        height: 24px;
    }

    .gh-portal-recommendation-item-action {
        min-height: 28px;
    }

    .gh-portal-popup-container.recommendations .gh-portal-action-footer

    .gh-portal-btn-recommendations-later {
        margin: 8px auto 24px;
        color: var(--grey6);
        font-weight: 400;
    }
`;

// Fisher-Yates shuffle
// @see https://stackoverflow.com/a/2450976/3015595
const shuffleRecommendations = (array: Recommendation[]) => {
  let currentIndex = array.length;
  let randomIndex: number;

  while (currentIndex > 0) {
    randomIndex = Math.floor(Math.random() * currentIndex);
    currentIndex -= 1;

    const current = array[currentIndex];
    const random = array[randomIndex];
    if (current && random) {
      array[currentIndex] = random;
      array[randomIndex] = current;
    }
  }

  return array;
};

type RecommendationIconProps = {
  title: string;
  favicon: string | null;
  featuredImage: string | null;
};

const RecommendationIcon = ({ title, favicon, featuredImage }: RecommendationIconProps) => {
  const [icon, setIcon] = useState<string | null>(favicon || featuredImage);

  const hideIcon = () => {
    setIcon(null);
  };

  if (!icon) {
    return <div className="gh-portal-recommendation-item-favicon"></div>;
  }

  return (
    <img
      alt={title}
      className="gh-portal-recommendation-item-favicon"
      src={icon}
      onError={hideIcon}
    />
  );
};

const openTab = (url: string) => {
  const tab = window.open(url, '_blank');
  if (tab) {
    tab.focus();
  } else {
    // Safari fix after async operation / failed to create a new tab
    window.location.href = url;
  }
};

const RecommendationItem = (recommendation: Recommendation) => {
  const { doAction, member, site } = useContext(AppContext);
  const {
    title,
    url,
    description,
    favicon,
    one_click_subscribe: oneClickSubscribe,
    featured_image: featuredImage,
  } = recommendation;
  const allowOneClickSubscribe = member && oneClickSubscribe;
  const [subscribed, setSubscribed] = useState(false);
  const [clicked, setClicked] = useState(false);
  const [loading, setLoading] = useState(false);
  const outboundLinkTagging = site.outbound_link_tagging ?? false;

  const refUrl = useMemo(() => {
    if (!outboundLinkTagging) {
      return url;
    }
    try {
      const ref = new URL(url);

      if (
        ref.searchParams.has('ref') ||
        ref.searchParams.has('utm_source') ||
        ref.searchParams.has('source')
      ) {
        // Don't overwrite + keep existing source attribution
        return url;
      }
      ref.searchParams.set('ref', getRefDomain());
      return ref.toString();
    } catch (_) {
      return url;
    }
  }, [url, outboundLinkTagging]);

  const visitHandler = useCallback(() => {
    // Open url in a new tab
    openTab(refUrl);

    if (!clicked) {
      doAction('trackRecommendationClicked', { recommendationId: recommendation.id });
      setClicked(true);
    }
  }, [refUrl, recommendation.id, clicked]);

  const oneClickSubscribeHandler = useCallback(async () => {
    try {
      setLoading(true);
      await doAction('oneClickSubscribe', {
        siteUrl: url,
        throwErrors: true,
      });
      doAction('trackRecommendationSubscribed', { recommendationId: recommendation.id });
      setSubscribed(true);
    } catch (_) {
      // Open portal signup page
      const signupUrl = new URL('#/portal/signup', refUrl);

      // Trigger a visit
      openTab(signupUrl.toString());

      if (!clicked) {
        doAction('trackRecommendationClicked', { recommendationId: recommendation.id });
        setClicked(true);
      }
    }
    setLoading(false);
  }, [setSubscribed, url, refUrl, recommendation.id, clicked]);

  const clickHandler = useCallback(() => {
    if (loading) {
      return;
    }
    if (allowOneClickSubscribe) {
      oneClickSubscribeHandler();
    } else {
      visitHandler();
    }
  }, [loading, allowOneClickSubscribe, oneClickSubscribeHandler, visitHandler]);

  return (
    <section className="gh-portal-recommendation-item">
      <div className="gh-portal-list-detail gh-portal-list-big" onClick={visitHandler}>
        <div className="gh-portal-recommendation-item-header">
          <RecommendationIcon favicon={favicon} featuredImage={featuredImage} title={title} />
          <h3>{title}</h3>
          <ArrowIcon className="gh-portal-recommendation-arrow-icon" />
        </div>
        <div className="gh-portal-recommendation-description-container">
          {subscribed && (
            <div
              className={
                'gh-portal-recommendation-subscribed ' +
                (description ? 'with-description' : 'without-description')
              }
            >
              <span>{t('Verification link sent, check your inbox')}</span>
              <CheckmarkIcon className="gh-portal-recommendation-checkmark-icon" />
            </div>
          )}
          {description && (
            <p className={subscribed ? 'gh-portal-recommendation-description-hidden' : ''}>
              {description}
            </p>
          )}
        </div>
      </div>
      <div className="gh-portal-recommendation-item-action">
        {!subscribed && loading && (
          <span className="gh-portal-recommendations-loading-container">
            <LoaderIcon className={'gh-portal-loadingicon dark'} />
          </span>
        )}
        {!subscribed && !loading && allowOneClickSubscribe && (
          <button className="gh-portal-btn gh-portal-btn-list" type="button" onClick={clickHandler}>
            {t('Subscribe')}
          </button>
        )}
      </div>
    </section>
  );
};

const RecommendationsPage = () => {
  const { api, site, pageData, doAction } = useContext(AppContext);
  const { title, icon } = site;
  const { recommendations_enabled: recommendationsEnabled = false } = site;
  const [recommendations, setRecommendations] = useState<Recommendation[] | null>(null);

  useEffect(() => {
    if (!api) {
      throw new TypeError(`Cannot read properties of ${api} (reading 'site')`);
    }
    api.site
      .recommendations({ limit: 100 })
      .then((data) => {
        const withOneClickSubscribe = data.recommendations.filter(
          (recommendation) => recommendation.one_click_subscribe,
        );
        const withoutOneClickSubscribe = data.recommendations.filter(
          (recommendation) => !recommendation.one_click_subscribe,
        );

        setRecommendations([
          ...shuffleRecommendations(withOneClickSubscribe),
          ...shuffleRecommendations(withoutOneClickSubscribe),
        ]);
      })
      .catch((err) => {
        // eslint-disable-next-line no-console
        console.error(err);
      });
  }, []);

  // Show 5 recommendations by default
  const [numToShow, setNumToShow] = useState(5);

  const showAllRecommendations = () => {
    if (!recommendations) {
      throw new TypeError(`Cannot read properties of ${recommendations} (reading 'length')`);
    }
    setNumToShow(recommendations.length);
  };

  useEffect(() => {
    return () => {
      if (!pageData) {
        throw new TypeError(`Cannot read properties of ${pageData} (reading 'signup')`);
      }
      if (pageData.signup) {
        const deleteParams = [];
        deleteParams.push('action', 'success');
        clearURLParams(deleteParams);
      }
    };
  }, []);

  if (recommendations === null) {
    return <LoadingPage />;
  }

  const heading =
    pageData && pageData.signup
      ? t('Welcome to {siteTitle}', { siteTitle: title })
      : t('Recommendations');

  /* Possible cases:
    - no recommendations found - subhead says no recommendations are available.
    - recommendations found - show generic message
    - recommendations found and user just signed up - show specific message
    */

  let subheading;
  if (recommendationsEnabled && recommendations && recommendations.length > 0) {
    if (pageData && pageData.signup) {
      subheading = t(
        'Thank you for subscribing. Before you start reading, below are a few other sites you may enjoy.',
      );
    } else {
      subheading = t('Here are a few other sites you may enjoy.');
    }
  } else {
    subheading = t('Sorry, no recommendations are available right now.');
  }

  return (
    <div className="gh-portal-content with-footer">
      <CloseButton />
      <div className="gh-portal-recommendations-header">
        {icon && <img alt={title} className="gh-portal-signup-logo" src={icon} />}
        <h1 className="gh-portal-main-title">{heading}</h1>
      </div>
      <p className="gh-portal-recommendations-description">{subheading}</p>
      {recommendationsEnabled ? (
        <div className="gh-portal-list">
          {recommendations.slice(0, numToShow).map((recommendation, index) => (
            <RecommendationItem key={index} {...recommendation} />
          ))}
        </div>
      ) : null}

      {(numToShow < recommendations.length || (pageData && pageData.signup)) && (
        <footer className="gh-portal-action-footer">
          {numToShow < recommendations.length && (
            <button
              className="gh-portal-btn gh-portal-center"
              style={{ width: '100%' }}
              type="button"
              onClick={showAllRecommendations}
            >
              <span>{t('Show all')}</span>
            </button>
          )}
          {pageData && pageData.signup && (
            <button
              className="gh-portal-btn gh-portal-center gh-portal-btn-link gh-portal-btn-recommendations-later"
              style={{ width: '100%' }}
              type="button"
              onClick={showAllRecommendations}
            >
              <span onClick={() => doAction('closePopup')}>{t('Maybe later')}</span>
            </button>
          )}
        </footer>
      )}
    </div>
  );
};

export default RecommendationsPage;
