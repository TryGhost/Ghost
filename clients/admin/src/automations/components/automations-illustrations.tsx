import { LucideIcon } from '@tryghost/shade/utils';

const illustrationClass = 'w-1/3 max-w-48 shrink-0 self-end @max-[360px]:hidden';

export function WorkflowIllustration() {
  return (
    <svg
      aria-hidden="true"
      className={illustrationClass}
      fill="currentColor"
      viewBox="0 -12 180 152"
    >
      <rect height="89" opacity=".14" width="93" x="80" y="51" />
      <rect height="40" opacity=".15" width="91" x="21" y="100" />
      <path d="M33 51v38h24M107 105v14" fill="none" stroke="currentColor" />
      <circle cx="33" cy="33" r="19" />
      <LucideIcon.Zap className="text-background" fill="currentColor" size={18} x={24} y={24} />
      <rect className="fill-background" height="32" width="100" x="57" y="73" />
      <LucideIcon.Mail size={16} x={66} y={81} />
      <rect height="4" opacity=".35" width="47" x="91" y="87" />
      <rect className="fill-background" height="32" width="100" x="57" y="119" />
      <LucideIcon.Clock size={16} x={66} y={127} />
      <rect height="4" opacity=".35" width="31" x="91" y="133" />
    </svg>
  );
}

export function FeedbackIllustration() {
  return (
    <svg
      aria-hidden="true"
      className={illustrationClass}
      fill="currentColor"
      viewBox="0 -12 180 152"
    >
      <rect height="89" opacity=".14" width="93" x="21" y="51" />
      <rect height="40" opacity=".15" width="91" x="80" y="100" />
      <path className="fill-background" d="M8 28h104v60H45L29 102V88H8Z" />
      <path d="M28 48h60M28 58h46M28 68h24" opacity=".35" stroke="currentColor" strokeWidth="4" />
      <path d="M79 71h79v46h-15v12l-14-12H79Z" />
      <LucideIcon.Heart className="text-background" fill="currentColor" size={20} x={109} y={84} />
    </svg>
  );
}
