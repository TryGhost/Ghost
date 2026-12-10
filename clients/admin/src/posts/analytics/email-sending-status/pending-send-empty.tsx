import { EmptyIndicator } from '@tryghost/shade/components';
import { LucideIcon } from '@tryghost/shade/utils';
import { useEmailSendingStatusContext } from './email-sending-status-context';
import type { ReactNode } from 'react';

interface PendingSendEmptyProps {
  children?: ReactNode;
  className?: string;
  description: string;
  failedDescription?: string;
  failedTitle?: string;
  title: string;
}

const PendingSendEmpty = ({
  children,
  className,
  description,
  failedDescription = 'There is no newsletter performance data for this post',
  failedTitle = 'No newsletter data available',
  title,
}: PendingSendEmptyProps) => {
  const { isNewsletterDataHidden, newsletterDataHiddenReason } = useEmailSendingStatusContext();

  if (!isNewsletterDataHidden) {
    return children ? <div className={className}>{children}</div> : null;
  }

  return (
    <EmptyIndicator
      className="py-20 analytics-phone:px-4 analytics-phone:py-12"
      description={newsletterDataHiddenReason === 'failed' ? failedDescription : description}
      title={newsletterDataHiddenReason === 'failed' ? failedTitle : title}
    >
      <LucideIcon.Mail strokeWidth={1.5} />
    </EmptyIndicator>
  );
};

export default PendingSendEmpty;
