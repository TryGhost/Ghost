import React from 'react';
import { LucideIcon } from '@tryghost/shade/utils';

export type NotificationType = 'like' | 'follow' | 'reply' | 'repost' | 'mention' | 'quote';
export type NotificationIconSize = 'sm' | 'lg';

interface NotificationIconProps {
  notificationType: NotificationType;
  size?: NotificationIconSize;
  className?: string;
}

const NotificationIcon: React.FC<NotificationIconProps> = ({
  notificationType,
  size = 'lg',
  className,
}) => {
  let icon;
  let badgeColor = '';
  const iconColor = 'white';
  const iconSize = size === 'sm' ? 13 : 20;
  const strokeWidth = size === 'sm' ? 2 : 1.5;

  switch (notificationType) {
    case 'follow':
      icon = (
        <LucideIcon.UserRoundCheck
          className={`-mt-0.5 -mr-0.5 ${size === 'sm' && 'size-[11px]'}`}
          color={iconColor}
          size={iconSize}
          strokeWidth={strokeWidth}
        />
      );
      badgeColor = 'bg-blue-600';
      break;
    case 'like':
      icon = (
        <LucideIcon.Heart
          className={`${size === 'sm' ? 'size-[11px]' : 'mt-px size-5'}`}
          color={iconColor}
          strokeWidth={strokeWidth}
        />
      );
      badgeColor = 'bg-pink-600';
      break;
    case 'reply':
      icon = (
        <LucideIcon.Reply
          className="mr-px mb-px"
          color={iconColor}
          size={iconSize}
          strokeWidth={strokeWidth}
        />
      );
      badgeColor = 'bg-purple-600';
      break;
    case 'repost':
      icon = <LucideIcon.Repeat2 color={iconColor} size={iconSize} strokeWidth={strokeWidth} />;
      badgeColor = 'bg-green-500';
      break;
    case 'mention':
      icon = (
        <LucideIcon.AtSign
          className={`${size === 'sm' ? 'size-[12px]' : 'size-5'}`}
          color={iconColor}
          size={iconSize}
          strokeWidth={strokeWidth}
        />
      );
      badgeColor = 'bg-orange-500';
      break;
    case 'quote':
      icon = (
        <LucideIcon.Quote
          className={`${size === 'sm' ? 'size-[11px]' : 'size-5'}`}
          color={iconColor}
          size={iconSize}
          strokeWidth={strokeWidth}
        />
      );
      badgeColor = 'bg-yellow-600';
      break;
  }

  return (
    <div
      className={`flex ${size === 'sm' ? 'size-5' : 'size-9'} items-center justify-center rounded-full ${badgeColor} ${className && className}`}
    >
      {icon}
    </div>
  );
};

export default NotificationIcon;
