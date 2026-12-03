// THROWAWAY PROTOTYPE: native podcasts in the member account. Hard-coded show, no requests.
/* eslint-disable i18next/no-literal-string -- prototype copy is not translated */
import { useContext, useState } from 'react';
import AppContext from '../../../../app-context';

export const NativePodcastsActionStyles = `
    .gh-portal-list section.gh-portal-action-podcast {
        display: block;
    }

    .gh-portal-podcast-show {
        display: flex;
        align-items: center;
        gap: 14px;
    }

    .gh-portal-podcast-art {
        flex: 0 0 56px;
        width: 56px;
        height: 56px;
        border-radius: 8px;
        background: var(--brandcolor);
        color: var(--white);
        display: flex;
        align-items: center;
        justify-content: center;
    }

    .gh-portal-podcast-art svg {
        width: 26px;
        height: 26px;
    }

    .gh-portal-podcast-badge {
        display: inline-block;
        margin-left: 8px;
        padding: 2px 6px;
        border-radius: 4px;
        background: var(--grey13);
        color: var(--grey3);
        font-size: 1.1rem;
        font-weight: 600;
        letter-spacing: 0.2px;
        text-transform: uppercase;
        vertical-align: middle;
    }

    .gh-portal-podcast-apps {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 8px;
        margin-top: 16px;
    }

    .gh-portal-podcast-apps .gh-portal-btn {
        width: 100%;
        min-width: unset;
        height: 40px;
        font-size: 1.4rem;
    }

    .gh-portal-podcast-note {
        margin: 12px 0 0;
        color: var(--grey3);
        font-size: 1.3rem;
        line-height: 1.45em;
    }
`;

const SHOW = {
  name: 'The Dispatch',
  description: 'A weekly conversation about independent publishing',
  feed: 'https://thedispatch.example/podcast/private/',
};

const MicIcon = () => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.75"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <rect x="9" y="2" width="6" height="12" rx="3" />
    <path d="M5 11a7 7 0 0 0 14 0M12 18v4M8 22h8" />
  </svg>
);

const NativePodcastsAction = () => {
  const { member, doAction } = useContext(AppContext);
  const [copied, setCopied] = useState(false);
  const [opened, setOpened] = useState(null);
  if (!member) {
    return null;
  }
  const paid = !!member.paid;
  const feedUrl = `${SHOW.feed}${(member.uuid || 'member').slice(0, 8)}/rss`;

  const open = (app) => (event) => {
    event.preventDefault();
    setOpened(app);
    setTimeout(() => setOpened(null), 2000);
  };

  const copy = (event) => {
    event.preventDefault();
    navigator.clipboard?.writeText(feedUrl).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <section className="gh-portal-action-podcast" data-testid="native-podcasts">
      <div className="gh-portal-podcast-show">
        <div className="gh-portal-podcast-art">
          <MicIcon />
        </div>
        <div className="gh-portal-list-detail">
          <h3>
            {SHOW.name}
            <span className="gh-portal-podcast-badge">{paid ? 'Member feed' : 'Free feed'}</span>
          </h3>
          <p>{SHOW.description}</p>
        </div>
      </div>
      <div className="gh-portal-podcast-apps">
        {['Apple Podcasts', 'Spotify', 'Overcast'].map((app) => (
          <button key={app} type="button" className="gh-portal-btn" onClick={open(app)}>
            {opened === app ? `Opening ${app}…` : app}
          </button>
        ))}
        <button type="button" className="gh-portal-btn" onClick={copy}>
          {copied ? 'Copied' : 'Copy feed link'}
        </button>
      </div>
      {paid ? (
        <p className="gh-portal-podcast-note">
          This feed is yours alone. It includes every members-only episode in full.
        </p>
      ) : (
        <p className="gh-portal-podcast-note">
          You’re hearing free episodes and previews.{' '}
          <a
            href="#/portal/account/plans"
            onClick={(event) => {
              event.preventDefault();
              doAction('switchPage', { page: 'accountPlan', lastPage: 'accountHome' });
            }}
          >
            Upgrade to get every episode in full
          </a>
        </p>
      )}
    </section>
  );
};

export default NativePodcastsAction;
