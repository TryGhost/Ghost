import KoenigCardField from '../../KoenigCardField';
import PropTypes from 'prop-types';
import {CardVisibilityMessage} from '../CardVisibilityMessage.jsx';
import {ReadOnlyOverlay} from '../ReadOnlyOverlay';

export function EmailCard({
    isEditing = false
}) {
    return (
        <>
            <CardVisibilityMessage message="Hidden on website" />
            <div className="w-full">
                <KoenigCardField
                    autoFocus={true}
                    name="html"
                    textClassName='kg-email-html whitespace-normal pb-1'
                />

                {!isEditing && <ReadOnlyOverlay />}
            </div>
        </>
    );
}

EmailCard.propTypes = {
    isEditing: PropTypes.bool,
};
