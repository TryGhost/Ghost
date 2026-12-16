import React from 'react';
import ReactDOM from 'react-dom';
import './index.css';
import App from './app';
import type { AppProps } from './app';

type GhostScriptElement = HTMLScriptElement & {
  dataset: {
    i18n?: string | undefined;
    ghost?: string | undefined;
    key?: string | undefined;
    api?: string | undefined;
    locale?: string | undefined;
  };
};

const ROOT_DIV_ID = 'ghost-portal-root';

function addRootDiv() {
  const elem = document.createElement('div');
  elem.id = ROOT_DIV_ID;
  elem.setAttribute('data-testid', 'portal-root');
  document.body.appendChild(elem);
}

function getSiteData(): Pick<
  AppProps,
  'siteUrl' | 'apiKey' | 'apiUrl' | 'siteI18nEnabled' | 'locale'
> {
  const scriptTag = document.querySelector<GhostScriptElement>('script[data-ghost]');
  if (scriptTag) {
    const siteI18nEnabled = scriptTag.dataset.i18n === 'true';
    const siteUrl = scriptTag.dataset.ghost;
    const apiKey = scriptTag.dataset.key;
    const apiUrl = scriptTag.dataset.api;
    const locale = scriptTag.dataset.locale; // not providing a fallback here but will do it within the app.
    return { siteUrl, apiKey, apiUrl, siteI18nEnabled, locale };
  }
  return {};
}

function handleTokenUrl() {
  const url = new URL(window.location.href);
  if (url.searchParams.get('token')) {
    url.searchParams.delete('token');
    window.history.replaceState({}, document.title, url.href);
  }
}

function setPreviewTheme() {
  const [, queryString] = window.location.hash.substring(1).split('?');
  const previewTheme = new URLSearchParams(queryString).get('previewTheme');

  if (previewTheme === 'dark') {
    document.documentElement.setAttribute('data-portal-preview-theme', 'dark');
  }
}

function init() {
  // const customSiteUrl = getSiteUrl();
  const { siteUrl: customSiteUrl, apiKey, apiUrl, siteI18nEnabled, locale } = getSiteData();
  const siteUrl = customSiteUrl || window.location.origin;

  setPreviewTheme();
  addRootDiv();
  handleTokenUrl();

  ReactDOM.render(
    <React.StrictMode>
      <App
        apiKey={apiKey}
        apiUrl={apiUrl}
        customSiteUrl={customSiteUrl}
        locale={locale}
        siteI18nEnabled={siteI18nEnabled}
        siteUrl={siteUrl}
      />
    </React.StrictMode>,
    document.getElementById(ROOT_DIV_ID),
  );
}

init();
