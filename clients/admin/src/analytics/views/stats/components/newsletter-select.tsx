import AnalyticsOptionSheet from '@/shared/analytics/analytics-option-sheet';
import React, { useEffect, useMemo } from 'react';
import { PageHeader } from '@tryghost/shade/patterns';
import { LucideIcon } from '@tryghost/shade/utils';
import { type Newsletter } from '@tryghost/admin-x-framework/api/newsletters';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectValue,
} from '@tryghost/shade/components';
import { useAnalytics } from '@/analytics/providers/analytics-context';

interface NewsletterSelectProps {
  newsletters?: Newsletter[];
  compact?: boolean;
}

const NewsletterSelect: React.FC<NewsletterSelectProps> = ({ newsletters, compact = false }) => {
  const { selectedNewsletterId, setSelectedNewsletterId } = useAnalytics();

  // Filter only active newsletters
  const activeNewsletters = useMemo(() => {
    return newsletters?.filter((newsletter) => newsletter.status === 'active') || [];
  }, [newsletters]);

  // Default to the default newsletter (sort_order = 1) when the component loads
  useEffect(() => {
    if (activeNewsletters.length > 0 && !selectedNewsletterId) {
      // First try to find the default newsletter (sort_order = 0)
      const defaultNewsletter = activeNewsletters.find((newsletter) => newsletter.sort_order === 0);

      // If we found a default newsletter, use it
      if (defaultNewsletter) {
        setSelectedNewsletterId(defaultNewsletter.id);
      } else {
        // Otherwise fall back to the first active newsletter
        setSelectedNewsletterId(activeNewsletters[0].id);
      }
    }
  }, [activeNewsletters, selectedNewsletterId, setSelectedNewsletterId]);

  // Handle no newsletters case
  if (activeNewsletters.length <= 1) {
    return null;
  }

  if (compact) {
    const current = activeNewsletters.find(
      (newsletter) => newsletter.id === selectedNewsletterId,
    )?.name;
    return (
      <AnalyticsOptionSheet
        options={activeNewsletters.map(({ id, name }) => ({ value: id, label: name }))}
        title="Newsletters"
        trigger={
          <PageHeader.Action
            label={`Newsletter, ${current ?? 'Select a newsletter'}`}
            tooltip={false}
            iconOnly
          >
            <LucideIcon.Mails />
          </PageHeader.Action>
        }
        value={selectedNewsletterId}
        onValueChange={setSelectedNewsletterId}
      />
    );
  }

  return (
    <Select
      value={selectedNewsletterId || ''}
      onValueChange={(value) => {
        setSelectedNewsletterId(value);
      }}
    >
      <PageHeader.SelectTrigger label="Newsletter">
        <LucideIcon.Mails className="mr-2" size={16} strokeWidth={1.5} />
        <SelectValue placeholder="Select a newsletter" />
      </PageHeader.SelectTrigger>
      <SelectContent align="end">
        <SelectGroup>
          <SelectLabel>Newsletters</SelectLabel>
          {activeNewsletters.map((newsletter) => (
            <SelectItem key={newsletter.id} value={newsletter.id}>
              {newsletter.name}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
};

export default NewsletterSelect;
