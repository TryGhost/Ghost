import {ToolbarMenu} from './ToolbarMenu';
import {ToolbarMenuItem} from './ToolbarMenu';
import {ToolbarMenuSeparator} from './ToolbarMenu';
import type {Meta, StoryFn} from '@storybook/react-vite';
import type {ToolbarMenuItemProps} from './ToolbarMenu';

import {Add} from './ToolbarMenuItem.stories';
import {Bold} from './ToolbarMenuItem.stories';
import {Edit} from './ToolbarMenuItem.stories';
import {HeadingThree} from './ToolbarMenuItem.stories';
import {HeadingTwo} from './ToolbarMenuItem.stories';
import {ImgFull} from './ToolbarMenuItem.stories';
import {ImgRegular} from './ToolbarMenuItem.stories';
import {ImgReplace} from './ToolbarMenuItem.stories';
import {ImgWide} from './ToolbarMenuItem.stories';
import {Italic} from './ToolbarMenuItem.stories';
import {Link} from './ToolbarMenuItem.stories';
import {Quote} from './ToolbarMenuItem.stories';
import {Snippet} from './ToolbarMenuItem.stories';

const story: Meta<typeof ToolbarMenu> = {
    title: 'Toolbar/Toolbar',
    component: ToolbarMenu,
    subcomponents: {ToolbarMenuSeparator},
    parameters: {
        status: {
            type: 'functional'
        }
    }
};
export default story;

function item(Story: StoryFn<typeof ToolbarMenuItem>, key: string) {
    return <Story key={key} {...(Story.args as ToolbarMenuItemProps)} />;
}

const Template: StoryFn<typeof ToolbarMenu> = (args) => {
    return (
        <div className="flex">
            <ToolbarMenu {...args} />
        </div>
    );
};

export const Text: StoryFn<typeof ToolbarMenu> = Template.bind({});
Text.args = {
    children: [
        item(Bold, 'bold'),
        item(Italic, 'italic'),
        item(HeadingTwo, 'heading-two'),
        item(HeadingThree, 'heading-three'),
        <ToolbarMenuSeparator key='sep-1' />,
        item(Quote, 'quote'),
        item(Link, 'link'),
        <ToolbarMenuSeparator key='sep-2' />,
        item(Snippet, 'snippet')
    ]
};

export const Image: StoryFn<typeof ToolbarMenu> = Template.bind({});
Image.args = {
    children: [
        item(ImgRegular, 'img-regular'),
        item(ImgWide, 'img-wide'),
        item(ImgFull, 'img-full'),
        <ToolbarMenuSeparator key='sep-1' />,
        item(Link, 'link'),
        item(ImgReplace, 'img-replace'),
        <ToolbarMenuSeparator key='sep-2' />,
        item(Snippet, 'snippet')
    ]
};

export const Gallery: StoryFn<typeof ToolbarMenu> = Template.bind({});
Gallery.args = {
    children: [
        item(Add, 'add'),
        <ToolbarMenuSeparator key='sep-1' />,
        item(Snippet, 'snippet')
    ]
};

export const EditableCards: StoryFn<typeof ToolbarMenu> = Template.bind({});
EditableCards.args = {
    children: [
        item(Edit, 'edit'),
        <ToolbarMenuSeparator key='sep-1' />,
        item(Snippet, 'snippet')
    ]
};

export const NonEditableCards: StoryFn<typeof ToolbarMenu> = Template.bind({});
NonEditableCards.args = {
    children: [
        item(Snippet, 'snippet')
    ]
};
