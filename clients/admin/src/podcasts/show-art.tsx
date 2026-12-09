// THROWAWAY PROTOTYPE: stand-in cover art, drawn in code so each show has its own.
import { cn } from '@tryghost/shade/utils';
import { type Show } from './store';

const FALLBACKS = [
  ['#0f766e', '#99f6e4'],
  ['#7c2d12', '#fdba74'],
  ['#1e3a8a', '#bfdbfe'],
  ['#701a75', '#f5d0fe'],
];

function Artwork({ show }: { show: Pick<Show, 'id' | 'name'> }) {
  if (show.id === 'the-dispatch') {
    return (
      <svg aria-hidden="true" className="size-full" viewBox="0 0 100 100">
        <rect fill="#15171a" height="100" width="100" />
        <circle cx="50" cy="50" fill="none" r="34" stroke="#ff5b3a" strokeWidth="5" />
        <circle cx="50" cy="50" fill="none" r="22" stroke="#ff5b3a" strokeWidth="5" />
        <circle cx="50" cy="50" fill="#ff5b3a" r="9" />
      </svg>
    );
  }
  if (show.id === 'dispatch-extra') {
    return (
      <svg aria-hidden="true" className="size-full" viewBox="0 0 100 100">
        <rect fill="#ffd84d" height="100" width="100" />
        <path d="M50 18v64M18 50h64" stroke="#15171a" strokeLinecap="round" strokeWidth="14" />
      </svg>
    );
  }
  if (show.id === 'election-desk') {
    return (
      <svg aria-hidden="true" className="size-full" viewBox="0 0 100 100">
        <rect fill="#1d3fbb" height="100" width="100" />
        <rect fill="#ffffff" height="100" width="34" x="33" />
        <rect fill="#d92d3a" height="100" width="33" x="67" />
        <path
          d="M40 52l8 8 14-18"
          fill="none"
          stroke="#15171a"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="7"
        />
      </svg>
    );
  }
  const hash = [...show.id].reduce((sum, char) => sum + char.charCodeAt(0), 0);
  const [dark, light] = FALLBACKS[hash % FALLBACKS.length];
  return (
    <svg aria-hidden="true" className="size-full" viewBox="0 0 100 100">
      <rect fill={dark} height="100" width="100" />
      <circle cx="72" cy="28" fill={light} r="30" />
      <text fill="#ffffff" fontFamily="inherit" fontSize="44" fontWeight="700" x="12" y="86">
        {(show.name.trim()[0] ?? 'P').toUpperCase()}
      </text>
    </svg>
  );
}

export function ShowArt({
  show,
  className,
}: {
  show: Pick<Show, 'id' | 'name'>;
  className?: string;
}) {
  return (
    <div className={cn('shrink-0 overflow-hidden rounded-md', className)}>
      <Artwork show={show} />
    </div>
  );
}
