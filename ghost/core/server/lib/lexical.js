const path = require('path');
const errors = require('@tryghost/errors');
const urlUtils = require('../../shared/url-utils').default;
const config = require('../../shared/config');
const labs = require('../../shared/labs');
const settingsCache = require('../../shared/settings-cache');
const adapterManager = require('../services/adapter-manager').default;

let urlTransformMap;
let postsService;
let serializePosts;

// Koenig's server packages come in two copies while the Lexical upgrade rolls
// out: the workspace packages on the current Lexical, and the copies published
// before the upgrade, bundled with Lexical 0.13.1 by @tryghost/kg-lexical-legacy.
// The `lexicalUpgrade` flag picks one per call, so the remote flag manifest can
// switch a site without a restart.
const KITS = {
  current: {
    loadNodes: () => require('@tryghost/kg-default-nodes').DEFAULT_NODES,
    loadRenderer: () => require('@tryghost/kg-lexical-html-renderer').LexicalHTMLRenderer,
    loadHtmlToLexical: () => require('@tryghost/kg-html-to-lexical').htmlToLexical,
  },
  legacy: {
    loadNodes: () => require('@tryghost/kg-lexical-legacy').DEFAULT_NODES,
    loadRenderer: () => require('@tryghost/kg-lexical-legacy').LexicalHTMLRenderer,
    loadHtmlToLexical: () => require('@tryghost/kg-lexical-legacy').htmlToLexical,
  },
};

const loadedKits = {};

function getKit() {
  const name = labs.isSet('lexicalUpgrade') ? 'current' : 'legacy';

  if (!loadedKits[name]) {
    loadedKits[name] = { ...KITS[name], nodes: KITS[name].loadNodes() };
  }

  return loadedKits[name];
}

function createLexicalHtmlRenderer(onError) {
  const kit = getKit();
  const LexicalHTMLRenderer = kit.loadRenderer();
  return new LexicalHTMLRenderer({
    nodes: kit.nodes,
    onError,
  });
}

function buildRenderOptions(userOptions) {
  if (!postsService) {
    const getPostServiceInstance = require('../services/posts/posts-service-instance');
    postsService = getPostServiceInstance();
  }
  if (!serializePosts) {
    serializePosts = require('../api/endpoints/utils/serializers/output/posts').all;
  }

  return Object.assign(
    {
      siteUuid: settingsCache.get('site_uuid'),
      siteUrl: config.get('url'),
      imageBaseUrl: config.get('urls:image') || '',
      imageOptimization: config.get('imageOptimization'),
      canTransformImage(storagePath) {
        const imageTransform = require('@tryghost/image-transform');
        const { ext } = path.parse(storagePath);

        // NOTE: the "saveRaw" check is smelly
        return (
          imageTransform.canTransformFiles() &&
          imageTransform.shouldResizeFileExtension(ext) &&
          typeof adapterManager.getAdapter('storage:images').saveRaw === 'function'
        );
      },
      canTransformImageToFormat(format) {
        const imageTransform = require('@tryghost/image-transform');

        return imageTransform.canTransformFiles() && imageTransform.canTransformToFormat(format);
      },
      feature: {
        emailUniqueid: labs.isSet('emailUniqueid'),
        pictureImageFormats: labs.isSet('pictureImageFormats'),
      },
    },
    userOptions,
  );
}

module.exports = {
  get blankDocument() {
    return {
      root: {
        children: [
          {
            children: [],
            direction: null,
            format: '',
            indent: 0,
            type: 'paragraph',
            version: 1,
          },
        ],
        direction: null,
        format: '',
        indent: 0,
        type: 'root',
        version: 1,
      },
    };
  },

  get lexicalHtmlRenderer() {
    const kit = getKit();
    if (!kit.renderer) {
      kit.renderer = createLexicalHtmlRenderer();
    }

    return kit.renderer;
  },

  async render(lexical, userOptions = {}) {
    const options = buildRenderOptions(userOptions);
    return await this.lexicalHtmlRenderer.render(lexical, options);
  },

  async validate(lexical, userOptions = {}) {
    try {
      const lexicalValidationRenderer = createLexicalHtmlRenderer((error) => {
        throw error;
      });

      // The validation renderer rethrows parser errors so this method can
      // convert every malformed document into a boolean result.
      const options = buildRenderOptions(userOptions);
      await lexicalValidationRenderer.render(lexical, options);
      return true;
    } catch {
      return false;
    }
  },

  get nodes() {
    return getKit().nodes;
  },

  // Cards whose web and email visibility this server renders, taken from the
  // nodes that store visibility. Admin deploys ahead of the server on
  // Ghost(Pro), so the editor only offers visibility settings for these.
  get cardVisibilityNodeTypes() {
    const kit = getKit();
    if (!kit.cardVisibilityNodeTypes) {
      kit.cardVisibilityNodeTypes = kit.nodes
        .filter((node) => typeof node?.getType === 'function' && node.prototype?.hasVisibility?.())
        .map((node) => node.getType())
        .sort();
    }

    return kit.cardVisibilityNodeTypes;
  },

  get urlTransformMap() {
    if (!urlTransformMap) {
      urlTransformMap = {
        absoluteToRelative: {
          url: urlUtils.absoluteToRelative.bind(urlUtils),
          html: urlUtils.htmlAbsoluteToRelative.bind(urlUtils),
          markdown: urlUtils.markdownAbsoluteToRelative.bind(urlUtils),
        },
        relativeToAbsolute: {
          url: urlUtils.relativeToAbsolute.bind(urlUtils),
          html: urlUtils.htmlRelativeToAbsolute.bind(urlUtils),
          markdown: urlUtils.markdownRelativeToAbsolute.bind(urlUtils),
        },
        toTransformReady: {
          url: urlUtils.toTransformReady.bind(urlUtils),
          html: urlUtils.htmlToTransformReady.bind(urlUtils),
          markdown: urlUtils.markdownToTransformReady.bind(urlUtils),
        },
      };
    }

    return urlTransformMap;
  },

  get htmlToLexicalConverter() {
    try {
      if (process.env.CI) {
        console.time('require @tryghost/kg-html-to-lexical'); // eslint-disable-line no-console
      }

      const htmlToLexical = getKit().loadHtmlToLexical();

      if (process.env.CI) {
        console.timeEnd('require @tryghost/kg-html-to-lexical'); // eslint-disable-line no-console
      }

      return htmlToLexical;
    } catch (err) {
      throw new errors.InternalServerError({
        message: 'Unable to convert from source HTML to Lexical',
        context: 'The html-to-lexical package was not installed',
        help: 'Please review any errors from the install process by checking the Ghost logs',
        code: 'HTML_TO_LEXICAL_INSTALLATION',
        err,
      });
    }
  },
};
