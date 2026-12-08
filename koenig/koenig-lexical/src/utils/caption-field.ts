import type {CardFieldDefinition} from './card-fields';
import type {CardFieldDefinition as StoredCardField} from '@tryghost/kg-card-fields';

// The definition of a card's caption, for withCardFields, from what the card
// stores in it: Enter leaves the caption for a new paragraph after the card,
// and the caption can be edited whenever its card shows it.
export function captionField(stored: StoredCardField): CardFieldDefinition {
    return {...stored, enter: 'leaveCard', caption: true};
}
