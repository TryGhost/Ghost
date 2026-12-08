import EmailIndicatorIcon from '../../../assets/icons/kg-indicator-email.svg?react';
import {CardNodeStory} from '../../../utils/storybook/CardNodeStory';
import {CardWrapper} from '../CardWrapper';
import {EmailCard} from './EmailCard';

const displayOptions = {
    Default: {isSelected: false, isEditing: false},
    Selected: {isSelected: true, isEditing: false},
    Editing: {isSelected: true, isEditing: true}
};

const story = {
    title: 'Primary cards/Email content card',
    component: EmailCard,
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

const Template = ({display, html, ...args}) => {
    return (
        <CardNodeStory node={{type: 'email', html}} {...display}>
    <div className="kg-prose">
                <div className="mx-auto my-8 min-w-[initial] max-w-[740px]">
                    <CardWrapper IndicatorIcon={EmailIndicatorIcon} wrapperStyle='wide' {...display} {...args}>
                        <EmailCard {...display} {...args} />
                    </CardWrapper>
                </div>
            </div>
        </CardNodeStory>
    );
};

export const Default = Template.bind({});
Default.args = {
    display: 'Editing',
    html: `Hey <code>{first_name, "there"}</code>,`
};

