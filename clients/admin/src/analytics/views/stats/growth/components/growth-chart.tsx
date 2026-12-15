import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@tryghost/shade/components';
import { Inline, Stack } from '@tryghost/shade/primitives';
import type { ReactNode } from 'react';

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
      <Stack className="@container/chart min-w-0" data-testid={testId} gap="xl">
        <Inline align="start" className="@max-[380px]/chart:flex-col" justify="between">
          <Stack gap="xs">
            <h2 className="section-heading [--text-section-heading:var(--text-section-heading-lg)]">
              {title}
            </h2>
            <p className="text-base text-pretty text-muted-foreground">{description}</p>
          </Stack>
          {control}
        </Inline>
        {children}
      </Stack>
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
