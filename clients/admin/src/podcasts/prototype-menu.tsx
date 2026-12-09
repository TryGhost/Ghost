// THROWAWAY PROTOTYPE: the corner menu that switches between podcast concepts.
// Modelled on the lane switcher in the automations prototype.
import { useState } from 'react';
import { useLocation, useNavigate } from '@tryghost/admin-x-framework';
import {
  Button,
  Field,
  FieldLabel,
  Popover,
  PopoverContent,
  PopoverTrigger,
  RadioGroup,
  RadioGroupItem,
} from '@tryghost/shade/components';
import { Stack, Text } from '@tryghost/shade/primitives';
import { LucideIcon, cn } from '@tryghost/shade/utils';
import { CONCEPTS, type Concept, setConcept, useConcept } from './store';

export function PrototypeMenu() {
  const [open, setOpen] = useState(false);
  const concept = useConcept();
  const navigate = useNavigate();
  const location = useLocation();

  const choose = (next: Concept) => {
    if (next === concept) {
      return;
    }
    setConcept(next);
    // A podcasts page belongs to one concept, so it follows the switch. Any other
    // screen, the editor included, stays where it is.
    if (CONCEPTS.some((entry) => location.pathname.startsWith(entry.home))) {
      void navigate(CONCEPTS.find((entry) => entry.id === next)?.home ?? CONCEPTS[0].home);
    }
  };

  return (
    // The hot corner: the button stays out of sight until the pointer is over
    // this square, it has keyboard focus, or its panel is open.
    <div className="group/proto fixed right-0 bottom-0 z-50 flex size-16 items-end justify-end p-4">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            aria-label="Prototype menu"
            className={cn(
              'text-muted-foreground opacity-0 transition-opacity group-hover/proto:opacity-100 focus-visible:opacity-100 motion-reduce:transition-none',
              open && 'bg-muted opacity-100',
            )}
            size="icon"
            type="button"
            variant="ghost"
          >
            <LucideIcon.FlaskConical strokeWidth={2} />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-80" side="top">
          <Stack gap="lg">
            <Text size="md" weight="semibold">
              Podcasts prototype
            </Text>
            <RadioGroup
              aria-label="Concept"
              value={concept}
              onValueChange={(next) => choose(next as Concept)}
            >
              {CONCEPTS.map((entry) => (
                <Field key={entry.id} orientation="horizontal">
                  <RadioGroupItem id={`podcast-concept-${entry.id}`} value={entry.id} />
                  <FieldLabel htmlFor={`podcast-concept-${entry.id}`}>
                    <Stack gap="none">
                      <span>{entry.label}</span>
                      <Text size="sm" tone="secondary">
                        {entry.description}
                      </Text>
                    </Stack>
                  </FieldLabel>
                </Field>
              ))}
            </RadioGroup>
          </Stack>
        </PopoverContent>
      </Popover>
    </div>
  );
}
