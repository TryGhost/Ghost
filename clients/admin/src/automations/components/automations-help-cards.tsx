import { FeedbackIllustration, WorkflowIllustration } from './automations-illustrations';
import React from 'react';
import { LucideIcon, cn } from '@tryghost/shade/utils';
import { isContributorUser } from '@tryghost/admin-x-framework/api/users';
import { useCurrentUser } from '@tryghost/admin-x-framework/api/current-user';
import { useFeaturebase } from '@tryghost/admin-x-framework';

const FORUM_URL = 'https://forum.ghost.org';
const HELP_URL = 'https://ghost.org/help/automations-beta';

function HelpCardBody({
  feedback = false,
  illustrated,
}: {
  feedback?: boolean;
  illustrated: boolean;
}) {
  const title = feedback ? 'Share your feedback' : 'Automations in Ghost';
  const description = feedback
    ? 'Tell us what’s working and what’s missing — your input shapes what we build next.'
    : 'Learn how to set up automations, customize your emails, and get the most out of the beta.';
  if (illustrated) {
    return (
      <span className="flex h-full items-center justify-between gap-2 px-5 @max-[480px]:items-start @[480px]:px-7">
        <span className="flex max-w-80 flex-col gap-2 py-6">
          <span className="flex items-center gap-2 text-xl font-semibold tracking-tight">
            {title}
            <LucideIcon.ArrowUpRight aria-hidden="true" size={16} />
          </span>
          <span className="text-base leading-normal text-pretty">{description}</span>
        </span>
        {feedback ? <FeedbackIllustration /> : <WorkflowIllustration />}
      </span>
    );
  }
  return (
    <div className="flex items-center gap-6">
      {feedback ? <FeedbackIconTile /> : <AutomationsIconTile />}
      <div className="flex flex-col gap-0.5 leading-tight">
        <span className="text-base font-semibold">{title}</span>
        <span className="text-sm font-normal text-gray-700">{description}</span>
      </div>
    </div>
  );
}

const iconTileClass =
  'flex h-18 w-[100px] min-w-[100px] items-center justify-center rounded-md p-4 opacity-80 transition-all group-hover/card:opacity-100';

const AutomationsIconTile: React.FC = () => {
  return (
    <div className={cn(iconTileClass, 'bg-purple-500/20')}>
      <LucideIcon.Zap className="text-purple-600" size={20} strokeWidth={1.5} />
    </div>
  );
};

const FeedbackIconTile: React.FC = () => {
  return (
    <div className={cn(iconTileClass, 'bg-green-500/20')}>
      <LucideIcon.MessageCircle className="text-green-600" size={20} strokeWidth={1.5} />
    </div>
  );
};

const AutomationsHelpCards: React.FC<{ admin7Design: boolean }> = ({ admin7Design }) => {
  const { data: currentUser } = useCurrentUser();
  const {
    isAvailable: featurebaseAvailable,
    openFeedbackWidget,
    preloadFeedbackWidget,
  } = useFeaturebase();

  const cardClass = cn(
    'group/card block w-full cursor-pointer text-left',
    admin7Design
      ? '@container overflow-hidden rounded-sm transition-colors'
      : 'rounded-xl border border-border bg-card p-6 transition-all hover:bg-table-row-hover hover:shadow-xs',
  );
  const guideClass = cn(
    cardClass,
    admin7Design &&
      'bg-event-engagement-surface/65 text-event-engagement-icon hover:bg-event-engagement-surface',
  );
  const feedbackClass = cn(
    cardClass,
    admin7Design && 'bg-event-gain-surface/65 text-event-gain-icon hover:bg-event-gain-surface',
  );
  const canUseFeaturebase = featurebaseAvailable && currentUser && !isContributorUser(currentUser);
  const feedback = <HelpCardBody illustrated={admin7Design} feedback />;

  return (
    <div className="mt-auto grid grid-cols-1 gap-6 pt-10 lg:grid-cols-2">
      <a className={guideClass} href={HELP_URL} rel="noreferrer" target="_blank">
        <HelpCardBody illustrated={admin7Design} />
      </a>
      {canUseFeaturebase ? (
        <button
          className={feedbackClass}
          type="button"
          onClick={() => openFeedbackWidget()}
          onFocus={preloadFeedbackWidget}
          onMouseEnter={preloadFeedbackWidget}
        >
          {feedback}
        </button>
      ) : (
        <a className={feedbackClass} href={FORUM_URL} rel="noreferrer" target="_blank">
          {feedback}
        </a>
      )}
    </div>
  );
};

export default AutomationsHelpCards;
