import type { EmbedSignupLayout } from '@/settings/utils/generate-embed-code';

export type EmbedSignupPreviewProps = {
  backgroundColor: string;
  html: string;
  style: EmbedSignupLayout;
};

/** The page the preview shows: the embed code on the chosen background, filling the frame. */
export function getEmbedSignupDocument(backgroundColor: string, html: string): string {
  return `
            <html>
                <head>
                    <style>body, html {height: 100%; padding: 0; margin: 0; overflow: hidden; background: ${backgroundColor}; transition: background-color 200ms ease;}</style>
                </head>
                <body>${html}</body>
            </html>
        `;
}
