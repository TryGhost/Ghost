import moment from 'moment-timezone';
import { Avatar, TableCell, TableRow } from '@tryghost/shade/components';
import { Inline, Stack } from '@tryghost/shade/primitives';
import { cn } from '@tryghost/shade/utils';
import { Link } from '@tryghost/admin-x-framework';
import { AdminLink } from '@/shared/admin-link';
import { EventIcon } from '@/members/detail/member-activity-feed';
import { isSafeHref } from '@/members/detail/is-safe-href';
import { memberAvatarProps } from '@/members/member-format';
import { memberEventColorClassName } from '@/members/member-event-colors';
import type { ParsedMemberEvent } from '@/members/detail/member-event';

function emailLabel(email: unknown): string | undefined {
  if (!email || typeof email !== 'object') {
    return undefined;
  }
  const subject = 'subject' in email ? email.subject : undefined;
  if (typeof subject === 'string' && subject.trim()) {
    return subject;
  }
  if ('email' in email && email.email && typeof email.email === 'object') {
    return emailLabel(email.email);
  }
  return 'Email';
}

export default function ActivityRow({
  event,
  memberHref,
  hideMember,
  onPreview,
}: {
  event: ParsedMemberEvent;
  memberHref?: string;
  hideMember: boolean;
  onPreview: (email: unknown) => void;
}) {
  const subject =
    typeof event.subject === 'string' && event.subject ? event.subject : 'Unknown member';
  const memberContent = (
    <Inline gap="md">
      <Avatar
        {...memberAvatarProps(event.member)}
        className="[&_span]:text-[13px] in-data-[admin7-mobile=true]:max-sm:[&_span]:text-xs"
        src={event.member?.avatar_image}
      />
      <Stack className="min-w-0" gap="none">
        <span
          className={cn(
            'truncate font-medium in-data-[admin7-mobile=true]:max-sm:text-md in-data-[admin7-mobile=true]:max-sm:font-semibold',
            memberHref && 'group-hover/member:underline',
          )}
        >
          {subject}
        </span>
        {event.member?.name && (
          <span className="truncate text-muted-foreground in-data-[admin7-mobile=true]:max-sm:text-base">
            {event.member.email}
          </span>
        )}
      </Stack>
    </Inline>
  );
  const objectHref = isSafeHref(event.route)
    ? event.route
    : isSafeHref(event.url)
      ? event.url
      : undefined;
  const hasObject = !!event.object && !!objectHref;
  const emailSubject = !hasObject && emailLabel(event.email);
  const action = event.action
    ? event.action[0].toUpperCase() + event.action.slice(1)
    : 'Unknown activity';
  const timestamp = event.timestamp ? moment(event.timestamp).local() : undefined;

  return (
    <TableRow className="in-data-[admin7-mobile=true]:max-sm:grid in-data-[admin7-mobile=true]:max-sm:grid-cols-1 in-data-[admin7-mobile=true]:max-sm:gap-2 in-data-[admin7-mobile=true]:max-sm:py-4 in-data-[admin7-mobile=true]:max-sm:[&>td]:w-auto in-data-[admin7-mobile=true]:max-sm:[&>td]:max-w-none in-data-[admin7-mobile=true]:max-sm:[&>td]:min-w-0 in-data-[admin7-mobile=true]:max-sm:[&>td]:p-0 in-data-[admin7-mobile=true]:max-sm:[&>td]:before:[inset-inline:0]!">
      {!hideMember && (
        <TableCell className="group/member w-1/3 max-w-72 min-w-40 py-4">
          {memberHref ? (
            <Link className="block hover:no-underline" to={memberHref}>
              {memberContent}
            </Link>
          ) : (
            memberContent
          )}
        </TableCell>
      )}
      <TableCell className="min-w-48 py-4">
        <Inline className={cn(!hideMember && 'in-data-[admin7-mobile=true]:max-sm:pl-11')} gap="md">
          <Inline
            className={cn(
              'size-8 shrink-0 rounded-full bg-muted in-data-[admin7-mobile=true]:max-sm:hidden',
              hideMember && memberEventColorClassName(event.icon),
            )}
            gap="none"
            justify="center"
          >
            <EventIcon iconName={event.icon} />
          </Inline>
          <Stack className="min-w-0" gap="xs">
            <p className="leading-relaxed in-data-[admin7-mobile=true]:max-sm:[overflow-wrap:anywhere]">
              <span title={event.actionTitle}>{action}</span>
              {event.info && <span className="ml-1 text-muted-foreground">({event.info})</span>}
              {hasObject && (
                <>
                  <span className="mx-1 text-muted-foreground">{event.join}</span>
                  {objectHref.startsWith('#/') ? (
                    <AdminLink className="font-medium hover:underline" to={objectHref.slice(1)}>
                      {event.object}
                    </AdminLink>
                  ) : (
                    <a
                      className="font-medium hover:underline"
                      href={objectHref}
                      rel="noopener noreferrer"
                      target="_blank"
                    >
                      {event.object}
                    </a>
                  )}
                </>
              )}
              {emailSubject && (
                <>
                  <span className="mx-1 text-muted-foreground">{event.join}</span>
                  <button
                    className="cursor-pointer text-left font-medium hover:underline"
                    type="button"
                    onClick={() => onPreview(event.email)}
                  >
                    {emailSubject}
                  </button>
                </>
              )}
            </p>
            {event.description && (
              <p className="break-all text-muted-foreground" title={event.description}>
                {event.description}
              </p>
            )}
          </Stack>
        </Inline>
      </TableCell>
      <TableCell className="w-40 py-4 text-left whitespace-nowrap text-muted-foreground">
        <span
          className={cn(
            'in-data-[admin7-mobile=true]:max-sm:block',
            !hideMember && 'in-data-[admin7-mobile=true]:max-sm:pl-11',
          )}
        >
          {timestamp?.isValid() ? (
            <time dateTime={timestamp.toISOString()}>{timestamp.format('DD MMM YYYY HH:mm')}</time>
          ) : (
            '—'
          )}
        </span>
      </TableCell>
    </TableRow>
  );
}
