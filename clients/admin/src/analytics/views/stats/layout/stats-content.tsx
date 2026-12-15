import React from 'react';
import { useFeatureFlag } from '@tryghost/admin-x-framework/hooks';
import { cn } from '@tryghost/shade/utils';

const StatsContent: React.FC<React.HTMLAttributes<HTMLDivElement>> = ({
  children,
  className,
  ...props
}) => {
  const admin7Design = useFeatureFlag('admin7Design');

  return (
    <section
      className={cn(
        'flex w-full grow flex-col items-stretch pb-8 analytics-phone:text-pretty',
        admin7Design
          ? '@container/stats gap-[clamp(40px,3.8vw,64px)] pt-[clamp(12px,1.8vw,32px)]'
          : 'gap-6 analytics-phone:gap-4',
        className,
      )}
      {...props}
    >
      {children}
    </section>
  );
};

export default StatsContent;
