import React, { useEffect, useRef, useState } from 'react';
import { LucideIcon, cn } from '@tryghost/shade/utils';
import { AutomationCard, AutomationCardHeader, CollapsibleCardBody } from './automation-card';
import { useCollapsibleCard } from './use-collapsible-card';
import { AutomationCardMenu } from './automation-card-menu';
import { WaitDurationField } from './wait-duration-field';
import { formatWait } from './format-wait';
import type { NodeContextMenuEntry } from './nodes';

export type EditableWaitData = {
  hours: number;
  onInteract: () => void;
  onValidityChange: (valid: boolean) => void;
  onUpdate: (hours: number) => void;
};

export const EditableWaitCard: React.FC<
  React.PropsWithChildren<{
    wait: EditableWaitData;
    isNew: boolean;
    menuItems: NodeContextMenuEntry[];
  }>
> = ({ wait, isNew, menuItems, children }) => {
  const [valid, setValid] = useState(true);
  const card = useCollapsibleCard({
    held: !valid,
    startExpanded: isNew,
    onInteract: wait.onInteract,
  });
  // SHAPING PROTOTYPE ONLY: the duration is focused and selected whenever the card opens,
  // including as a new step, so editing it always takes one click. A card that starts
  // open for another reason, like an invalid value on load, doesn't take focus.
  const inputRef = useRef<HTMLInputElement>(null);
  const wasCollapsed = useRef(isNew || card.collapsed);
  useEffect(() => {
    const opened = wasCollapsed.current && !card.collapsed;
    wasCollapsed.current = card.collapsed;
    if (!opened) {
      return;
    }
    // A frame later, the body is no longer inert.
    const frame = requestAnimationFrame(() => {
      inputRef.current?.focus({ preventScroll: true });
      inputRef.current?.select();
    });
    return () => cancelAnimationFrame(frame);
  }, [card.collapsed]);
  return (
    <AutomationCard
      aria-label={`Wait: ${formatWait(wait.hours)}`}
      {...card.cardProps}
      className={cn(
        'nodrag nopan w-[400px] text-left',
        card.cardProps.className,
        // The field reserves a line for its error, so an open card needs less padding below.
        !card.collapsed && 'pb-3',
        isNew && 'animate-in duration-250 ease-out fade-in-0 zoom-in-90 motion-reduce:animate-none',
      )}
      gap="none"
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      {children}
      <AutomationCardHeader
        // Hidden while collapsed, to see how the plain rows feel.
        actions={
          !card.collapsed && <AutomationCardMenu label="Wait actions" menuItems={menuItems} />
        }
        icon={<LucideIcon.Clock className="size-4" />}
        iconClassName="p-2.5 text-foreground"
        title={card.title('Wait', `Wait ${formatWait(wait.hours)}`)}
      />
      <CollapsibleCardBody collapsed={card.collapsed}>
        <WaitDurationField
          inputRef={inputRef}
          waitHours={wait.hours}
          inline
          onUpdate={wait.onUpdate}
          onValidityChange={(nextValid) => {
            setValid(nextValid);
            wait.onValidityChange(nextValid);
          }}
        />
      </CollapsibleCardBody>
    </AutomationCard>
  );
};
