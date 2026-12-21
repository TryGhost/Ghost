import {CalloutCard} from './CalloutCard';
import {CardNodeStory} from '../../../utils/storybook/CardNodeStory';
import {CardWrapper} from './../CardWrapper';

const displayOptions = {
    Default: {isSelected: false, isEditing: false},
    Selected: {isSelected: true, isEditing: false},
    Editing: {isSelected: true, isEditing: true}
};

const story = {
    title: 'Primary cards/Callout card',
    component: CalloutCard,
    subcomponent: {CardWrapper},
    argTypes: {
        display: {
            options: Object.keys(displayOptions),
            mapping: displayOptions,
            control: {
                type: 'radio',
                labels: {
                    Default: 'Default',
                    Selected: 'Selected',
                    Editing: 'Editing'
                },
                defaultValue: displayOptions.Default
            }
        }
    },
    parameters: {
        status: {
            type: 'uiReady'
        }
    }
};
export default story;

const Template = ({display, value, ...args}) => {
    return (
        <CardNodeStory node={{type: 'callout', calloutText: value}} {...display}>
            <div className="kg-prose">
                <div className="mx-auto my-8 min-w-[initial] max-w-[740px]">
                    <CardWrapper {...display} {...args}>
                        <CalloutCard {...display} {...args} />
                    </CardWrapper>
                </div>
            </div>
        </CardNodeStory>
    );
};

export const Empty = Template.bind({});
Empty.args = {
    display: 'Editing',
    value: '',
    placeholder: 'Callout text...',
    emoji: true,
    color: 'grey',
    setShowEmojiPicker: () => {}
};

export const Populated = Template.bind({});
Populated.args = {
    display: 'Editing',
    value: 'Something to pay attention to.',
    placeholder: 'Callout text...',
    emoji: true,
    color: 'grey',
    setShowEmojiPicker: () => {}
};

