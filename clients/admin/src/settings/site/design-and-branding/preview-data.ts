import {
  type CustomThemeSetting,
  hiddenCustomThemeSettingValue,
} from '@tryghost/admin-x-framework/api/custom-theme-settings';
import { isCustomThemeSettingVisible } from '@/settings/utils/is-custom-theme-settings-visible';

// The design settings a theme preview asks the site to apply, shared by both previews

export type GlobalSettings = {
  description: string;
  accentColor: string;
  icon: string;
  logo: string;
  coverImage: string;
  themeSettings?: Array<CustomThemeSetting & { dirty?: boolean }>;
  bodyFont: string;
  headingFont: string;
};

export interface ThemePreviewProps {
  settings: GlobalSettings;
  url: string;
  // Hidden previews stay mounted and laid out, so revealing one needs no reflow.
  isVisible?: boolean;
  /**
   * Shrinks the page to fit more of it in (the Design modal's preview pane).
   * Off, it renders at the size it would on the site, e.g. in place of it.
   */
  scaled?: boolean;
  /**
   * Makes the preview browsable: clicking one of the site's links asks for
   * that page (to preview in turn). Without it, the preview ignores the pointer.
   */
  onNavigate?: (url: string) => void;
}

/** The settings as the site's preview request takes them, or nothing while theme settings load. */
export function getPreviewData({
  description,
  accentColor,
  icon,
  logo,
  coverImage,
  themeSettings,
  bodyFont,
  headingFont,
}: {
  description: string;
  accentColor: string;
  icon: string;
  logo: string;
  coverImage: string;
  themeSettings?: Array<CustomThemeSetting & { dirty?: boolean }>;
  bodyFont: string;
  headingFont: string;
}) {
  // Don't render twice while theme settings are loading
  if (!themeSettings) {
    return;
  }
  const themeSettingsKeyValueObj = themeSettings.reduce(
    (obj, { key, value }) => ({ ...obj, [key]: value }),
    {},
  );

  const params = new URLSearchParams();
  params.append('c', accentColor);
  params.append('d', description);
  params.append('icon', icon);
  params.append('logo', logo);
  params.append('cover', coverImage);
  params.append('bf', bodyFont);
  params.append('hf', headingFont);
  const custom: {
    [key: string]: string | typeof hiddenCustomThemeSettingValue;
  } = {};
  themeSettings.forEach((setting) => {
    custom[setting.key] = isCustomThemeSettingVisible(setting, themeSettingsKeyValueObj)
      ? (setting.value as string)
      : hiddenCustomThemeSettingValue;
  });
  params.append('custom', JSON.stringify(custom));

  return params.toString();
}
