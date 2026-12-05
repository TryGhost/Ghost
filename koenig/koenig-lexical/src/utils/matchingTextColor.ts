import {Color, textColorForBackgroundColor} from '@tryghost/color-utils';
import {FastAverageColor} from 'fast-average-color';
import {getAccentColor} from './getAccentColor';

/**
 * The text colour, black or white, that reads best over a background colour.
 * `accent` stands for the site's accent colour, and a transparent background
 * gets no text colour.
 */
export function matchingTextColor(backgroundColor: string): string {
    if (backgroundColor === 'transparent') {
        return '';
    }
    const hex = backgroundColor === 'accent' ? getAccentColor() : backgroundColor;
    return textColorForBackgroundColor(hex.trim()).hex();
}

/**
 * The text colour that reads best over an image, from the image's average
 * colour. The page shows white through a transparent image, so the average is
 * laid over white.
 */
export async function matchingTextColorForImage(src: string): Promise<string> {
    const {value: [r, g, b, a]} = await new FastAverageColor().getColorAsync(src, {defaultColor: [255, 255, 255, 255]});
    const opacity = a / 255;
    const overWhite = (channel: number) => channel * opacity + 255 * (1 - opacity);

    return matchingTextColor(Color({r: overWhite(r), g: overWhite(g), b: overWhite(b)}).hex());
}
