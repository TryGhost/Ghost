import React from 'react';
import { EmptyIndicator } from '@tryghost/shade/components';
import { Box, Container } from '@tryghost/shade/primitives';
import { LucideIcon } from '@tryghost/shade/utils';
import { AppsGate } from './components/apps-gate';
import { BrowseHeader } from './components/browse-header';

/**
 * Where a site will find apps to install, reached from Apps; its breadcrumb leads back there.
 * How apps get listed here isn't settled yet, so for now it lists none.
 */
export const AppsBrowse: React.FC = () => (
  <Box className="size-full" data-testid="apps-browse-page">
    <BrowseHeader />
    <Container className="px-(--page-gutter) pb-16" size="page">
      <EmptyIndicator
        description="Apps you can install will show up here."
        title="No apps to browse yet"
      >
        <LucideIcon.LayoutGrid />
      </EmptyIndicator>
    </Container>
  </Box>
);

const Browse: React.FC = () => (
  <AppsGate>
    <AppsBrowse />
  </AppsGate>
);

export default Browse;
