import { useState } from 'react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Badge,
  Button,
  List,
  ListItem,
  ListItemActions,
  ListItemContent,
  Separator,
} from '@tryghost/shade/components';
import { Stack, Text } from '@tryghost/shade/primitives';
import { LucideIcon, formatNumber } from '@tryghost/shade/utils';
import { toast } from 'sonner';
import { updateSessions, useDemoState } from '@/auth-prototype/demo-store';
import { CURRENT_SESSION, type DemoSession, OTHER_SESSIONS } from './fake-sessions';

const ICONS = {
  laptop: LucideIcon.Laptop,
  phone: LucideIcon.Smartphone,
  tablet: LucideIcon.Tablet,
} as const;

function SessionRow({
  session,
  current = false,
  onSignOut,
}: {
  session: DemoSession;
  current?: boolean;
  onSignOut?: () => void;
}) {
  const Icon = ICONS[session.kind];
  // Same row as the Staff list: round avatar-sized mark, name, grey second line.
  return (
    <ListItem className="min-h-16" hover={false}>
      <ListItemContent className="flex items-center gap-3 py-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-muted text-foreground">
          <Icon className="size-5" />
        </span>
        <span className="min-w-0 grow">
          <span className="flex items-center gap-2">
            {session.name}
            {current && <Badge variant="secondary">This device</Badge>}
          </span>
          <span className="block truncate text-sm text-muted-foreground">
            {session.location} · {session.lastActive}
          </span>
        </span>
      </ListItemContent>
      {onSignOut && (
        <ListItemActions>
          <Button size="sm" variant="ghost" onClick={onSignOut}>
            Sign out
          </Button>
        </ListItemActions>
      )}
    </ListItem>
  );
}

/**
 * Your own Security tab: every session you're signed in on, this one first.
 * Signing out one is immediate; all the others asks first. Neither asks for
 * the password again: signing people out only protects the account.
 */
export function SignedInDevices() {
  const { sessions } = useDemoState();
  const [confirming, setConfirming] = useState(false);
  const others = OTHER_SESSIONS.filter((session) => sessions.otherIds.includes(session.id));

  const signOut = (session: DemoSession) => {
    updateSessions({ otherIds: sessions.otherIds.filter((id) => id !== session.id) });
    toast.success(`Signed out of ${session.name}`);
  };

  return (
    <>
      <Stack gap="sm">
        <Text as="h3" size="md" weight="semibold">
          Devices
        </Text>
        <List>
          <SessionRow session={CURRENT_SESSION} current />
          {others.map((session) => (
            <SessionRow key={session.id} session={session} onSignOut={() => signOut(session)} />
          ))}
        </List>
        {others.length > 0 && (
          <>
            <Separator />
            <Button className="self-start" variant="ghost" onClick={() => setConfirming(true)}>
              <LucideIcon.LogOut />
              Sign out of all other devices
            </Button>
          </>
        )}
      </Stack>
      {/* AlertDialog sits above the staff modal; a Dialog would open under it. */}
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent onEscapeKeyDown={(event) => event.stopPropagation()}>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Sign out of {formatNumber(others.length)} other{' '}
              {others.length === 1 ? 'device' : 'devices'}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              You’ll stay signed in on this device. Anyone using the others will need to sign in
              again.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                updateSessions({ otherIds: [] });
                toast.success('Signed out of all other devices');
              }}
            >
              Sign out
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
