import * as React from 'react';
import { type VariantProps } from 'class-variance-authority';

import { settingGroupVariants } from '@/components/patterns/setting-group-variants';
import { Grid } from '@/components/primitives/grid';
import { Inline } from '@/components/primitives/inline';
import { Stack } from '@/components/primitives/stack';
import { Text } from '@/components/primitives/text';
import { cn } from '@/lib/utils';

interface SettingGroupProps
  extends React.ComponentPropsWithoutRef<'div'>, VariantProps<typeof settingGroupVariants> {
  editing?: boolean;
}

const SettingGroup = React.forwardRef<HTMLDivElement, SettingGroupProps>(
  ({ className, variant, highlighted, editing = false, ...props }, ref) => (
    <div
      ref={ref}
      className={cn(settingGroupVariants({ variant, highlighted, className }))}
      data-editing={editing}
      {...props}
    />
  ),
);
SettingGroup.displayName = 'SettingGroup';

const SettingGroupHeader = React.forwardRef<
  HTMLElement,
  React.ComponentPropsWithoutRef<typeof Inline>
>(({ className, ...props }, ref) => (
  <Inline
    ref={ref}
    align="start"
    as="div"
    className={cn(
      'relative z-10 w-full in-data-[admin7-mobile=true]:max-sm:grid in-data-[admin7-mobile=true]:max-sm:grid-cols-[minmax(0,1fr)_auto] in-data-[admin7-mobile=true]:max-sm:items-center in-data-[admin7-mobile=true]:max-sm:gap-y-2.5',
      className,
    )}
    gap="lg"
    justify="between"
    {...props}
  />
));
SettingGroupHeader.displayName = 'SettingGroupHeader';

const SettingGroupDetails = React.forwardRef<
  HTMLDivElement,
  React.ComponentPropsWithoutRef<typeof Stack>
>(({ className, ...props }, ref) => (
  <Stack
    ref={ref}
    className={cn('min-w-0 in-data-[admin7-mobile=true]:max-sm:contents', className)}
    gap="xs"
    {...props}
  />
));
SettingGroupDetails.displayName = 'SettingGroupDetails';

const SettingGroupTitle = React.forwardRef<
  HTMLElement,
  React.ComponentPropsWithoutRef<typeof Text>
>(({ className, ...props }, ref) => (
  <Text
    ref={ref}
    as="h5"
    className={cn(
      'section-heading settings-heading in-data-[admin7-mobile=true]:max-sm:col-start-1 in-data-[admin7-mobile=true]:max-sm:row-start-1 md:text-lg',
      className,
    )}
    leading="supertight"
    weight="semibold"
    {...props}
  />
));
SettingGroupTitle.displayName = 'SettingGroupTitle';

const SettingGroupDescription = React.forwardRef<
  HTMLElement,
  React.ComponentPropsWithoutRef<typeof Text>
>(({ className, ...props }, ref) => (
  <Text
    ref={ref}
    className={cn(
      'mr-5 hidden text-pretty group-data-[editing=false]/setting-group:block in-data-[admin7-design=true]:text-muted-foreground in-data-[admin7-mobile=true]:max-sm:col-span-full in-data-[admin7-mobile=true]:max-sm:row-start-2 in-data-[admin7-mobile=true]:max-sm:mr-0 md:block',
      className,
    )}
    {...props}
  />
));
SettingGroupDescription.displayName = 'SettingGroupDescription';

const SettingGroupActions = React.forwardRef<HTMLDivElement, React.ComponentPropsWithoutRef<'div'>>(
  ({ className, ...props }, ref) => (
    <div
      ref={ref}
      className={cn(
        'shrink-0 in-data-[admin7-mobile=true]:max-sm:col-start-2 in-data-[admin7-mobile=true]:max-sm:row-start-1 in-data-[admin7-mobile=true]:max-sm:-my-1.25 in-data-[admin7-mobile=true]:max-sm:[&_[data-variant=ghost]]:mx-0 in-data-[admin7-mobile=true]:max-sm:[&_[data-variant=ghost]]:px-0 in-data-[admin7-mobile=true]:max-sm:[&_[data-variant=ghost]:hover]:bg-transparent [&_button]:text-control! in-data-[admin7-mobile=true]:max-sm:[&_button]:mt-0 in-data-[admin7-mobile=true]:max-sm:[&>*]:mt-0',
        className,
      )}
      {...props}
    />
  ),
);
SettingGroupActions.displayName = 'SettingGroupActions';

interface SettingGroupContentProps extends React.ComponentPropsWithoutRef<'div'> {
  columns?: 1 | 2;
}

const SettingGroupContent = React.forwardRef<HTMLDivElement, SettingGroupContentProps>(
  ({ children, className, columns = 1, ...props }, ref) => {
    if (columns === 2) {
      return (
        <Grid
          ref={ref}
          className={cn('grid-cols-1 gap-x-8 gap-y-6 md:grid-cols-2', className)}
          columns={1}
          gap="none"
          {...props}
        >
          {children}
        </Grid>
      );
    }

    return (
      <Stack ref={ref} className={cn('gap-y-7', className)} gap="none" {...props}>
        {children}
      </Stack>
    );
  },
);
SettingGroupContent.displayName = 'SettingGroupContent';

const SettingGroupValue = React.forwardRef<
  HTMLDivElement,
  React.ComponentPropsWithoutRef<typeof Stack>
>(({ className, ...props }, ref) => (
  <Stack ref={ref} className={className} gap="none" {...props} />
));
SettingGroupValue.displayName = 'SettingGroupValue';

const SettingGroupValueTitle = React.forwardRef<
  HTMLElement,
  React.ComponentPropsWithoutRef<typeof Text>
>(({ className, ...props }, ref) => (
  <Text ref={ref} as="h6" className={cn('text-base', className)} weight="semibold" {...props} />
));
SettingGroupValueTitle.displayName = 'SettingGroupValueTitle';

const SettingGroupValueContent = React.forwardRef<
  HTMLElement,
  React.ComponentPropsWithoutRef<typeof Inline>
>(({ className, ...props }, ref) => (
  <Inline ref={ref} as="div" className={className} gap="none" {...props} />
));
SettingGroupValueContent.displayName = 'SettingGroupValueContent';

export {
  SettingGroup,
  SettingGroupActions,
  SettingGroupContent,
  SettingGroupDescription,
  SettingGroupDetails,
  SettingGroupHeader,
  SettingGroupTitle,
  SettingGroupValue,
  SettingGroupValueContent,
  SettingGroupValueTitle,
};
export type { SettingGroupContentProps, SettingGroupProps };
