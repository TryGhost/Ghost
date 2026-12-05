// THROWAWAY PROTOTYPE: native podcasts in the member account. Hard-coded shows, no requests.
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

    .gh-portal-podcast-art-cover {
        overflow: hidden;
    }

    .gh-portal-podcast-art-cover svg {
        width: 100%;
        height: 100%;
    }

    .gh-portal-podcast-art:not(.gh-portal-podcast-art-cover) svg {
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

// One card per podcast. A members-only show appears once the member's plan includes it.
const SHOWS = [
  {
    id: 'the-dispatch',
    name: 'The Dispatch',
    description: 'A weekly conversation about independent publishing',
    feed: 'https://thedispatch.example/podcast/the-dispatch/private/',
    paidOnly: false,
    art: (
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <rect width="100" height="100" fill="#15171a" />
        <circle cx="50" cy="50" r="34" fill="none" stroke="#ff5b3a" strokeWidth="5" />
        <circle cx="50" cy="50" r="22" fill="none" stroke="#ff5b3a" strokeWidth="5" />
        <circle cx="50" cy="50" r="9" fill="#ff5b3a" />
      </svg>
    ),
  },
  {
    id: 'dispatch-extra',
    name: 'Dispatch Extra',
    description: 'Bonus episodes, mailbags and uncut interviews',
    feed: 'https://thedispatch.example/podcast/dispatch-extra/private/',
    paidOnly: true,
    art: (
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <rect width="100" height="100" fill="#ffd84d" />
        <path d="M50 18v64M18 50h64" stroke="#15171a" strokeWidth="14" strokeLinecap="round" />
      </svg>
    ),
  },
];

const ShowCard = ({ show, member, paid }) => {
  const { doAction } = useContext(AppContext);
  const [copied, setCopied] = useState(false);
  const [opened, setOpened] = useState(null);
  const feedUrl = `${show.feed}${(member.uuid || 'member').slice(0, 8)}/rss`;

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
        <div className="gh-portal-podcast-art gh-portal-podcast-art-cover">{show.art}</div>
        <div className="gh-portal-list-detail">
          <h3>
            {show.name}
            <span className="gh-portal-podcast-badge">{paid ? 'Member feed' : 'Free feed'}</span>
          </h3>
          <p>{show.description}</p>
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
            Upgrade to get every episode in full, plus Dispatch Extra
          </a>
        </p>
      )}
    </section>
  );
};

const NativePodcastsAction = () => {
  const { member } = useContext(AppContext);
  // The block belongs to the core concepts, chosen in the admin's prototype menu.
  // Portal runs in a frame on the same origin, so it can read that choice.
  let concept = 'core';
  try {
    concept = window.parent.localStorage.getItem('ghost-proto:podcast-concept') || 'core';
  } catch {
    // storage unavailable: show the core concept
  }
  if (!member || concept === 'app') {
    return null;
  }
  const paid = !!member.paid;

  return (
    <>
      {SHOWS.filter((show) => paid || !show.paidOnly).map((show) => (
        <ShowCard key={show.id} show={show} member={member} paid={paid} />
      ))}
    </>
  );
};

export default NativePodcastsAction;
