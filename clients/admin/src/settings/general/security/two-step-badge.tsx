import { Badge } from '@tryghost/shade/components';
import { type User } from '@tryghost/admin-x-framework/api/users';

/** Whether a staff member has two-step on; nothing when the users API didn't say. */
export function TwoStepBadge({ user }: { user: User }) {
  if (typeof user.two_factor_enabled !== 'boolean') {
    return null;
  }

  return (
    <Badge
      className="ml-2 align-middle"
      data-testid="two-step-badge"
      variant={user.two_factor_enabled ? 'secondary' : 'outline'}
    >
      {user.two_factor_enabled ? 'Two-step' : 'Two-step off'}
    </Badge>
  );
}
