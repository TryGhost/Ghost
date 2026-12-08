import {CardNodeStory} from '../../../utils/storybook/CardNodeStory';
import {CardWrapper} from './../CardWrapper';
import {GalleryCard} from './GalleryCard';

const displayOptions = {
    Default: {isSelected: false, isEditing: false},
    Selected: {isSelected: true, isEditing: false}
};

const story = {
    title: 'Primary cards/Gallery card',
    component: GalleryCard,
    subcomponent: {CardWrapper},
    argTypes: {
        display: {
            options: Object.keys(displayOptions),
            mapping: displayOptions,
            control: {
                type: 'radio',
                labels: {
                    Default: 'Default',
                    Selected: 'Selected'
                },
                defaultValue: displayOptions.Default
            }
        }
    },
    parameters: {
        status: {
            type: 'Functional'
        }
    }
};
export default story;

const Template = ({display, caption, ...args}) => {
    return (
        <CardNodeStory node={{type: 'gallery', caption}} {...display}>
            <div className="kg-prose">
                <div className="mx-auto my-8 w-[1170px] min-w-[initial]">
                        <CardWrapper {...display} {...args}>
                            <GalleryCard {...display} {...args} />
                        </CardWrapper>
                </div>
            </div>
        </CardNodeStory>
    );
};

export const Empty = Template.bind({});
Empty.args = {
    display: 'Selected',
    caption: '',
    filesDropper: {}
};

