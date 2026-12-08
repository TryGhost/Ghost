import { useCallback, useRef, useState } from 'react';
import { cleanBasicHtml } from '@tryghost/kg-clean-basic-html';
import type { EditorRecord } from './projection';

export interface FeatureImagePatch {
  feature_image?: string | null;
  feature_image_alt?: string | null;
  feature_image_caption?: string | null;
}

/** The session calls and values the feature image needs; the rest of the handle is irrelevant to it. */
export interface FeatureImagePort {
  /** The alt text and caption the session holds, which a read or a save may move. */
  featureImageAlt: string | null;
  featureImageCaption: string | null;
  /** The session's current epoch; the binding pins it as `contentKey` moves. */
  documentEpoch: () => number;
  /** False when the patch was dropped: a superseded epoch, or a restore is saving. */
  patchFeatureImage: (patch: FeatureImagePatch, epoch?: number) => boolean;
  commitField: () => void;
}

export interface FeatureImageBinding {
  featureImage: string | null;
  featureImageAlt: string | null;
  /** Wrapped in a paragraph, the shape the caption editor loads. */
  featureImageCaption: string | null;
  /** Moves when the caption editor has to load a caption the writer did not type. */
  featureImageCaptionKey: number;
  onFeatureImageChange: (url: string) => void;
  onFeatureImageClear: () => void;
  onFeatureImageAltChange: (alt: string) => void;
  onFeatureImageCaptionChange: (html: string) => void;
  onFeatureImageCaptionFocus: () => void;
  onFeatureImageCaptionBlur: () => void;
}

/** The stored caption is the paragraph's inner content, not the paragraph. */
export function cleanCaptionHtml(html: string | null | undefined): string {
  return cleanBasicHtml(html ?? '', { firstChildInnerContent: true });
}

// The style attribute is read as written, not through the CSSOM: browsers
// expand `white-space` into longhands, so a property count cannot identify it.
function isLexicalPlainTextSpan(element: Element): boolean {
  if (element.tagName !== 'SPAN' || element.attributes.length !== 1) {
    return false;
  }

  const declarations = (element.getAttribute('style') ?? '')
    .split(';')
    .map((declaration) => declaration.trim())
    .filter(Boolean);

  return declarations.length === 1 && /^white-space\s*:\s*pre-wrap$/i.test(declarations[0]);
}

/** The caption editor parses a document, so a bare fragment needs its paragraph back. */
export function withCaptionParagraph(html: string | null | undefined): string | null {
  if (!html) {
    return null;
  }

  const doc = new DOMParser().parseFromString(html, 'text/html');
  return doc.body.firstElementChild?.tagName === 'P' ? html : `<p>${html}</p>`;
}

/**
 * One comparable form for a caption in either shape. Both sides are wrapped
 * back into a paragraph first, so `firstChildInnerContent` unwraps that
 * paragraph rather than a caption's own leading element, and Lexical's
 * load-time `white-space: pre-wrap` spans are ignored.
 */
export function normalizeCaptionHtml(html: string | null | undefined): string {
  const cleaned = cleanCaptionHtml(withCaptionParagraph(html));
  const doc = new DOMParser().parseFromString(cleaned, 'text/html');

  doc.body.querySelectorAll('span').forEach((element) => {
    if (isLexicalPlainTextSpan(element)) {
      element.replaceWith(...element.childNodes);
    }
  });

  return doc.body.innerHTML.trim();
}

/**
 * Feature image, alt text and caption as the editor holds them. Setting,
 * clearing and alt edits commit immediately; the caption commits on blur. Each
 * commit enters the save engine, which retains work until it can be saved. The
 * alt text and caption follow what the session holds, another writer's included.
 */
export function useFeatureImageBinding(
  port: FeatureImagePort,
  record?: EditorRecord,
  /** Moves when the document is replaced from the server; re-reads the record. */
  contentKey: number = 0,
): FeatureImageBinding {
  const session = useRef(port);
  session.current = port;

  const [featureImage, setFeatureImage] = useState(record?.feature_image ?? null);
  // What the caption editor shows: it reads its HTML only when it mounts.
  const [caption, setCaption] = useState(record?.feature_image_caption ?? null);
  const [captionKey, setCaptionKey] = useState(0);
  const [captionFocused, setCaptionFocused] = useState(false);
  // Read as `contentKey` moves, as the session hook does, so the replaced surface's
  // uploads and caption edits are dropped.
  const [loaded, setLoaded] = useState(() => ({ key: contentKey, epoch: port.documentEpoch() }));
  const { epoch } = loaded;
  const captionRef = useRef(caption);
  captionRef.current = caption;

  if (loaded.key !== contentKey) {
    // A replaced document starts the caption editor over, as it does the body.
    setLoaded({ key: contentKey, epoch: port.documentEpoch() });
    setFeatureImage(record?.feature_image ?? null);
    setCaption(record?.feature_image_caption ?? null);
    setCaptionKey((key) => key + 1);
    setCaptionFocused(false);
  } else if (!captionFocused && port.featureImageCaption !== caption) {
    // Reloading under the writer's cursor would drop it, so a focused caption
    // catches up with one the session adopted once it blurs.
    if (normalizeCaptionHtml(port.featureImageCaption) !== normalizeCaptionHtml(caption)) {
      setCaptionKey((key) => key + 1);
    }
    setCaption(port.featureImageCaption);
  }

  const onFeatureImageChange = useCallback(
    (url: string) => {
      if (!session.current.patchFeatureImage({ feature_image: url }, epoch)) {
        return;
      }
      setFeatureImage(url);
      session.current.commitField();
    },
    [epoch],
  );

  const onFeatureImageClear = useCallback(() => {
    const cleared = session.current.patchFeatureImage(
      { feature_image: null, feature_image_alt: null, feature_image_caption: null },
      epoch,
    );
    if (!cleared) {
      return;
    }
    setFeatureImage(null);
    setCaption(null);
    session.current.commitField();
  }, [epoch]);

  const onFeatureImageAltChange = useCallback(
    (alt: string) => {
      if (session.current.patchFeatureImage({ feature_image_alt: alt }, epoch)) {
        session.current.commitField();
      }
    },
    [epoch],
  );

  const onFeatureImageCaptionChange = useCallback(
    (html: string) => {
      const cleaned = cleanCaptionHtml(html);
      if (normalizeCaptionHtml(cleaned) === normalizeCaptionHtml(captionRef.current)) {
        return;
      }
      if (session.current.patchFeatureImage({ feature_image_caption: cleaned }, epoch)) {
        setCaption(cleaned);
      }
    },
    [epoch],
  );

  const onFeatureImageCaptionFocus = useCallback(() => setCaptionFocused(true), []);

  const onFeatureImageCaptionBlur = useCallback(() => {
    setCaptionFocused(false);
    session.current.commitField();
  }, []);

  return {
    featureImage,
    featureImageAlt: port.featureImageAlt,
    featureImageCaption: withCaptionParagraph(caption),
    featureImageCaptionKey: captionKey,
    onFeatureImageChange,
    onFeatureImageClear,
    onFeatureImageAltChange,
    onFeatureImageCaptionChange,
    onFeatureImageCaptionFocus,
    onFeatureImageCaptionBlur,
  };
}
