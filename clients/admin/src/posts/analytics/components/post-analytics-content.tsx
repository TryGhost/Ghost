import React, { forwardRef } from 'react';
import { cn } from '@tryghost/shade/utils';
import { useFeatureFlag } from '@tryghost/admin-x-framework/hooks';

const PostAnalyticsContent = forwardRef<HTMLElement, React.HTMLAttributes<HTMLElement>>(
  ({ children, className, ...props }, ref) => {
    const admin7Design = useFeatureFlag('admin7Design');
    return (
      <section
        ref={ref}
        // Isolated, so its raised layers (chart hover cards) stay under the
        // sticky header above it
        className={cn(
          'isolate flex w-full grow flex-col pb-8 analytics-phone:text-pretty',
          admin7Design
            ? '@container/stats gap-[clamp(40px,3.8vw,64px)] pt-[clamp(12px,1.8vw,32px)]'
            : 'h-full gap-6 pt-8 analytics-phone:gap-4',
          className,
        )}
        {...props}
      >
        {children}
      </section>
    );
  },
);

PostAnalyticsContent.displayName = 'PostAnalyticsContent';

export default PostAnalyticsContent;
