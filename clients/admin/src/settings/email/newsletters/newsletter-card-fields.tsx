import ColorPickerField from '@/settings/components/color-picker-field';
import IconToggleGroup from '@/settings/components/icon-toggle-group';
import React from 'react';
import { FieldTitle } from '@tryghost/shade/components';
import { Inline } from '@tryghost/shade/primitives';
import { LucideIcon } from '@tryghost/shade/utils';
import type { Newsletter } from '@tryghost/admin-x-framework/api/newsletters';
import type { NewsletterDesign } from './newsletter-design';
import type { NewsletterLayout } from './newsletter-card';

/** A 14px drawing of each layout: lines of text on their own, or inside a card. */
const LayoutIcon: React.FC<{ layout: NewsletterLayout }> = ({ layout }) => (
  <svg
    aria-hidden="true"
    className="size-3.5!"
    fill="none"
    stroke="currentColor"
    strokeLinecap="round"
    strokeWidth={1.25}
    viewBox="0 0 14 14"
  >
    {layout === 'flat' ? (
      [4, 7, 10].map((y) => <line key={y} x1={2} x2={12} y1={y} y2={y} />)
    ) : (
      <>
        <rect height={11} rx={2} width={11} x={1.5} y={1.5} />
        {[5.5, 8.5].map((y) => (
          <line key={y} x1={4.5} x2={9.5} y1={y} y2={y} />
        ))}
      </>
    )}
  </svg>
);

/**
 * Layout (Flat or Card), and the card's colour and corners when Card is picked. Flat hides the
 * card fields but keeps their values, so switching back restores the card.
 */
const NewsletterCardFields: React.FC<{
  design: NewsletterDesign;
  onChange: (fields: Partial<Newsletter>) => void;
}> = ({ design, onChange }) => (
  <>
    <Inline className="w-full" gap="sm" justify="between">
      <FieldTitle>Layout</FieldTitle>
      <IconToggleGroup
        label="Layout"
        options={[
          { value: 'flat', label: 'Flat', icon: <LayoutIcon layout="flat" /> },
          { value: 'card', label: 'Card', icon: <LayoutIcon layout="card" /> },
        ]}
        value={design.layout}
        onValueChange={(layout) => onChange({ layout })}
      />
    </Inline>
    {design.layout === 'card' && (
      <>
        <ColorPickerField
          direction="rtl"
          eyedropper={true}
          swatches={[
            {
              value: null,
              title: 'White',
              hex: '#ffffff',
            },
          ]}
          title="Card color"
          value={design.cardColor}
          onChange={(color) => onChange({ card_color: color })}
        />
        <Inline className="w-full" gap="sm" justify="between">
          <FieldTitle>Card corners</FieldTitle>
          <IconToggleGroup
            label="Card corners"
            options={[
              {
                value: 'square',
                label: 'Squared',
                icon: <LucideIcon.Square className="size-3.5!" />,
              },
              {
                value: 'rounded',
                label: 'Rounded',
                icon: <LucideIcon.Squircle className="size-3.5!" />,
              },
            ]}
            value={design.cardCorners}
            onValueChange={(cardCorners) => onChange({ card_corners: cardCorners })}
          />
        </Inline>
      </>
    )}
  </>
);

export default NewsletterCardFields;
