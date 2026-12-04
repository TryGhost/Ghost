import React, { useCallback, useEffect, useState } from 'react';

import { Sidebar, SidebarContent } from '@tryghost/shade/components';
import { Stack } from '@tryghost/shade/primitives';
import { cn } from '@tryghost/shade/utils';

import { SidebarScrollFade } from './sidebar-scroll-fade';

/** The scroller of the Settings navigation, which renders into `slot` once Settings has loaded. */
function useSettingsScroller(slot: HTMLElement | null) {
  const [scroller, setScroller] = useState<HTMLElement | null>(null);

  useEffect(() => {
    if (!slot) {
      return;
    }

    const find = () => setScroller(slot.querySelector<HTMLElement>('#settings-sidebar-scroller'));
    const slotObserver = new MutationObserver(find);

    find();
    slotObserver.observe(slot, { childList: true, subtree: true });
    return () => slotObserver.disconnect();
  }, [slot]);

  return scroller;
}

interface SettingsSidebarProps extends React.ComponentProps<typeof Sidebar> {
  slotRef: (element: HTMLDivElement | null) => void;
}

const SettingsSidebar = React.forwardRef<HTMLDivElement, SettingsSidebarProps>(
  function SettingsSidebar({ className, slotRef, ...props }, ref) {
    const [slot, setSlot] = useState<HTMLDivElement | null>(null);
    const scroller = useSettingsScroller(slot);
    const handleSlotRef = useCallback(
      (element: HTMLDivElement | null) => {
        setSlot(element);
        slotRef(element);
      },
      [slotRef],
    );

    return (
      <Sidebar
        ref={ref}
        className={cn('[&_[data-sidebar=sidebar]]:overflow-hidden', className)}
        data-testid="admin-sidebar"
        {...props}
      >
        <SidebarContent className="relative overflow-hidden pt-5 pb-0">
          <Stack ref={handleSlotRef} className="min-h-0 flex-1" gap="none" />
          <SidebarScrollFade scroller={scroller} />
        </SidebarContent>
      </Sidebar>
    );
  },
);

export default SettingsSidebar;
