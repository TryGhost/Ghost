import AutomationsHelpCards from './components/automations-help-cards';
import AutomationsList, { type AutomationsToShow } from './components/automations-list';
import EmailVerificationBanner from './components/email-verification-banner';
import React from 'react';
import { useNavigate } from '@tryghost/admin-x-framework';
import { Badge, Select, SelectContent, SelectItem, SelectValue } from '@tryghost/shade/components';
import { Box, Container } from '@tryghost/shade/primitives';
import { ListPage } from '@tryghost/shade/page-templates';
import { PageHeader } from '@tryghost/shade/patterns';
import { LucideIcon } from '@tryghost/shade/utils';
import { canManageAutomations } from '@tryghost/admin-x-framework/api/users';
import { useCurrentUser } from '@tryghost/admin-x-framework/api/current-user';
import { useFeatureFlag } from '@tryghost/admin-x-framework/hooks';
import { ListClock } from '@/shared/list-clock';
import { useVisibleAutomations } from './hooks/use-visible-automations';
import { useIdlePreload } from '@/shared/use-idle-preload';
import { lazyAutomationEditorScreen } from './api';

const MAX_AUTOMATIONS = 50;

function preloadAutomationEditor(): void {
  // A failure is left for the editor route's own load to surface.
  lazyAutomationEditorScreen().catch(() => undefined);
}

const Automations: React.FC = () => {
  const navigate = useNavigate();
  const admin7Design = useFeatureFlag('admin7Design');
  const { automations, automationCount, error, isError, isLoading, timezone } =
    useVisibleAutomations();
  useIdlePreload(preloadAutomationEditor, true);
  const { data: currentUser } = useCurrentUser();
  const [automationsToShow, setAutomationsToShow] =
    React.useState<AutomationsToShow>('non-archived');
  const hasArchivedAutomations = automations?.some(
    (automation) => automation.status === 'archived',
  );
  // Leave the Archived view when its last row and the filter disappear.
  if (!hasArchivedAutomations && automationsToShow === 'archived') {
    setAutomationsToShow('non-archived');
  }
  const canCreateNewAutomations =
    !!currentUser &&
    canManageAutomations(currentUser) &&
    automationCount !== undefined &&
    automationCount < MAX_AUTOMATIONS;

  if (isError) {
    throw error instanceof Error ? error : new Error('Failed to load automations');
  }

  return (
    <Box className="size-full" data-sentry-mask="true">
      <Container className="relative flex h-full flex-col" size="page">
        <ListPage data-testid="automations-page">
          <ListPage.Header>
            <div className="flex flex-col gap-4 sidebar:gap-6">
              <PageHeader blurredBackground={false} sticky={false}>
                <PageHeader.Left>
                  <PageHeader.Title>
                    <span className="inline-flex items-baseline gap-2">
                      Automations
                      {admin7Design ? (
                        <sup className="static self-start text-2xs leading-normal font-semibold tracking-wide text-muted-foreground uppercase">
                          Beta
                        </sup>
                      ) : (
                        <Badge variant="secondary">Beta</Badge>
                      )}
                    </span>
                  </PageHeader.Title>
                </PageHeader.Left>
                <PageHeader.Actions>
                  <PageHeader.ActionGroup>
                    {hasArchivedAutomations && (
                      <Select
                        value={automationsToShow}
                        onValueChange={(value: AutomationsToShow) => setAutomationsToShow(value)}
                      >
                        <PageHeader.SelectTrigger
                          label="Automations to show"
                          tooltip={false}
                          variant="default"
                          showChevron
                        >
                          <SelectValue />
                        </PageHeader.SelectTrigger>
                        <SelectContent>
                          <SelectItem value="non-archived">Active automations</SelectItem>
                          <SelectItem value="archived">Archived automations</SelectItem>
                          <SelectItem value="all">All automations</SelectItem>
                        </SelectContent>
                      </Select>
                    )}
                    <PageHeader.ActionGroup.Primary>
                      <PageHeader.Action
                        disabled={!canCreateNewAutomations}
                        label="New automation"
                        type="button"
                        onClick={() => navigate('/automations/new')}
                      >
                        <LucideIcon.Plus />
                        <span className="hidden sm:inline">New automation</span>
                      </PageHeader.Action>
                    </PageHeader.ActionGroup.Primary>
                  </PageHeader.ActionGroup>
                </PageHeader.Actions>
              </PageHeader>
              <EmailVerificationBanner />
            </div>
          </ListPage.Header>
          <ListPage.Body>
            <ListClock enabled={admin7Design}>
              <AutomationsList
                admin7Design={admin7Design}
                automations={automations ?? []}
                automationsToShow={automationsToShow}
                canManage={!!currentUser && canManageAutomations(currentUser)}
                isLoading={isLoading}
                timezone={timezone}
              />
            </ListClock>
            <AutomationsHelpCards admin7Design={admin7Design} />
          </ListPage.Body>
        </ListPage>
      </Container>
    </Box>
  );
};

export default Automations;
