import type { CSSProperties } from 'react';

import UserIcon from '../../images/icons/user.svg?react';

export const AvatarStyles = `
    .gh-portal-avatar {
        position: relative;
        display: flex;
        align-items: center;
        justify-content: center;
        overflow: hidden;
        margin: 0 0 8px 0;
        border-radius: 999px;
    }

    .gh-portal-avatar img {
        position: absolute;
        display: block;
        top: -2px;
        right: -2px;
        bottom: -2px;
        left: -2px;
        width: calc(100% + 4px);
        height: calc(100% + 4px);
        opacity: 1;
        max-width: unset;
    }
`;

type GravatarStyle = {
  avatarContainer?: CSSProperties;
  gravatar?: CSSProperties;
  userIcon?: CSSProperties;
};

type MemberGravatarProps = {
  gravatar?: string | null;
  style?: GravatarStyle | undefined;
};

const Styles = ({ style = {} }: Pick<MemberGravatarProps, 'style'>) => {
  return {
    avatarContainer: {
      ...(style.avatarContainer || {}), // Override any custom style
    },
    gravatar: {
      ...(style.avatarContainer || {}), // Override any custom style
    },
    userIcon: {
      width: '34px',
      height: '34px',
      color: '#fff',
      ...(style.userIcon || {}), // Override any custom style
    },
  };
};

function MemberGravatar({ gravatar, style }: MemberGravatarProps) {
  const Style = Styles({ style });
  return (
    <figure className="gh-portal-avatar" style={Style.avatarContainer}>
      <UserIcon style={Style.userIcon} />
      {gravatar ? <img alt="" src={gravatar} style={Style.gravatar} /> : null}
    </figure>
  );
}

export default MemberGravatar;
