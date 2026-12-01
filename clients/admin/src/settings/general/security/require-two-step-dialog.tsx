import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Banner,
} from '@tryghost/shade/components';
import { Stack, Text } from '@tryghost/shade/primitives';
import { formatNumber } from '@tryghost/shade/utils';

const LISTED = 3;

/** Confirms switching "Require two-step verification" on, naming the staff it affects. */
export function RequireTwoStepDialog({
  open,
  withoutTwoStep,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  /** Emails of staff without two-step, or null when the server didn't say */
  withoutTwoStep: string[] | null;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const count = withoutTwoStep?.length ?? 0;

  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && onCancel()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Require two-step verification?</AlertDialogTitle>
          <AlertDialogDescription>
            Every staff member will need an authenticator app to sign in. Anyone who hasn’t set one
            up will be asked to before they can continue.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {withoutTwoStep &&
          (count > 0 ? (
            <Banner data-testid="staff-without-two-step" variant="warning">
              <Stack gap="xs">
                <Text size="md" weight="medium">
                  {formatNumber(count)} staff {count === 1 ? 'member hasn’t' : 'members haven’t'}{' '}
                  turned it on yet:
                </Text>
                <ul className="list-disc pl-5 text-md">
                  {withoutTwoStep.slice(0, LISTED).map((email) => (
                    <li key={email}>{email}</li>
                  ))}
                  {count > LISTED && <li>and {formatNumber(count - LISTED)} more</li>}
                </ul>
                <Text size="md">They’ll be asked to set it up next time they sign in.</Text>
              </Stack>
            </Banner>
          ) : (
            <Banner variant="info">
              <Text size="md">Everyone has already turned it on.</Text>
            </Banner>
          ))}
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm}>Require two-step</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
