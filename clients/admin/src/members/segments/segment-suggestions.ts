import { useBrowseConfig } from '@tryghost/admin-x-framework/api/config';
import {
  checkStripeEnabled,
  getSettingValue,
  useBrowseSettings,
} from '@tryghost/admin-x-framework/api/settings';
import { useMemo } from 'react';
import { useMemberViews } from '@/members/hooks/use-member-views';
import { isSameFilter } from '@/shared/filters';

/** A segment offered as a place to start: picking it fills in the builder's filters and name. */
export interface SegmentSuggestion {
  name: string;
  /** In the form the members filter bar writes, so it opens unchanged. */
  filter: string;
}

const NEW_MEMBERS: SegmentSuggestion = {
  name: 'New in the last 30 days',
  filter: 'created_at:>=now-30d',
};
const ACTIVE_MEMBERS: SegmentSuggestion = {
  name: 'Active in the last 30 days',
  filter: 'last_seen_at:>=now-30d',
};
const ENGAGED_FREE_MEMBERS: SegmentSuggestion = {
  name: 'Engaged free members',
  filter: 'email_open_rate:>49+status:free',
};
const DISENGAGED_PAID_MEMBERS: SegmentSuggestion = {
  name: 'Disengaged paid members',
  filter: 'email_open_rate:<20+status:paid',
};
const ANNUAL_SUBSCRIBERS: SegmentSuggestion = {
  name: 'Annual subscribers',
  filter: 'status:paid+subscriptions.plan_interval:year',
};

/** Every suggestion, whatever the site can use. */
export const ALL_SEGMENT_SUGGESTIONS: SegmentSuggestion[] = [
  NEW_MEMBERS,
  ACTIVE_MEMBERS,
  ENGAGED_FREE_MEMBERS,
  DISENGAGED_PAID_MEMBERS,
  ANNUAL_SUBSCRIBERS,
];

/** The suggestions this site can use: open rates need open tracking, paid members need Stripe. */
export function useSegmentSuggestions(): SegmentSuggestion[] {
  const { data: settingsData } = useBrowseSettings({});
  const { data: configData } = useBrowseConfig();

  return useMemo(() => {
    const settings = settingsData?.settings ?? [];
    const tracksOpens = getSettingValue<boolean>(settings, 'email_track_opens') === true;
    const hasPaidMembers = configData ? checkStripeEnabled(settings, configData.config) : false;

    return [
      NEW_MEMBERS,
      ACTIVE_MEMBERS,
      ...(tracksOpens ? [ENGAGED_FREE_MEMBERS] : []),
      ...(tracksOpens && hasPaidMembers ? [DISENGAGED_PAID_MEMBERS] : []),
      ...(hasPaidMembers ? [ANNUAL_SUBSCRIBERS] : []),
    ];
  }, [settingsData, configData]);
}

/** A name as the server compares names: case and surrounding whitespace aside. */
const normalizeName = (name: string) => name.trim().toLowerCase();

/** The suggestions the site doesn't already have as a segment, by filter or by name. */
export function useNewSuggestions(suggestions: SegmentSuggestion[]) {
  const segments = useMemberViews();
  return useMemo(
    () =>
      suggestions.filter(
        (suggestion) =>
          !segments.some(
            (segment) =>
              isSameFilter(segment.filter, suggestion.filter) ||
              normalizeName(segment.name) === normalizeName(suggestion.name),
          ),
      ),
    [segments, suggestions],
  );
}
