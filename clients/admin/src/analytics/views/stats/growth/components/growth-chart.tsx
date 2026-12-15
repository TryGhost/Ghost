import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  SelectTrigger,
  SelectValue,
  buttonVariants,
} from '@tryghost/shade/components';
import { Grid, Inline, Stack } from '@tryghost/shade/primitives';
import type { ReactNode } from 'react';

const growthChartTrigger = buttonVariants({
  variant: 'outline',
  shape: 'pill',
  className: 'w-fit gap-2',
});

export function GrowthChartTrigger({
  admin7Design,
  label,
  legacyWidth,
}: {
  admin7Design: boolean;
  label: string;
  legacyWidth: string;
}) {
  return (
    <SelectTrigger
      aria-label={label}
      className={admin7Design ? growthChartTrigger : legacyWidth}
      shape={admin7Design ? 'pill' : 'rounded'}
    >
      <SelectValue />
    </SelectTrigger>
  );
}

interface GrowthChartProps {
  admin7Design: boolean;
  title: string;
  description: string;
  control: ReactNode;
  children: ReactNode;
  testId?: string;
}

export function GrowthChart({
  admin7Design,
  title,
  description,
  control,
  children,
  testId,
}: GrowthChartProps) {
  if (admin7Design) {
    return (
      <Grid
        className="min-w-0 @[840px]/stats:row-span-2 @[840px]/stats:grid-rows-subgrid"
        data-testid={testId}
        gap="xl"
      >
        <Inline
          align="start"
          className="border-b pb-4 @max-[380px]/stats:flex-col"
          justify="between"
        >
          <Stack gap="xs">
            <h2 className="section-heading [--text-section-heading:var(--text-section-heading-lg)]">
              {title}
            </h2>
            <p className="text-base text-pretty text-muted-foreground">{description}</p>
          </Stack>
          {control}
        </Inline>
        <Stack gap="none">{children}</Stack>
      </Grid>
    );
  }

  return (
    <Card data-testid={testId}>
      <CardHeader className="analytics-phone:p-4">
        <div className="flex items-start justify-between gap-1.5">
          <div className="flex flex-col gap-1.5">
            <CardTitle>{title}</CardTitle>
            <CardDescription>{description}</CardDescription>
          </div>
          {control}
        </div>
      </CardHeader>
      <CardContent className="analytics-phone:px-4 analytics-phone:pb-4">{children}</CardContent>
    </Card>
  );
}
