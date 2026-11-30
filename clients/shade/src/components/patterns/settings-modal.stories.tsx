import { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';

import { Button } from '@/components/ui/button';
import { Box } from '@/components/primitives/box';
import { SettingsModal, type SettingsModalProps } from '@/components/patterns/settings-modal';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';

const SettingsModalStory = (props: Omit<SettingsModalProps, 'onClose'>) => {
  const [open, setOpen] = useState(false);

  return (
    <Box className="min-h-72 bg-background p-8">
      <Button onClick={() => setOpen(true)}>Open modal</Button>
      {open && <SettingsModal {...props} onClose={() => setOpen(false)} />}
    </Box>
  );
};

const meta = {
  title: 'Deprecated / Settings Modal',
  component: SettingsModalStory,
  tags: ['autodocs'],
  parameters: {
    docs: {
      description: {
        component:
          "Deprecated. Consumer-controlled shell for Admin's legacy full-page settings dialogs. It doesn't trap focus or announce itself to screen readers, so new modals should use `Dialog` instead. With `admin7Mobile` enabled, padded headers, content and footers use 16px side padding below 640px.",
      },
    },
  },
} satisfies Meta<typeof SettingsModalStory>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  args: {
    title: 'Modal dialog',
    children: <Box className="py-4">Modal content</Box>,
    onOk: () => undefined,
  },
  parameters: {
    docs: {
      description: {
        story: 'Default modal for a focused settings task with confirm and cancel actions.',
      },
    },
  },
};

export const Small: Story = {
  args: {
    title: 'Small modal',
    size: 'sm',
    children: <Box className="py-4">Compact modal content</Box>,
    onOk: () => undefined,
  },
  parameters: {
    docs: {
      description: {
        story: 'Small modal for concise forms and lightweight actions.',
      },
    },
  },
};

export const Full: Story = {
  args: {
    title: 'Full modal',
    size: 'full',
    children: <Box className="py-4">Full-height modal content</Box>,
    onOk: () => undefined,
  },
  parameters: {
    docs: {
      description: {
        story: 'Full-height modal for complex settings editors.',
      },
    },
  },
};

export const RightDrawer: Story = {
  args: {
    'aria-label': 'Drawer settings',
    size: 'bleed',
    align: 'right',
    width: 600,
    animate: false,
    footer: false,
    children: <Box className="py-4">Right-aligned drawer content</Box>,
  },
  parameters: {
    docs: {
      description: {
        story: 'Bleed variant aligned to the right for drawer-style editors.',
      },
    },
  },
};

export const Dirty: Story = {
  args: {
    title: 'Unsaved settings',
    dirty: true,
    children: <Box className="py-4">Close or cancel to see the dirty-state confirmation.</Box>,
    onOk: () => undefined,
  },
};

export const StickyChrome: Story = {
  args: {
    title: 'Scrollable settings',
    height: 420,
    stickyHeader: true,
    stickyFooter: true,
    children: (
      <Box className="h-[720px] py-4">Scroll to verify the header and footer remain visible.</Box>
    ),
    onOk: () => undefined,
  },
};

export const FormSheet: Story = {
  args: {
    title: 'Form sheet',
    formSheet: true,
    children: <Box className="py-4">Form-sheet backdrop and elevation.</Box>,
    onOk: () => undefined,
  },
};

export const CustomActions: Story = {
  args: {
    title: 'Custom actions',
    leftButton: <Button variant="destructive">Archive</Button>,
    okLabel: 'Save',
    okLoading: true,
    cancelLabel: 'Close',
    children: <Box className="py-4">Loading, disabled, and destructive action states.</Box>,
    onOk: () => undefined,
  },
};

export const BackgroundInteraction: Story = {
  args: {
    'aria-label': 'Interactive settings drawer',
    size: 'bleed',
    align: 'right',
    width: 600,
    allowBackgroundInteraction: true,
    backDrop: false,
    backDropClick: false,
    footer: false,
    children: <Box className="py-4">The page behind this drawer remains interactive.</Box>,
  },
};

export const AlertAboveSettings: Story = {
  args: {
    title: 'Newsletter settings',
    children: (
      <Box paddingY="xl">
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button variant="destructive">Delete newsletter</Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Delete this newsletter?</AlertDialogTitle>
              <AlertDialogDescription>
                This confirmation should appear above the settings modal, with its own backdrop.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Keep newsletter</AlertDialogCancel>
              <AlertDialogAction variant="destructive">Delete newsletter</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </Box>
    ),
    onOk: () => undefined,
  },
  parameters: {
    docs: {
      description: {
        story:
          'Open settings, then Delete newsletter: a plain AlertDialog without z-index overrides should appear above SettingsModal and return focus to its trigger when dismissed.',
      },
    },
  },
};
