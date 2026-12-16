import { TrafficCard } from '@/shared/analytics/traffic-card';
import { VisitorRow, VisitorTable } from '@/shared/analytics/visitor-table';
import { cn } from '@tryghost/shade/utils';
import { useFeatureFlag } from '@tryghost/admin-x-framework/hooks';
import { mobileAnalyticsViewAll } from '@/shared/analytics/compact-data-list';
import {
  AnalyticsDataList as DataList,
  AnalyticsDataListBar as DataListBar,
  AnalyticsDataListRow as DataListRow,
  AnalyticsDataListItemContent as DataListItemContent,
  AnalyticsDataListItemValue as DataListItemValue,
  AnalyticsSheetContent as SheetContent,
  AnalyticsSheetHeader as SheetHeader,
} from '@/shared/analytics/compact-data-list';
import React from 'react';
import countries from 'i18n-iso-countries';
import enLocale from 'i18n-iso-countries/langs/en.json';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  DataListHead,
  DataListHeader,
  DataListItemValueAbs,
  DataListItemValuePerc,
  Flag,
  Icon,
  Separator,
  Sheet,
  SheetDescription,
  SheetTitle,
  SheetTrigger,
  DataListBody,
} from '@tryghost/shade/components';
import { HTable } from '@tryghost/shade/primitives';
import { LucideIcon, formatNumber, formatPercentage } from '@tryghost/shade/utils';
import { STATS_LABEL_MAPPINGS } from '@/shared/analytics/constants';

countries.registerLocale(enLocale);
const getCountryName = (label: string) => {
  return (
    STATS_LABEL_MAPPINGS[label as keyof typeof STATS_LABEL_MAPPINGS] ||
    countries.getName(label, 'en', { select: 'alias' }) ||
    'Unknown'
  );
};

interface ProcessedLocationData {
  location: string;
  visits: number;
  percentage: number;
}

interface LocationsProps {
  admin7Design: boolean;
  data: ProcessedLocationData[];
  isLoading: boolean;
  onLocationClick?: (location: string) => void;
}

// Normalize country code for flag display
const normalizeCountryCode = (code: string): string => {
  // Common mappings for countries that might come through with full names
  const mappings: Record<string, string> = {
    'UNITED STATES': 'US',
    'UNITED STATES OF AMERICA': 'US',
    USA: 'US',
    'UNITED KINGDOM': 'GB',
    UK: 'GB',
    'GREAT BRITAIN': 'GB',
    NETHERLANDS: 'NL',
  };

  const upperCode = code.toUpperCase();
  return mappings[upperCode] || (code.length > 2 ? code.substring(0, 2) : code);
};

interface LocationsTableProps extends Omit<LocationsProps, 'isLoading'> {
  tableHeader?: boolean;
}

const LocationsTable: React.FC<LocationsTableProps> = ({
  admin7Design,
  tableHeader,
  data,
  onLocationClick,
}) => {
  const rows = data.map((row) => {
    const countryName = getCountryName(row.location);
    const onClick =
      onLocationClick && row.location !== 'Unknown'
        ? () => onLocationClick(row.location)
        : undefined;
    const testId = `location-row-${row.location?.toLowerCase() || 'unknown'}`;
    const flag = (
      <Flag
        countryCode={normalizeCountryCode(row.location)}
        fallback={
          <span className="flex h-[14px] w-[22px] items-center justify-center rounded-[2px] bg-black text-white">
            <Icon.SkullAndBones className="size-3" />
          </span>
        }
      />
    );

    if (admin7Design) {
      return (
        <VisitorRow
          key={row.location}
          icon={flag}
          name={countryName}
          percentage={row.percentage}
          testId={testId}
          visits={row.visits}
          onClick={onClick}
        />
      );
    }

    return (
      <DataListRow
        key={row.location || 'unknown'}
        className={onClick ? 'cursor-pointer' : ''}
        data-testid={testId}
        onClick={onClick}
      >
        <DataListBar
          style={{ width: `${row.percentage ? Math.round(row.percentage * 100) : 0}%` }}
        />
        <DataListItemContent className="group-hover/data:max-w-[calc(100%-140px)]">
          <div className="flex items-center space-x-3 overflow-hidden" title={countryName}>
            {flag}
            <div className="truncate font-medium">{countryName}</div>
          </div>
        </DataListItemContent>
        <DataListItemValue>
          <DataListItemValueAbs>{formatNumber(Number(row.visits))}</DataListItemValueAbs>
          <DataListItemValuePerc>{formatPercentage(row.percentage)}</DataListItemValuePerc>
        </DataListItemValue>
      </DataListRow>
    );
  });

  if (admin7Design) {
    return <VisitorTable label="Country">{rows}</VisitorTable>;
  }

  return (
    <DataList>
      {tableHeader && (
        <DataListHeader>
          <DataListHead>Country</DataListHead>
          <DataListHead>Visitors</DataListHead>
        </DataListHeader>
      )}
      <DataListBody>{rows}</DataListBody>
    </DataList>
  );
};

const Locations: React.FC<LocationsProps> = ({
  admin7Design,
  data,
  isLoading,
  onLocationClick,
}) => {
  const mobile = useFeatureFlag('admin7Mobile');
  if (isLoading || !data.length) {
    return null;
  }

  const tableProps = { admin7Design, onLocationClick };
  const topTable = <LocationsTable {...tableProps} data={data.slice(0, 10)} />;
  const fullTable = data.length > 10 && <LocationsTable {...tableProps} data={data} tableHeader />;

  if (admin7Design) {
    return (
      <TrafficCard
        description="Where are the readers of this post"
        fullTable={fullTable}
        testId="locations-card"
        title="Top locations"
        admin7Design
      >
        {topTable}
      </TrafficCard>
    );
  }

  return (
    <Card className="group/datalist" data-testid="locations-card">
      <div
        className={cn(
          'flex items-center justify-between p-6',
          mobile && 'max-sm:items-start max-sm:gap-3 max-sm:p-4',
        )}
      >
        <CardHeader className="p-0">
          <CardTitle>Locations</CardTitle>
          <CardDescription className={mobile ? 'max-sm:text-pretty' : undefined}>
            Where are the readers of this post
          </CardDescription>
        </CardHeader>
        <HTable className={cn('mr-2', mobile && 'max-sm:hidden')}>Visitors</HTable>
      </div>
      <CardContent className={cn('overflow-hidden', mobile && 'max-sm:px-4 max-sm:pb-4')}>
        <Separator />
        {topTable}
      </CardContent>
      {fullTable && (
        <CardFooter className={mobile ? 'max-sm:px-4 max-sm:pb-4' : undefined}>
          <Sheet>
            <SheetTrigger asChild>
              <Button className={mobile ? mobileAnalyticsViewAll : undefined} variant="subtle">
                View all <LucideIcon.TableOfContents />
              </Button>
            </SheetTrigger>
            <SheetContent className="overflow-y-auto pt-0 sm:max-w-[420px]">
              <SheetHeader className="sticky top-0 z-40 -mx-6 bg-surface-elevated/60 p-6 backdrop-blur">
                <SheetTitle>Top locations</SheetTitle>
                <SheetDescription>Where are the readers of this post</SheetDescription>
              </SheetHeader>
              <div className="group/datalist">{fullTable}</div>
            </SheetContent>
          </Sheet>
        </CardFooter>
      )}
    </Card>
  );
};

export default Locations;
