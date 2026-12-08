import { cn } from '@tryghost/shade/utils';
import { useFeatureFlag } from '@tryghost/admin-x-framework/hooks';
import { mobileAnalyticsViewAll } from '@/shared/analytics/compact-data-list';
import {
  AnalyticsDataList as DataList,
  AnalyticsDataListBody as DataListBody,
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

interface LocationsTableProps {
  data: ProcessedLocationData[];
  tableHeader: boolean;
  onLocationClick?: (location: string) => void;
}

const LocationsTable: React.FC<LocationsTableProps> = ({ tableHeader, data, onLocationClick }) => {
  return (
    <DataList>
      {tableHeader && (
        <DataListHeader>
          <DataListHead>Country</DataListHead>
          <DataListHead>Visitors</DataListHead>
        </DataListHeader>
      )}
      <DataListBody>
        {data.map((row) => {
          const countryName = getCountryName(`${row.location}`) || 'Unknown';
          const isClickable = onLocationClick && row.location !== 'Unknown';
          const locationId = row.location ? row.location.toLowerCase() : 'unknown';
          return (
            <DataListRow
              key={row.location || 'unknown'}
              className={isClickable ? 'cursor-pointer' : ''}
              data-testid={`location-row-${locationId}`}
              onClick={isClickable ? () => onLocationClick(row.location) : undefined}
            >
              <DataListBar
                style={{
                  width: `${row.percentage ? Math.round(row.percentage * 100) : 0}%`,
                }}
              />
              <DataListItemContent className="group-hover/data:max-w-[calc(100%-140px)]">
                <div
                  className="flex items-center space-x-3 overflow-hidden"
                  title={countryName || 'Unknown'}
                >
                  <Flag
                    countryCode={`${normalizeCountryCode(row.location)}`}
                    fallback={
                      <span className="flex h-[14px] w-[22px] items-center justify-center rounded-[2px] bg-black text-white">
                        <Icon.SkullAndBones className="size-3" />
                      </span>
                    }
                  />
                  <div className="truncate font-medium">{countryName}</div>
                </div>
              </DataListItemContent>
              <DataListItemValue>
                <DataListItemValueAbs>{formatNumber(Number(row.visits))}</DataListItemValueAbs>
                <DataListItemValuePerc>{formatPercentage(row.percentage)}</DataListItemValuePerc>
              </DataListItemValue>
            </DataListRow>
          );
        })}
      </DataListBody>
    </DataList>
  );
};

const Locations: React.FC<LocationsProps> = ({ data, isLoading, onLocationClick }) => {
  const mobile = useFeatureFlag('admin7Mobile');
  const topLocations = data.slice(0, 10);

  return (
    <>
      {isLoading ? (
        ''
      ) : (
        <>
          {data && data.length > 0 && (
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
                <LocationsTable
                  data={topLocations}
                  tableHeader={false}
                  onLocationClick={onLocationClick}
                />
              </CardContent>
              {data.length > 10 && (
                <CardFooter className={mobile ? 'max-sm:px-4 max-sm:pb-4' : undefined}>
                  <Sheet>
                    <SheetTrigger asChild>
                      <Button
                        className={mobile ? mobileAnalyticsViewAll : undefined}
                        variant="subtle"
                      >
                        View all <LucideIcon.TableOfContents />
                      </Button>
                    </SheetTrigger>
                    <SheetContent className="overflow-y-auto pt-0 sm:max-w-[420px]">
                      <SheetHeader className="sticky top-0 z-40 -mx-6 bg-surface-elevated/60 p-6 backdrop-blur">
                        <SheetTitle>Top locations</SheetTitle>
                        <SheetDescription>Where are the readers of this post</SheetDescription>
                      </SheetHeader>
                      <div className="group/datalist">
                        <LocationsTable
                          data={data}
                          tableHeader={true}
                          onLocationClick={onLocationClick}
                        />
                      </div>
                    </SheetContent>
                  </Sheet>
                </CardFooter>
              )}
            </Card>
          )}
        </>
      )}
    </>
  );
};

export default Locations;
