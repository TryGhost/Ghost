/* String Column Sizes Information
 * (From: https://github.com/TryGhost/Ghost/pull/7932)
 * New/Updated column maxlengths should meet these guidlines
 *
 * Small strings = length 50
 * Medium strings = length 191
 * Large strings = length 2000 (use soft limits via validation for 191-2000)
 * Text = length 65535 (64 KiB)
 * Long text = length 1,000,000,000
 */
import { slugPattern } from '../../lib/slug';
import { sortableBy } from './lib/sortable';
import type { TableDefinition } from './types';

// Declared `as const`, below, so every value keeps its literal type, such as a column's type,
// whether it is nullable and the values its `isIn` lists. Types can then be derived from the
// definitions.
const schema = {
  newsletters: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    uuid: {
      type: 'string',
      maxlength: 36,
      nullable: false,
      unique: true,
      validations: { isUUID: true },
    },
    name: { type: 'string', maxlength: 191, nullable: false, unique: true },
    description: { type: 'string', maxlength: 2000, nullable: true },
    feedback_enabled: { type: 'boolean', nullable: false, defaultTo: false },
    slug: { type: 'string', maxlength: 191, nullable: false, unique: true },
    sender_name: { type: 'string', maxlength: 191, nullable: true },
    sender_email: { type: 'string', maxlength: 191, nullable: true },
    sender_reply_to: { type: 'string', maxlength: 191, nullable: false, defaultTo: 'newsletter' },
    status: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      defaultTo: 'active',
      validations: { isIn: [['active', 'archived']] },
    },
    visibility: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      defaultTo: 'members',
    },
    subscribe_on_signup: { type: 'boolean', nullable: false, defaultTo: true },
    sort_order: { type: 'integer', nullable: false, unsigned: true, defaultTo: 0 },
    header_image: { type: 'string', maxlength: 2000, nullable: true },
    show_header_icon: { type: 'boolean', nullable: false, defaultTo: true },
    show_header_title: { type: 'boolean', nullable: false, defaultTo: true },
    show_excerpt: { type: 'boolean', nullable: false, defaultTo: false },
    title_font_category: {
      type: 'string',
      maxlength: 191,
      nullable: false,
      defaultTo: 'sans_serif',
      validations: { isIn: [['serif', 'sans_serif']] },
    },
    title_alignment: {
      type: 'string',
      maxlength: 191,
      nullable: false,
      defaultTo: 'center',
      validations: { isIn: [['center', 'left']] },
    },
    show_feature_image: { type: 'boolean', nullable: false, defaultTo: true },
    body_font_category: {
      type: 'string',
      maxlength: 191,
      nullable: false,
      defaultTo: 'sans_serif',
      validations: { isIn: [['serif', 'sans_serif']] },
    },
    footer_content: { type: 'text', maxlength: 1000000000, nullable: true },
    show_badge: { type: 'boolean', nullable: false, defaultTo: true },
    show_header_name: { type: 'boolean', nullable: false, defaultTo: true },
    show_post_title_section: { type: 'boolean', nullable: false, defaultTo: true },
    show_comment_cta: { type: 'boolean', nullable: false, defaultTo: true },
    show_subscription_details: { type: 'boolean', nullable: false, defaultTo: false },
    show_latest_posts: { type: 'boolean', nullable: false, defaultTo: false },
    show_share_button: { type: 'boolean', nullable: false, defaultTo: false },
    background_color: { type: 'string', maxlength: 50, nullable: false, defaultTo: 'light' },
    post_title_color: { type: 'string', maxlength: 50, nullable: true },
    created_at: { type: 'dateTime', nullable: false },
    updated_at: { type: 'dateTime', nullable: true },
    button_corners: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      defaultTo: 'rounded',
      validations: { isIn: [['square', 'rounded', 'pill']] },
    },
    button_style: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      defaultTo: 'fill',
      validations: { isIn: [['fill', 'outline']] },
    },
    title_font_weight: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      defaultTo: 'bold',
      validations: { isIn: [['normal', 'medium', 'semibold', 'bold']] },
    },
    link_style: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      defaultTo: 'underline',
      validations: { isIn: [['underline', 'regular', 'bold']] },
    },
    image_corners: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      defaultTo: 'square',
      validations: { isIn: [['square', 'rounded']] },
    },
    header_background_color: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      defaultTo: 'transparent',
    },
    section_title_color: { type: 'string', maxlength: 50, nullable: true },
    divider_color: { type: 'string', maxlength: 50, nullable: true },
    button_color: { type: 'string', maxlength: 50, nullable: true, defaultTo: 'accent' },
    link_color: { type: 'string', maxlength: 50, nullable: true, defaultTo: 'accent' },
  },
  posts: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    uuid: {
      type: 'string',
      maxlength: 36,
      nullable: false,
      index: true,
      validations: { isUUID: true },
    },
    title: {
      type: 'string',
      maxlength: 2000,
      nullable: false,
      validations: { isLength: { max: 255 } },
    },
    slug: { type: 'string', maxlength: 191, nullable: false },
    mobiledoc: { type: 'text', maxlength: 1000000000, fieldtype: 'long', nullable: true },
    lexical: { type: 'text', maxlength: 1000000000, fieldtype: 'long', nullable: true },
    html: { type: 'text', maxlength: 1000000000, fieldtype: 'long', nullable: true },
    comment_id: { type: 'string', maxlength: 50, nullable: true },
    plaintext: { type: 'text', maxlength: 1000000000, fieldtype: 'long', nullable: true },
    feature_image: { type: 'string', maxlength: 2000, nullable: true },
    featured: { type: 'boolean', nullable: false, defaultTo: false },
    type: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      defaultTo: 'post',
      validations: { isIn: [['post', 'page']] },
    },
    status: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      defaultTo: 'draft',
      validations: { isIn: [['published', 'draft', 'scheduled', 'sent']] },
    },
    // NOTE: unused at the moment and reserved for future features
    locale: { type: 'string', maxlength: 6, nullable: true },
    visibility: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      defaultTo: 'public',
    },
    email_recipient_filter: {
      type: 'text',
      maxlength: 1000000000,
      nullable: false,
    },
    created_at: { type: 'dateTime', nullable: false },
    updated_at: { type: 'dateTime', nullable: true, index: true },
    published_at: { type: 'dateTime', nullable: true, index: true },
    published_by: { type: 'string', maxlength: 24, nullable: true },
    custom_excerpt: {
      type: 'string',
      maxlength: 2000,
      nullable: true,
      validations: { isLength: { max: 300 } },
    },
    auto_excerpt: {
      type: 'string',
      maxlength: 500,
      nullable: true,
    },
    reading_time: { type: 'integer', unsigned: true, nullable: true },
    codeinjection_head: { type: 'text', maxlength: 65535, nullable: true },
    codeinjection_foot: { type: 'text', maxlength: 65535, nullable: true },
    custom_template: { type: 'string', maxlength: 100, nullable: true },
    canonical_url: { type: 'text', maxlength: 2000, nullable: true },
    newsletter_id: { type: 'string', maxlength: 24, nullable: true, references: 'newsletters.id' },
    show_title_and_feature_image: { type: 'boolean', nullable: false, defaultTo: true },
    '@@INDEXES@@': [['type', 'status', 'updated_at']],
    '@@UNIQUE_CONSTRAINTS@@': [['slug', 'type']],
  },
  // Throwaway spike: posts as a second resource with metafields, shaped like the members tables
  // minus what only members have (a per-field member level and port bindings).
  posts_metafields: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    namespace: { type: 'string', maxlength: 191, nullable: false, pattern: '^[a-z0-9_]+$' },
    key: { type: 'string', maxlength: 191, nullable: false, pattern: '^[a-z0-9_]+$' },
    name: { type: 'string', maxlength: 191, nullable: false },
    type: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      validations: {
        isIn: [['short_text', 'long_text', 'list', 'address', 'phone']],
      },
    },
    settings: { type: 'text', maxlength: 16777215, fieldtype: 'medium', nullable: true },
    status: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      defaultTo: 'active',
      validations: { isIn: [['active', 'archived']] },
    },
    sort_order: { type: 'integer', nullable: false, unsigned: true, defaultTo: 0 },
    created_at: { type: 'dateTime', nullable: false },
    updated_at: { type: 'dateTime', nullable: true },
    '@@UNIQUE_CONSTRAINTS@@': [
      ['namespace', 'key'],
      ['namespace', 'name'],
    ],
  },
  posts_metafield_values: {
    metafield_namespace: { type: 'string', maxlength: 191, nullable: false },
    metafield_key: { type: 'string', maxlength: 191, nullable: false },
    post_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      references: 'posts.id',
      cascadeDelete: true,
    },
    path: { type: 'string', maxlength: 191, nullable: false, defaultTo: '' },
    value_text: { type: 'text', maxlength: 65535, nullable: false },
    written_by_type: { type: 'string', maxlength: 50, nullable: false },
    written_by_id: { type: 'string', maxlength: 24, nullable: true },
    created_at: { type: 'dateTime', nullable: false },
    updated_at: { type: 'dateTime', nullable: true },
    '@@PRIMARY_KEY@@': ['metafield_namespace', 'metafield_key', 'path', 'post_id'],
    '@@INDEXES@@': [['post_id']],
    '@@FOREIGN_KEYS@@': [
      {
        columns: ['metafield_namespace', 'metafield_key'],
        references: { table: 'posts_metafields', columns: ['namespace', 'key'] },
        constraintName: 'posts_metafield_values_metafield_foreign',
        cascadeDelete: true,
      },
    ],
  },
  posts_meta: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    post_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      references: 'posts.id',
      unique: true,
    },
    og_image: { type: 'string', maxlength: 2000, nullable: true },
    og_title: { type: 'string', maxlength: 300, nullable: true },
    og_description: { type: 'string', maxlength: 500, nullable: true },
    twitter_image: { type: 'string', maxlength: 2000, nullable: true },
    twitter_title: { type: 'string', maxlength: 300, nullable: true },
    twitter_description: { type: 'string', maxlength: 500, nullable: true },
    meta_title: {
      type: 'string',
      maxlength: 2000,
      nullable: true,
      validations: { isLength: { max: 300 } },
    },
    meta_description: {
      type: 'string',
      maxlength: 2000,
      nullable: true,
      validations: { isLength: { max: 500 } },
    },
    email_subject: { type: 'string', maxlength: 300, nullable: true },
    frontmatter: { type: 'text', maxlength: 65535, nullable: true },
    feature_image_alt: {
      type: 'string',
      maxlength: 2000,
      nullable: true,
      validations: { isLength: { max: 191 } },
    },
    feature_image_caption: { type: 'text', maxlength: 65535, nullable: true },
    email_only: { type: 'boolean', nullable: false, defaultTo: false },
  },
  // Every gift link added to a post; replaced tokens remain as history. Liveness lives in post_gift_links.
  gift_links: {
    token: { type: 'string', maxlength: 32, nullable: false, primary: true },
    post_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      references: 'posts.id',
      cascadeDelete: true,
    },
    created_at: { type: 'dateTime', nullable: false },
    updated_at: { type: 'dateTime', nullable: true },
  },
  // A row here is what makes a link live; UNIQUE(post_id) enforces "<=1 live link per post".
  post_gift_links: {
    post_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      references: 'posts.id',
      cascadeDelete: true,
      unique: true,
    },
    gift_link_token: {
      type: 'string',
      maxlength: 32,
      nullable: false,
      references: 'gift_links.token',
      cascadeDelete: true,
      primary: true,
    },
    created_at: { type: 'dateTime', nullable: false },
    updated_at: { type: 'dateTime', nullable: true },
  },
  // NOTE: this is the staff table
  users: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    name: { type: 'string', maxlength: 191, nullable: false },
    slug: { type: 'string', maxlength: 191, nullable: false, unique: true },
    password: { type: 'string', maxlength: 60, nullable: false },
    email: {
      type: 'string',
      maxlength: 191,
      nullable: false,
      unique: true,
      validations: { isEmail: true },
    },
    profile_image: { type: 'string', maxlength: 2000, nullable: true },
    cover_image: { type: 'string', maxlength: 2000, nullable: true },
    bio: {
      type: 'text',
      maxlength: 65535,
      nullable: true,
      validations: { isLength: { max: 250 } },
    },
    website: {
      type: 'string',
      maxlength: 2000,
      nullable: true,
      validations: { isEmptyOrURL: true },
    },
    location: {
      type: 'text',
      maxlength: 65535,
      nullable: true,
      validations: { isLength: { max: 150 } },
    },
    facebook: { type: 'string', maxlength: 2000, nullable: true },
    twitter: { type: 'string', maxlength: 2000, nullable: true },
    threads: { type: 'string', maxlength: 191, nullable: true },
    bluesky: { type: 'string', maxlength: 191, nullable: true },
    mastodon: { type: 'string', maxlength: 191, nullable: true },
    tiktok: { type: 'string', maxlength: 191, nullable: true },
    youtube: { type: 'string', maxlength: 191, nullable: true },
    instagram: { type: 'string', maxlength: 191, nullable: true },
    linkedin: { type: 'string', maxlength: 191, nullable: true },
    accessibility: { type: 'text', maxlength: 65535, nullable: true },
    status: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      defaultTo: 'active',
      validations: {
        isIn: [['active', 'inactive', 'locked', 'warn-1', 'warn-2', 'warn-3', 'warn-4']],
      },
    },
    // NOTE: unused at the moment and reserved for future features
    locale: { type: 'string', maxlength: 6, nullable: true },
    visibility: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      defaultTo: 'public',
      validations: { isIn: [['public']] },
    },
    meta_title: {
      type: 'string',
      maxlength: 2000,
      nullable: true,
      validations: { isLength: { max: 300 } },
    },
    meta_description: {
      type: 'string',
      maxlength: 2000,
      nullable: true,
      validations: { isLength: { max: 500 } },
    },
    tour: { type: 'text', maxlength: 65535, nullable: true },
    // NOTE: Used to determine whether a user has logged in previously
    last_seen: { type: 'dateTime', nullable: true },
    comment_notifications: { type: 'boolean', nullable: false, defaultTo: true },
    free_member_signup_notification: { type: 'boolean', nullable: false, defaultTo: true },
    paid_subscription_started_notification: { type: 'boolean', nullable: false, defaultTo: true },
    paid_subscription_canceled_notification: { type: 'boolean', nullable: false, defaultTo: false },
    mention_notifications: { type: 'boolean', nullable: false, defaultTo: true },
    recommendation_notifications: { type: 'boolean', nullable: false, defaultTo: true },
    milestone_notifications: { type: 'boolean', nullable: false, defaultTo: true },
    donation_notifications: { type: 'boolean', nullable: false, defaultTo: true },
    gift_subscription_notifications: { type: 'boolean', nullable: false, defaultTo: true },
    created_at: { type: 'dateTime', nullable: false },
    updated_at: { type: 'dateTime', nullable: true },
  },
  posts_authors: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    post_id: { type: 'string', maxlength: 24, nullable: false, references: 'posts.id' },
    author_id: { type: 'string', maxlength: 24, nullable: false, references: 'users.id' },
    sort_order: { type: 'integer', nullable: false, unsigned: true, defaultTo: 0 },
  },
  roles: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    name: { type: 'string', maxlength: 50, nullable: false, unique: true },
    description: { type: 'string', maxlength: 2000, nullable: true },
    created_at: { type: 'dateTime', nullable: false },
    updated_at: { type: 'dateTime', nullable: true },
  },
  roles_users: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    role_id: { type: 'string', maxlength: 24, nullable: false },
    user_id: { type: 'string', maxlength: 24, nullable: false },
  },
  permissions: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    name: { type: 'string', maxlength: 50, nullable: false, unique: true },
    object_type: { type: 'string', maxlength: 50, nullable: false },
    action_type: { type: 'string', maxlength: 50, nullable: false },
    object_id: { type: 'string', maxlength: 24, nullable: true },
    created_at: { type: 'dateTime', nullable: false },
    updated_at: { type: 'dateTime', nullable: true },
  },
  permissions_users: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    user_id: { type: 'string', maxlength: 24, nullable: false },
    permission_id: { type: 'string', maxlength: 24, nullable: false },
  },
  permissions_roles: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    role_id: { type: 'string', maxlength: 24, nullable: false },
    permission_id: { type: 'string', maxlength: 24, nullable: false },
  },
  settings: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    group: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      defaultTo: 'core',
      validations: {
        isIn: [
          [
            'core',
            'email',
            'labs',
            'members',
            'portal',
            'private',
            'site',
            'slack',
            'theme',
            'unsplash',
            'views',
          ],
        ],
      },
    },
    key: { type: 'string', maxlength: 50, nullable: false, unique: true },
    // NOTE: as JSON objects are no longer stored in `value` we could potentially reduce the maxlength
    value: { type: 'text', maxlength: 65535, nullable: true },
    type: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      validations: {
        isIn: [['array', 'string', 'number', 'boolean', 'object']],
      },
    },
    flags: { type: 'string', maxlength: 50, nullable: true },
    created_at: { type: 'dateTime', nullable: false },
    updated_at: { type: 'dateTime', nullable: true },
  },
  tags: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    name: {
      type: 'string',
      maxlength: 191,
      nullable: false,
      validations: { matches: /^([^,]|$)/ },
    },
    slug: { type: 'string', maxlength: 191, nullable: false, unique: true },
    description: {
      type: 'text',
      maxlength: 65535,
      nullable: true,
      validations: { isLength: { max: 500 } },
    },
    feature_image: { type: 'string', maxlength: 2000, nullable: true },
    parent_id: { type: 'string', nullable: true },
    visibility: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      defaultTo: 'public',
      validations: { isIn: [['public', 'internal']] },
    },
    og_image: { type: 'string', maxlength: 2000, nullable: true },
    og_title: { type: 'string', maxlength: 300, nullable: true },
    og_description: { type: 'string', maxlength: 500, nullable: true },
    twitter_image: { type: 'string', maxlength: 2000, nullable: true },
    twitter_title: { type: 'string', maxlength: 300, nullable: true },
    twitter_description: { type: 'string', maxlength: 500, nullable: true },
    meta_title: {
      type: 'string',
      maxlength: 2000,
      nullable: true,
      validations: { isLength: { max: 300 } },
    },
    meta_description: {
      type: 'string',
      maxlength: 2000,
      nullable: true,
      validations: { isLength: { max: 500 } },
    },
    codeinjection_head: { type: 'text', maxlength: 65535, nullable: true },
    codeinjection_foot: { type: 'text', maxlength: 65535, nullable: true },
    canonical_url: { type: 'string', maxlength: 2000, nullable: true },
    accent_color: { type: 'string', maxlength: 50, nullable: true },
    created_at: { type: 'dateTime', nullable: false },
    updated_at: { type: 'dateTime', nullable: true },
  },
  posts_tags: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    post_id: { type: 'string', maxlength: 24, nullable: false, references: 'posts.id' },
    tag_id: { type: 'string', maxlength: 24, nullable: false, references: 'tags.id' },
    sort_order: { type: 'integer', nullable: false, unsigned: true, defaultTo: 0 },
    '@@INDEXES@@': [['post_id', 'tag_id']],
  },
  invites: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    role_id: { type: 'string', maxlength: 24, nullable: false },
    status: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      defaultTo: 'pending',
      validations: { isIn: [['pending', 'sent']] },
    },
    token: { type: 'string', maxlength: 191, nullable: false, unique: true },
    email: {
      type: 'string',
      maxlength: 191,
      nullable: false,
      unique: true,
      validations: { isEmail: true },
    },
    expires: { type: 'bigInteger', nullable: false },
    created_at: { type: 'dateTime', nullable: false },
    updated_at: { type: 'dateTime', nullable: true },
  },
  brute: {
    key: { type: 'string', maxlength: 191, primary: true },
    firstRequest: { type: 'bigInteger' },
    lastRequest: { type: 'bigInteger' },
    lifetime: { type: 'bigInteger' },
    count: { type: 'integer' },
  },
  rate_limits: {
    key: { type: 'string', maxlength: 191, nullable: false, primary: true },
    points: { type: 'integer', nullable: false, defaultTo: 0 },
    expire: { type: 'bigInteger', nullable: true },
    '@@INDEXES@@': [['expire']],
  },
  sessions: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    session_id: { type: 'string', maxlength: 32, nullable: false, unique: true },
    user_id: { type: 'string', maxlength: 24, nullable: false },
    session_data: { type: 'string', maxlength: 2000, nullable: false },
    created_at: { type: 'dateTime', nullable: false },
    updated_at: { type: 'dateTime', nullable: true },
  },
  // Better Auth's account, session and verification models.
  // Dates keep milliseconds because Better Auth expects them to round-trip.
  user_accounts: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    user_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      references: 'users.id',
      cascadeDelete: true,
    },
    account_id: { type: 'string', maxlength: 191, nullable: false },
    provider_id: { type: 'string', maxlength: 191, nullable: false },
    access_token: { type: 'text', maxlength: 65535, nullable: true },
    refresh_token: { type: 'text', maxlength: 65535, nullable: true },
    id_token: { type: 'text', maxlength: 65535, nullable: true },
    access_token_expires_at: { type: 'dateTime', precision: 3, nullable: true },
    refresh_token_expires_at: { type: 'dateTime', precision: 3, nullable: true },
    scope: { type: 'text', maxlength: 65535, nullable: true },
    password: { type: 'string', maxlength: 191, nullable: true },
    created_at: { type: 'dateTime', precision: 3, nullable: false },
    updated_at: { type: 'dateTime', precision: 3, nullable: false },
    '@@UNIQUE_CONSTRAINTS@@': [['provider_id', 'account_id']],
  },
  user_sessions: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    user_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      references: 'users.id',
      cascadeDelete: true,
    },
    token: { type: 'string', maxlength: 191, nullable: false, unique: true },
    expires_at: { type: 'dateTime', precision: 3, nullable: false, index: true },
    ip_address: { type: 'string', maxlength: 45, nullable: true },
    user_agent: { type: 'text', maxlength: 65535, nullable: true },
    origin: { type: 'string', maxlength: 2000, nullable: true },
    verified: { type: 'boolean', nullable: false, defaultTo: false },
    created_at: { type: 'dateTime', precision: 3, nullable: false },
    updated_at: { type: 'dateTime', precision: 3, nullable: false },
  },
  verifications: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    identifier: { type: 'string', maxlength: 191, nullable: false, index: true },
    value: { type: 'text', maxlength: 65535, nullable: false },
    expires_at: { type: 'dateTime', precision: 3, nullable: false, index: true },
    // Wrong device verification codes, guarded by ghostDeviceVerification
    attempts: { type: 'integer', unsigned: true, nullable: false, defaultTo: 0 },
    created_at: { type: 'dateTime', precision: 3, nullable: false },
    updated_at: { type: 'dateTime', precision: 3, nullable: false },
  },
  // Better Auth's twoFactor plugin model (in development). A verified row is
  // what the virtual users.two_factor_enabled reads.
  user_two_factors: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    user_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      references: 'users.id',
      cascadeDelete: true,
    },
    secret: { type: 'text', maxlength: 65535, nullable: false },
    backup_codes: { type: 'text', maxlength: 65535, nullable: false },
    verified: { type: 'boolean', nullable: false, defaultTo: false },
    failed_verification_count: { type: 'integer', nullable: false, unsigned: true, defaultTo: 0 },
    locked_until: { type: 'dateTime', precision: 3, nullable: true },
  },
  // Better Auth's OAuth provider and jwt plugin models, which issue app tokens.
  // Lists and JSON are stored as JSON text.
  oauth_clients: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    // MySQL compares these case-insensitively, so Ghost's client ids are lowercase
    client_id: { type: 'string', maxlength: 191, nullable: false, unique: true },
    client_secret: { type: 'string', maxlength: 191, nullable: true },
    client_discovery_id: { type: 'string', maxlength: 191, nullable: true },
    disabled: { type: 'boolean', nullable: false, defaultTo: false },
    skip_consent: { type: 'boolean', nullable: true },
    enable_end_session: { type: 'boolean', nullable: true },
    subject_type: { type: 'string', maxlength: 50, nullable: true },
    scopes: { type: 'text', maxlength: 65535, nullable: true },
    client_credentials_scopes: { type: 'text', maxlength: 65535, nullable: true },
    user_id: {
      type: 'string',
      maxlength: 24,
      nullable: true,
      references: 'users.id',
      cascadeDelete: true,
    },
    created_at: { type: 'dateTime', precision: 3, nullable: true },
    updated_at: { type: 'dateTime', precision: 3, nullable: true },
    name: { type: 'string', maxlength: 191, nullable: true },
    uri: { type: 'string', maxlength: 2000, nullable: true },
    icon: { type: 'string', maxlength: 2000, nullable: true },
    contacts: { type: 'text', maxlength: 65535, nullable: true },
    tos: { type: 'string', maxlength: 2000, nullable: true },
    policy: { type: 'string', maxlength: 2000, nullable: true },
    software_id: { type: 'string', maxlength: 191, nullable: true },
    software_version: { type: 'string', maxlength: 191, nullable: true },
    software_statement: { type: 'text', maxlength: 65535, nullable: true },
    redirect_uris: { type: 'text', maxlength: 65535, nullable: false },
    post_logout_redirect_uris: { type: 'text', maxlength: 65535, nullable: true },
    backchannel_logout_uri: { type: 'string', maxlength: 2000, nullable: true },
    backchannel_logout_session_required: { type: 'boolean', nullable: true },
    token_endpoint_auth_method: { type: 'string', maxlength: 50, nullable: true },
    application_type: { type: 'string', maxlength: 50, nullable: true },
    jwks: { type: 'text', maxlength: 65535, nullable: true },
    jwks_uri: { type: 'string', maxlength: 2000, nullable: true },
    grant_types: { type: 'text', maxlength: 65535, nullable: true },
    response_types: { type: 'text', maxlength: 65535, nullable: true },
    require_pkce: { type: 'boolean', nullable: true },
    dpop_bound_access_tokens: { type: 'boolean', nullable: true, defaultTo: false },
    reference_id: { type: 'string', maxlength: 191, nullable: true },
    metadata: { type: 'text', maxlength: 65535, nullable: true },
  },
  oauth_resources: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    identifier: { type: 'string', maxlength: 191, nullable: false, unique: true },
    name: { type: 'string', maxlength: 191, nullable: false },
    access_token_ttl: { type: 'integer', nullable: true },
    refresh_token_ttl: { type: 'integer', nullable: true },
    signing_algorithm: { type: 'string', maxlength: 50, nullable: true },
    signing_key_id: { type: 'string', maxlength: 191, nullable: true },
    allowed_scopes: { type: 'text', maxlength: 65535, nullable: true },
    custom_claims: { type: 'text', maxlength: 65535, nullable: true },
    dpop_bound_access_tokens_required: { type: 'boolean', nullable: true, defaultTo: false },
    disabled: { type: 'boolean', nullable: true, defaultTo: false },
    created_at: { type: 'dateTime', precision: 3, nullable: true },
    updated_at: { type: 'dateTime', precision: 3, nullable: true },
    policy_version: { type: 'integer', nullable: true, defaultTo: 1 },
    metadata: { type: 'text', maxlength: 65535, nullable: true },
  },
  oauth_client_resources: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    client_id: {
      type: 'string',
      maxlength: 191,
      nullable: false,
      index: true,
      references: 'oauth_clients.client_id',
      cascadeDelete: true,
    },
    resource_id: {
      type: 'string',
      maxlength: 191,
      nullable: false,
      index: true,
      references: 'oauth_resources.identifier',
      cascadeDelete: true,
    },
    metadata: { type: 'text', maxlength: 65535, nullable: true },
    created_at: { type: 'dateTime', precision: 3, nullable: true },
    '@@UNIQUE_CONSTRAINTS@@': [['client_id', 'resource_id']],
  },
  oauth_refresh_tokens: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    token: { type: 'string', maxlength: 191, nullable: false, unique: true },
    client_id: {
      type: 'string',
      maxlength: 191,
      nullable: false,
      index: true,
      references: 'oauth_clients.client_id',
      cascadeDelete: true,
    },
    session_id: {
      type: 'string',
      maxlength: 24,
      nullable: true,
      references: 'user_sessions.id',
      cascadeDelete: true,
    },
    user_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      references: 'users.id',
      cascadeDelete: true,
    },
    reference_id: { type: 'string', maxlength: 191, nullable: true },
    authorization_code_id: { type: 'string', maxlength: 191, nullable: true, index: true },
    resources: { type: 'text', maxlength: 65535, nullable: true },
    requested_user_info_claims: { type: 'text', maxlength: 65535, nullable: true },
    expires_at: { type: 'dateTime', precision: 3, nullable: false },
    created_at: { type: 'dateTime', precision: 3, nullable: false },
    revoked: { type: 'dateTime', precision: 3, nullable: true },
    rotated_at: { type: 'dateTime', precision: 3, nullable: true },
    rotation_replay_response: { type: 'text', maxlength: 65535, nullable: true },
    rotation_replay_expires_at: { type: 'dateTime', precision: 3, nullable: true },
    auth_time: { type: 'dateTime', precision: 3, nullable: true },
    confirmation: { type: 'text', maxlength: 65535, nullable: true },
    scopes: { type: 'text', maxlength: 65535, nullable: false },
  },
  oauth_access_tokens: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    token: { type: 'string', maxlength: 191, nullable: false, unique: true },
    client_id: {
      type: 'string',
      maxlength: 191,
      nullable: false,
      index: true,
      references: 'oauth_clients.client_id',
      cascadeDelete: true,
    },
    session_id: {
      type: 'string',
      maxlength: 24,
      nullable: true,
      references: 'user_sessions.id',
      cascadeDelete: true,
    },
    user_id: {
      type: 'string',
      maxlength: 24,
      nullable: true,
      references: 'users.id',
      cascadeDelete: true,
    },
    reference_id: { type: 'string', maxlength: 191, nullable: true },
    authorization_code_id: { type: 'string', maxlength: 191, nullable: true, index: true },
    resources: { type: 'text', maxlength: 65535, nullable: true },
    requested_user_info_claims: { type: 'text', maxlength: 65535, nullable: true },
    refresh_id: {
      type: 'string',
      maxlength: 24,
      nullable: true,
      index: true,
      references: 'oauth_refresh_tokens.id',
      cascadeDelete: true,
    },
    expires_at: { type: 'dateTime', precision: 3, nullable: false, index: true },
    created_at: { type: 'dateTime', precision: 3, nullable: false },
    revoked: { type: 'dateTime', precision: 3, nullable: true },
    confirmation: { type: 'text', maxlength: 65535, nullable: true },
    scopes: { type: 'text', maxlength: 65535, nullable: false },
  },
  oauth_consents: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    client_id: {
      type: 'string',
      maxlength: 191,
      nullable: false,
      index: true,
      references: 'oauth_clients.client_id',
      cascadeDelete: true,
    },
    user_id: {
      type: 'string',
      maxlength: 24,
      nullable: true,
      references: 'users.id',
      cascadeDelete: true,
    },
    reference_id: { type: 'string', maxlength: 191, nullable: true },
    resources: { type: 'text', maxlength: 65535, nullable: true },
    requested_user_info_claims: { type: 'text', maxlength: 65535, nullable: true },
    scopes: { type: 'text', maxlength: 65535, nullable: false },
    created_at: { type: 'dateTime', precision: 3, nullable: false },
    updated_at: { type: 'dateTime', precision: 3, nullable: false },
  },
  // The id is a digest of the assertion's jti, longer than an ObjectId
  oauth_client_assertions: {
    id: { type: 'string', maxlength: 191, nullable: false, primary: true },
    expires_at: { type: 'dateTime', precision: 3, nullable: false, index: true },
  },
  // The jwt plugin's signing keys
  oauth_jwks: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    public_key: { type: 'text', maxlength: 65535, nullable: false },
    private_key: { type: 'text', maxlength: 65535, nullable: false },
    created_at: { type: 'dateTime', precision: 3, nullable: false },
    expires_at: { type: 'dateTime', precision: 3, nullable: true },
    alg: { type: 'string', maxlength: 50, nullable: true },
    crv: { type: 'string', maxlength: 50, nullable: true },
  },
  integrations: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    type: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      defaultTo: 'custom',
      validations: { isIn: [['internal', 'builtin', 'custom', 'core']] },
    },
    name: { type: 'string', maxlength: 191, nullable: false },
    slug: { type: 'string', maxlength: 191, nullable: false, unique: true },
    icon_image: { type: 'string', maxlength: 2000, nullable: true },
    description: { type: 'string', maxlength: 2000, nullable: true },
    created_at: { type: 'dateTime', nullable: false },
    updated_at: { type: 'dateTime', nullable: true },
  },
  webhooks: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    event: { type: 'string', maxlength: 50, nullable: false, validations: { isLowercase: true } },
    target_url: { type: 'string', maxlength: 2000, nullable: false },
    name: { type: 'string', maxlength: 191, nullable: true },
    secret: { type: 'string', maxlength: 191, nullable: true },
    // @NOTE: the defaultTo does not make sense to set on DB layer as it leads to unnecessary maintenance every major release
    //       would be ideal if we can remove the default and instead have "isIn" validation checking if it's a valid version e.g: 'v3', 'v4', 'canary'
    api_version: { type: 'string', maxlength: 50, nullable: false, defaultTo: 'v2' },
    // NOTE: integration_id column needs "nullable: true" -> "nullable: false" migration (recreate table with nullable: false)
    // CASE: Ghost instances initialized pre 4.0 will have this column set to nullable: true in db schema
    integration_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      references: 'integrations.id',
      cascadeDelete: true,
    },
    last_triggered_at: { type: 'dateTime', nullable: true },
    last_triggered_status: { type: 'string', maxlength: 50, nullable: true },
    last_triggered_error: { type: 'string', maxlength: 50, nullable: true },
    created_at: { type: 'dateTime', nullable: false },
    updated_at: { type: 'dateTime', nullable: true },
  },
  api_keys: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    type: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      validations: { isIn: [['content', 'admin']] },
    },
    secret: {
      type: 'string',
      maxlength: 191,
      nullable: false,
      unique: true,
      validations: { isLength: { min: 26, max: 128 } },
    },
    role_id: { type: 'string', maxlength: 24, nullable: true },
    // integration_id is nullable to allow "internal" API keys that don't show in the UI
    integration_id: { type: 'string', maxlength: 24, nullable: true },
    user_id: { type: 'string', maxlength: 24, nullable: true },
    last_seen_at: { type: 'dateTime', nullable: true },
    last_seen_version: { type: 'string', maxlength: 50, nullable: true },
    created_at: { type: 'dateTime', nullable: false },
    updated_at: { type: 'dateTime', nullable: true },
  },
  mobiledoc_revisions: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    post_id: { type: 'string', maxlength: 24, nullable: false, index: true },
    mobiledoc: { type: 'text', maxlength: 1000000000, fieldtype: 'long', nullable: true },
    created_at_ts: { type: 'bigInteger', nullable: false },
    created_at: { type: 'dateTime', nullable: false },
  },
  post_revisions: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    post_id: { type: 'string', maxlength: 24, nullable: false, index: true },
    lexical: { type: 'text', maxlength: 1000000000, fieldtype: 'long', nullable: true },
    created_at_ts: { type: 'bigInteger', nullable: false },
    created_at: { type: 'dateTime', nullable: false },
    author_id: {
      type: 'string',
      maxlength: 24,
      nullable: true,
      references: 'users.id',
      cascadeDelete: false,
      constraintName: 'post_revs_author_id_foreign',
    },
    title: {
      type: 'string',
      maxlength: 2000,
      nullable: true,
      validations: { isLength: { max: 255 } },
    },
    post_status: {
      type: 'string',
      maxlength: 50,
      nullable: true,
      validations: { isIn: [['draft', 'published', 'scheduled', 'sent']] },
    },
    reason: { type: 'string', maxlength: 50, nullable: true },
    feature_image: { type: 'string', maxlength: 2000, nullable: true },
    feature_image_alt: {
      type: 'string',
      maxlength: 2000,
      nullable: true,
      validations: { isLength: { max: 191 } },
    },
    feature_image_caption: { type: 'text', maxlength: 65535, nullable: true },
    custom_excerpt: {
      type: 'string',
      maxlength: 2000,
      nullable: true,
      validations: { isLength: { max: 300 } },
    },
  },
  members: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    uuid: {
      type: 'string',
      maxlength: 36,
      nullable: false,
      unique: true,
      validations: { isUUID: true },
    },
    transient_id: { type: 'string', maxlength: 191, nullable: false, unique: true },
    email: {
      type: 'string',
      maxlength: 191,
      nullable: false,
      unique: true,
      validations: { isEmail: true },
    },
    status: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      defaultTo: 'free',
      validations: {
        isIn: [['free', 'paid', 'comped', 'gift']],
      },
    },
    name: { type: 'string', maxlength: 191, nullable: true },
    expertise: {
      type: 'string',
      maxlength: 191,
      nullable: true,
      validations: { isLength: { max: 50 } },
    },
    note: { type: 'string', maxlength: 2000, nullable: true },
    geolocation: { type: 'string', maxlength: 2000, nullable: true },
    enable_comment_notifications: { type: 'boolean', nullable: false, defaultTo: true },
    enable_updates_and_announcements: { type: 'boolean', nullable: true },
    email_count: { type: 'integer', unsigned: true, nullable: false, defaultTo: 0 },
    email_opened_count: { type: 'integer', unsigned: true, nullable: false, defaultTo: 0 },
    email_open_rate: { type: 'integer', unsigned: true, nullable: true, index: true },
    email_disabled: { type: 'boolean', nullable: false, defaultTo: false },
    last_seen_at: { type: 'dateTime', nullable: true },
    last_commented_at: { type: 'dateTime', nullable: true },
    commenting: { type: 'text', maxlength: 65535, nullable: true },
    created_at: { type: 'dateTime', nullable: false },
    updated_at: { type: 'dateTime', nullable: true },
    '@@INDEXES@@': [['email_disabled'], ['created_at', 'id'], ['status', 'email_disabled']],
  },
  // NOTE: this is the tiers table
  products: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    name: { type: 'string', maxlength: 191, nullable: false },
    slug: { type: 'string', maxlength: 191, nullable: false, unique: true },
    // @deprecated: use a status enum with isIn validation, not an `active` boolean
    active: { type: 'boolean', nullable: false, defaultTo: true },
    welcome_page_url: { type: 'string', maxlength: 2000, nullable: true },
    visibility: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      defaultTo: 'none',
      validations: { isIn: [['public', 'none']] },
    },
    trial_days: { type: 'integer', unsigned: true, nullable: false, defaultTo: 0 },
    description: { type: 'string', maxlength: 191, nullable: true },
    type: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      defaultTo: 'paid',
      validations: {
        isIn: [['paid', 'free']],
      },
    },
    currency: { type: 'string', maxlength: 50, nullable: true },
    monthly_price: { type: 'integer', unsigned: true, nullable: true },
    yearly_price: { type: 'integer', unsigned: true, nullable: true },
    created_at: { type: 'dateTime', nullable: false },
    updated_at: { type: 'dateTime', nullable: true },
    // To be removed in future
    monthly_price_id: { type: 'string', maxlength: 24, nullable: true },
    yearly_price_id: { type: 'string', maxlength: 24, nullable: true },
  },
  offers: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    // @deprecated: use a status enum with isIn validation, not an `active` boolean
    active: { type: 'boolean', nullable: false, defaultTo: true },
    name: { type: 'string', maxlength: 191, nullable: false, unique: true },
    code: { type: 'string', maxlength: 191, nullable: false, unique: true },
    product_id: { type: 'string', maxlength: 24, nullable: true, references: 'products.id' },
    stripe_coupon_id: { type: 'string', maxlength: 255, nullable: true, unique: true },
    interval: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      validations: { isIn: [['month', 'year']] },
    },
    currency: { type: 'string', maxlength: 50, nullable: true },
    discount_type: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      validations: { isIn: [['percent', 'amount', 'trial']] },
    },
    discount_amount: { type: 'integer', nullable: false },
    duration: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      validations: { isIn: [['trial', 'once', 'repeating', 'forever']] },
    },
    duration_in_months: { type: 'integer', nullable: true },
    portal_title: { type: 'string', maxlength: 191, nullable: true },
    portal_description: { type: 'string', maxlength: 2000, nullable: true },
    redemption_type: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      defaultTo: 'signup',
      validations: { isIn: [['signup', 'retention']] },
    },
    created_at: { type: 'dateTime', nullable: false },
    updated_at: { type: 'dateTime', nullable: true },
  },
  benefits: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    name: { type: 'string', maxlength: 191, nullable: false },
    slug: { type: 'string', maxlength: 191, nullable: false, unique: true },
    created_at: { type: 'dateTime', nullable: false },
    updated_at: { type: 'dateTime', nullable: true },
  },
  products_benefits: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    product_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      references: 'products.id',
      cascadeDelete: true,
    },
    benefit_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      references: 'benefits.id',
      cascadeDelete: true,
    },
    sort_order: { type: 'integer', nullable: false, unsigned: true, defaultTo: 0 },
    '@@UNIQUE_CONSTRAINTS@@': [['product_id', 'benefit_id']],
  },
  // What a tier's members must give, by name, such as `shipping`: on every paid tier, including
  // tiers added later, or only on the tiers listed for it. The name is fixed in code, not a
  // reference to a row, and the custom field each of its answers is kept in is the binding of the
  // port it's collected under. Stored as a choice rather than read off an empty list, so a
  // requirement limited to some tiers never quietly widens to all of them. `countries` limits
  // shipping's address to these countries, as a JSON list of ISO codes, or is null for anywhere,
  // and only shipping keeps any.
  tier_requirements: {
    requirement: { type: 'string', maxlength: 50, nullable: false, primary: true },
    tier_scope: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      validations: { isIn: [['all_paid', 'selected_paid']] },
    },
    countries: { type: 'text', maxlength: 65535, nullable: true },
    created_at: { type: 'dateTime', nullable: false },
    updated_at: { type: 'dateTime', nullable: true },
  },
  // The tiers a requirement is limited to, when it is limited to some rather than every paid
  // tier. Deleting a tier takes it out of every list, so a requirement never stops a tier being
  // deleted. One whose last tier is deleted requires nothing, rather than widening to every tier.
  tier_requirement_tiers: {
    requirement: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      references: 'tier_requirements.requirement',
      cascadeDelete: true,
    },
    product_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      references: 'products.id',
      cascadeDelete: true,
    },
    '@@PRIMARY_KEY@@': ['requirement', 'product_id'],
  },
  members_products: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    member_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      references: 'members.id',
      cascadeDelete: true,
    },
    product_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      references: 'products.id',
      cascadeDelete: true,
    },
    sort_order: { type: 'integer', nullable: false, unsigned: true, defaultTo: 0 },
    expiry_at: { type: 'dateTime', nullable: true },
    '@@INDEXES@@': [['expiry_at']],
  },
  posts_products: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    post_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      references: 'posts.id',
      cascadeDelete: true,
    },
    product_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      references: 'products.id',
      cascadeDelete: true,
    },
    sort_order: { type: 'integer', nullable: false, unsigned: true, defaultTo: 0 },
  },
  members_created_events: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    created_at: { type: 'dateTime', nullable: false },
    member_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      references: 'members.id',
      cascadeDelete: true,
    },
    // attribution values from ghost-history (member attribution tracking script)
    attribution_id: { type: 'string', maxlength: 24, nullable: true, index: true },
    attribution_type: {
      type: 'string',
      maxlength: 50,
      nullable: true,
      validations: {
        isIn: [['url', 'post', 'page', 'author', 'tag']],
      },
    },
    attribution_url: { type: 'string', maxlength: 2000, nullable: true },
    // referrer values from browser, processed by our referrerParser library
    referrer_source: { type: 'string', maxlength: 191, nullable: true },
    referrer_medium: { type: 'string', maxlength: 191, nullable: true },
    referrer_url: { type: 'string', maxlength: 2000, nullable: true },
    // raw values from URL query parameters
    utm_source: { type: 'string', maxlength: 191, nullable: true },
    utm_medium: { type: 'string', maxlength: 191, nullable: true },
    utm_campaign: { type: 'string', maxlength: 191, nullable: true },
    utm_term: { type: 'string', maxlength: 191, nullable: true },
    utm_content: { type: 'string', maxlength: 191, nullable: true },
    source: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      validations: {
        isIn: [['member', 'import', 'system', 'api', 'admin']],
      },
    },
    batch_id: { type: 'string', maxlength: 24, nullable: true },
  },
  members_cancel_events: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    member_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      references: 'members.id',
      cascadeDelete: true,
    },
    from_plan: { type: 'string', maxlength: 255, nullable: false },
    created_at: { type: 'dateTime', nullable: false },
  },
  members_payment_events: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    member_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      references: 'members.id',
      cascadeDelete: true,
    },
    amount: { type: 'integer', nullable: false },
    // @note: this is longer than originally intended due to a bug - https://github.com/TryGhost/Ghost/pull/15606
    // so we should decide whether we should reduce it down in the future
    currency: { type: 'string', maxlength: 191, nullable: false },
    source: { type: 'string', maxlength: 50, nullable: false },
    created_at: { type: 'dateTime', nullable: false },
  },
  members_login_events: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    member_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      references: 'members.id',
      cascadeDelete: true,
    },
    created_at: { type: 'dateTime', nullable: false },
  },
  members_email_change_events: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    member_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      references: 'members.id',
      cascadeDelete: true,
    },
    to_email: {
      type: 'string',
      maxlength: 191,
      nullable: false,
      unique: false,
      validations: { isEmail: true },
    },
    from_email: {
      type: 'string',
      maxlength: 191,
      nullable: false,
      unique: false,
      validations: { isEmail: true },
    },
    created_at: { type: 'dateTime', nullable: false },
  },
  // A member's metafields changing, as an entry in their activity feed. Which fields,
  // not what they now hold: the values are on the member already, and an old address
  // has no business outliving the member's change of it in a history table.
  members_metafield_change_events: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    member_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      references: 'members.id',
      cascadeDelete: true,
    },
    // Who made the change, in the vocabulary `members_metafield_values` uses for who
    // wrote a value, so an entry can name any writer that table can.
    written_by_type: { type: 'string', maxlength: 50, nullable: false },
    written_by_id: { type: 'string', maxlength: 24, nullable: true },
    // Where the change was made, such as `portal`. Separate from who made it: a member
    // can supply their own values somewhere other than their account.
    source: { type: 'string', maxlength: 50, nullable: false },
    // The fields changed, as a JSON list of each field's namespace, key and the name it had at the
    // time. Names are copied rather than joined so an entry still reads after a field is
    // renamed or deleted. MEDIUMTEXT because a write can name every field a site
    // defines, and that many names can outgrow TEXT's 65,535 bytes.
    metafields: { type: 'text', maxlength: 16777215, fieldtype: 'medium', nullable: false },
    created_at: { type: 'dateTime', nullable: false },
  },
  members_status_events: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    member_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      references: 'members.id',
      cascadeDelete: true,
    },
    from_status: {
      type: 'string',
      maxlength: 50,
      nullable: true,
      validations: {
        isIn: [['free', 'paid', 'comped', 'gift']],
      },
    },
    to_status: {
      type: 'string',
      maxlength: 50,
      nullable: true,
      validations: {
        isIn: [['free', 'paid', 'comped', 'gift']],
      },
    },
    created_at: { type: 'dateTime', nullable: false },
    batch_id: { type: 'string', maxlength: 24, nullable: true },
  },
  members_product_events: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    member_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      references: 'members.id',
      cascadeDelete: true,
    },
    product_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      references: 'products.id',
      cascadeDelete: false,
    },
    action: {
      type: 'string',
      maxlength: 50,
      nullable: true,
      validations: {
        isIn: [['added', 'removed']],
      },
    },
    created_at: { type: 'dateTime', nullable: false },
  },
  members_paid_subscription_events: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    type: { type: 'string', maxlength: 50, nullable: true },
    member_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      references: 'members.id',
      cascadeDelete: true,
    },
    subscription_id: { type: 'string', maxlength: 24, nullable: true },
    from_plan: { type: 'string', maxlength: 255, nullable: true },
    to_plan: { type: 'string', maxlength: 255, nullable: true },
    // @note: this is longer than originally intended due to a bug - https://github.com/TryGhost/Ghost/pull/15606
    // so we should decide whether we should reduce it down in the future
    currency: { type: 'string', maxlength: 191, nullable: false },
    source: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      validations: {
        isIn: [['stripe']],
      },
    },
    mrr_delta: { type: 'integer', nullable: false },
    created_at: { type: 'dateTime', nullable: false },
  },
  labels: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    name: { type: 'string', maxlength: 191, nullable: false, unique: true },
    slug: { type: 'string', maxlength: 191, nullable: false, unique: true },
    created_at: { type: 'dateTime', nullable: false },
    updated_at: { type: 'dateTime', nullable: true },
  },
  members_labels: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    member_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      references: 'members.id',
      cascadeDelete: true,
    },
    label_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      references: 'labels.id',
      cascadeDelete: true,
    },
    sort_order: { type: 'integer', nullable: false, unsigned: true, defaultTo: 0 },
  },
  // Named filters over members, which Admin shows as saved member views.
  segments: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    // Unique as the database's collation compares names, so the database decides which
    // names clash.
    name: { type: 'string', maxlength: 191, nullable: false, unique: true },
    // How a members filter names the segment, as in `segment:all-paid`: words of lowercase
    // letters and digits joined by single hyphens. The segments service mints it from the name
    // when the segment is added, and it doesn't change.
    slug: {
      type: 'string',
      maxlength: 191,
      nullable: false,
      unique: true,
      pattern: slugPattern('-'),
    },
    // An NQL filter. Not validated against the members' fields.
    filter: { type: 'text', maxlength: 65535, nullable: false },
    // Segments are listed in the order they were added.
    ...sortableBy({ tieBreak: ['created_at'] }),
    created_at: { type: 'dateTime', nullable: false },
    // The time the segment was added until it is first edited.
    updated_at: { type: 'dateTime', nullable: false },
  },
  posts_segments: {
    post_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      references: 'posts.id',
      cascadeDelete: true,
    },
    segment_slug: {
      type: 'string',
      maxlength: 191,
      nullable: false,
      references: 'segments.slug',
    },
    '@@PRIMARY_KEY@@': ['post_id', 'segment_slug'],
  },
  members_metafields: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    // Who the field belongs to: `custom` for the fields a publisher defines, and whatever
    // declared it otherwise. Keys and names are unique within a namespace rather than
    // across them, so two owners can each have a `company` field without colliding.
    //
    // Both follow the segment rule in @tryghost/metafield-types, which this static schema
    // can't import, so an identity such as `custom.company` splits only one way.
    namespace: { type: 'string', maxlength: 191, nullable: false, pattern: '^[a-z0-9_]+$' },
    key: { type: 'string', maxlength: 191, nullable: false, pattern: '^[a-z0-9_]+$' },
    name: { type: 'string', maxlength: 191, nullable: false },
    type: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      // Keep in sync with FIELD_TYPE_IDS in @tryghost/metafield-types,
      // the source of truth (this static schema can't import it).
      validations: {
        isIn: [['short_text', 'long_text', 'list', 'address', 'phone']],
      },
    },
    // What the field is set up with beyond its name, as JSON: a list field's options and
    // whether a member picks several. Null for a type with nothing to set up. Each type's
    // settings are checked by @tryghost/metafield-types. MEDIUMTEXT because a list's options
    // can outgrow TEXT's 65,535 bytes.
    settings: { type: 'text', maxlength: 16777215, fieldtype: 'medium', nullable: true },
    status: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      defaultTo: 'active',
      validations: { isIn: [['active', 'archived']] },
    },
    // These validations never run: they are applied by Bookshelf's onValidate hook,
    // and this table has no Bookshelf model — the metafields service writes it through
    // knex, validating with MEMBER_ACCESS in that service instead. Recorded here to
    // describe the column, and duplicated because this static schema cannot import
    // TypeScript.
    member_access: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      defaultTo: 'none',
      validations: { isIn: [['none', 'read', 'write']] },
    },
    // The publisher's order for the list, rewritten across every row whenever the
    // list is reordered. Only the relative order carries meaning: creates append past
    // the highest rank and deletes leave gaps, so the values are not a dense
    // sequence. The default leaves a site that has never reordered with one value
    // repeated, so reads tie-break on created_at and fall back to the order the
    // fields were created in.
    sort_order: { type: 'integer', nullable: false, unsigned: true, defaultTo: 0 },
    created_at: { type: 'dateTime', nullable: false },
    updated_at: { type: 'dateTime', nullable: true },
    '@@UNIQUE_CONSTRAINTS@@': [
      ['namespace', 'key'],
      ['namespace', 'name'],
    ],
  },
  // Where a source sends what it collected. The port is the source's own name for the
  // thing, and the destination is the publisher's field, which they can repoint without the
  // source knowing. The row is the collecting: there is one and the source writes through
  // it, or there is none and it does not.
  //
  // Stripe Checkout is the only source, and it collects into the same field whichever tier
  // was bought, so a port is bound once for the site. A second kind of source becomes a
  // `source_type` beside the port. What it must not become is a second table holding
  // destinations.
  members_metafield_bindings: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    port: { type: 'string', maxlength: 191, nullable: false, unique: true },
    // The field, by the namespace and key that name it. Not unique: several ports landing
    // in one field is allowed.
    metafield_namespace: { type: 'string', maxlength: 191, nullable: false },
    metafield_key: { type: 'string', maxlength: 191, nullable: false },
    created_at: { type: 'dateTime', nullable: false },
    updated_at: { type: 'dateTime', nullable: true },
    // Deleting a field finds its bindings through this. Named, because knex's name for it
    // would overrun MySQL's 64-character limit.
    '@@INDEXES@@': [
      {
        columns: ['metafield_namespace', 'metafield_key'],
        indexName: 'members_metafield_bindings_metafield_index',
      },
    ],
    '@@FOREIGN_KEYS@@': [
      {
        columns: ['metafield_namespace', 'metafield_key'],
        references: { table: 'members_metafields', columns: ['namespace', 'key'] },
        constraintName: 'members_metafield_bindings_metafield_foreign',
        cascadeDelete: true,
      },
    ],
  },
  members_metafield_values: {
    // The field, by its namespace and key rather than its id: a value is addressed that
    // way everywhere it matters (a write names it, a filter names it, and neither part
    // can change), so the row carries them directly and filters never look the field up.
    // Matches the referenced columns' 191, as a foreign key must.
    metafield_namespace: { type: 'string', maxlength: 191, nullable: false },
    metafield_key: { type: 'string', maxlength: 191, nullable: false },
    member_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      references: 'members.id',
      cascadeDelete: true,
    },
    // Which part of the field's value this row carries. A scalar has one part and
    // stores it under the empty path; a composite stores one row per part it
    // fills, under that part's key. Empty rather than null, because it is part of
    // the primary key.
    path: { type: 'string', maxlength: 191, nullable: false, defaultTo: '' },
    // One row, one value: a part a member has not filled in has no row at all.
    value_text: { type: 'text', maxlength: 65535, nullable: false },
    // Who wrote the value that is here now.
    //
    // Shaped like `actions`: a type and an id, no foreign key. A type because not every
    // write comes through a binding — a person edits a member's fields, an import reads a
    // file — and an id so the writer can be resolved back rather than merely named. A
    // binding id resolves to the port and the field it routed into, which is everything
    // worth knowing about how a value got here.
    //
    // No foreign key, because provenance has to outlive its cause: that a value arrived
    // through the shipping port stays true after someone deletes that binding, even
    // though it stops being joinable.
    //
    // The type is the namespace the id resolves in, so every row carries one. The id is
    // nullable for the one writer that resolves in no table: an import has none to give
    // until runs are tracked.
    written_by_type: { type: 'string', maxlength: 50, nullable: false },
    written_by_id: { type: 'string', maxlength: 24, nullable: true },
    created_at: { type: 'dateTime', nullable: false },
    updated_at: { type: 'dateTime', nullable: true },
    // A row is the value one member holds in one part of one field, so the field, part and
    // member are its key and a surrogate id would only add an index. Field first, because a segment filter
    // asks for every member holding a value in one part of one field, newsletter audiences on
    // every send among them, and this order keeps those rows together. A member's own values
    // are read through the index on member_id instead. The value is not in the key: it is
    // TEXT, which MySQL can only index by a prefix.
    '@@PRIMARY_KEY@@': ['metafield_namespace', 'metafield_key', 'path', 'member_id'],
    '@@INDEXES@@': [['member_id']],
    '@@FOREIGN_KEYS@@': [
      {
        columns: ['metafield_namespace', 'metafield_key'],
        references: { table: 'members_metafields', columns: ['namespace', 'key'] },
        constraintName: 'members_metafield_values_metafield_foreign',
        cascadeDelete: true,
      },
    ],
  },
  members_stripe_customers: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    member_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      unique: false,
      references: 'members.id',
      cascadeDelete: true,
    },
    customer_id: { type: 'string', maxlength: 255, nullable: false, unique: true },
    name: { type: 'string', maxlength: 191, nullable: true },
    email: { type: 'string', maxlength: 191, nullable: true },
    created_at: { type: 'dateTime', nullable: false },
    updated_at: { type: 'dateTime', nullable: true },
  },
  subscriptions: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    type: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      validations: {
        isIn: [['free', 'comped', 'paid']],
      },
    },
    status: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      validations: {
        isIn: [['active', 'expired', 'canceled']],
      },
    },
    member_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      unique: false,
      references: 'members.id',
      cascadeDelete: true,
    },
    tier_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      unique: false,
      references: 'products.id',
    },

    // These are null if type !== 'paid'
    cadence: {
      type: 'string',
      maxlength: 50,
      nullable: true,
      validations: {
        isIn: [['month', 'year']],
      },
    },
    currency: { type: 'string', maxlength: 50, nullable: true },
    amount: { type: 'integer', nullable: true },

    // e.g. 'stripe'
    payment_provider: { type: 'string', maxlength: 50, nullable: true },
    // e.g. Stripe Subscription Link
    payment_subscription_url: { type: 'string', maxlength: 2000, nullable: true },
    // e.g. Stripe Customer Link
    payment_user_url: { type: 'string', maxlength: 2000, nullable: true },

    offer_id: {
      type: 'string',
      maxlength: 24,
      nullable: true,
      unique: false,
      references: 'offers.id',
    },

    expires_at: { type: 'dateTime', nullable: true },
    created_at: { type: 'dateTime', nullable: false },
    updated_at: { type: 'dateTime', nullable: true },
  },
  members_stripe_customers_subscriptions: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    customer_id: {
      type: 'string',
      maxlength: 255,
      nullable: false,
      unique: false,
      references: 'members_stripe_customers.customer_id',
      cascadeDelete: true,
    },
    ghost_subscription_id: {
      type: 'string',
      maxlength: 24,
      nullable: true,
      references: 'subscriptions.id',
      constraintName: 'mscs_ghost_subscription_id_foreign',
      cascadeDelete: true,
    },
    subscription_id: { type: 'string', maxlength: 255, nullable: false, unique: true },
    stripe_price_id: {
      type: 'string',
      maxlength: 255,
      nullable: false,
      unique: false,
      index: true,
      defaultTo: '',
    },
    status: { type: 'string', maxlength: 50, nullable: false },
    cancel_at_period_end: { type: 'boolean', nullable: false, defaultTo: false },
    cancellation_reason: { type: 'string', maxlength: 500, nullable: true },
    current_period_end: { type: 'dateTime', nullable: false },
    start_date: { type: 'dateTime', nullable: false },
    default_payment_card_last4: { type: 'string', maxlength: 4, nullable: true },
    created_at: { type: 'dateTime', nullable: false },
    updated_at: { type: 'dateTime', nullable: true },
    mrr: { type: 'integer', unsigned: true, nullable: false, defaultTo: 0 },
    offer_id: {
      type: 'string',
      maxlength: 24,
      nullable: true,
      unique: false,
      references: 'offers.id',
    },
    discount_start: { type: 'dateTime', nullable: true },
    discount_end: { type: 'dateTime', nullable: true },
    trial_start_at: { type: 'dateTime', nullable: true },
    trial_end_at: { type: 'dateTime', nullable: true },
    /* Below fields are now redundant as we link stripe_price_id to stripe_prices table */
    plan_id: { type: 'string', maxlength: 255, nullable: false, unique: false },
    plan_nickname: { type: 'string', maxlength: 255, nullable: false },
    plan_interval: { type: 'string', maxlength: 50, nullable: false },
    plan_amount: { type: 'integer', nullable: false },
    // @note: this is longer than originally intended due to a bug - https://github.com/TryGhost/Ghost/pull/15606
    // so we should decide whether we should reduce it down in the future
    plan_currency: { type: 'string', maxlength: 191, nullable: false },
  },
  members_current_subscription: {
    member_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      primary: true,
      references: 'members.id',
      cascadeDelete: true,
    },
    subscription_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      unique: true,
      references: 'members_stripe_customers_subscriptions.id',
      cascadeDelete: true,
    },
  },
  members_subscription_created_events: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    created_at: { type: 'dateTime', nullable: false },
    member_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      references: 'members.id',
      cascadeDelete: true,
    },
    subscription_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      references: 'members_stripe_customers_subscriptions.id',
      cascadeDelete: true,
    },
    // attribution values from ghost-history (member attribution tracking script)
    attribution_id: { type: 'string', maxlength: 24, nullable: true, index: true },
    attribution_type: {
      type: 'string',
      maxlength: 50,
      nullable: true,
      validations: {
        isIn: [['url', 'post', 'page', 'author', 'tag']],
      },
    },
    attribution_url: { type: 'string', maxlength: 2000, nullable: true },
    // referrer values from browser, processed by our referrerParser library
    referrer_source: { type: 'string', maxlength: 191, nullable: true },
    referrer_medium: { type: 'string', maxlength: 191, nullable: true },
    referrer_url: { type: 'string', maxlength: 2000, nullable: true },
    // raw values from URL query parameters
    utm_source: { type: 'string', maxlength: 191, nullable: true },
    utm_medium: { type: 'string', maxlength: 191, nullable: true },
    utm_campaign: { type: 'string', maxlength: 191, nullable: true },
    utm_term: { type: 'string', maxlength: 191, nullable: true },
    utm_content: { type: 'string', maxlength: 191, nullable: true },
    batch_id: { type: 'string', maxlength: 24, nullable: true },
  },
  offer_redemptions: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    offer_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      references: 'offers.id',
      cascadeDelete: true,
    },
    member_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      references: 'members.id',
      cascadeDelete: true,
    },
    subscription_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      references: 'members_stripe_customers_subscriptions.id',
      cascadeDelete: true,
    },
    created_at: { type: 'dateTime', nullable: false },
  },
  members_subscribe_events: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    member_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      unique: false,
      references: 'members.id',
      cascadeDelete: true,
    },
    subscribed: { type: 'boolean', nullable: false, defaultTo: true },
    created_at: { type: 'dateTime', nullable: false },
    source: {
      type: 'string',
      maxlength: 50,
      nullable: true,
      validations: {
        isIn: [['member', 'import', 'system', 'api', 'admin']],
      },
    },
    newsletter_id: {
      type: 'string',
      maxlength: 24,
      nullable: true,
      references: 'newsletters.id',
      cascadeDelete: false,
    },
    '@@INDEXES@@': [['newsletter_id', 'created_at']],
  },
  machine_payment_events: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    post_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      references: 'posts.id',
      cascadeDelete: true,
    },
    amount: { type: 'integer', nullable: false },
    currency: { type: 'string', maxlength: 50, nullable: false },
    protocol: { type: 'string', maxlength: 50, nullable: false },
    method: { type: 'string', maxlength: 50, nullable: false },
    stripe_payment_intent_id: { type: 'string', maxlength: 255, nullable: true, unique: true },
    reference: { type: 'string', maxlength: 255, nullable: false },
    created_at: { type: 'dateTime', nullable: false },
    '@@UNIQUE_CONSTRAINTS@@': [['protocol', 'reference']],
  },
  donation_payment_events: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    name: { type: 'string', maxlength: 191, nullable: true },
    email: {
      type: 'string',
      maxlength: 191,
      nullable: false,
      unique: false,
      validations: { isEmail: true },
    },
    member_id: {
      type: 'string',
      maxlength: 24,
      nullable: true,
      unique: false,
      references: 'members.id',
      setNullDelete: true,
    },
    amount: { type: 'integer', nullable: false },
    currency: { type: 'string', maxlength: 50, nullable: false },
    stripe_checkout_session_id: { type: 'string', maxlength: 255, nullable: true, unique: true },
    // attribution values from ghost-history (member attribution tracking script)
    attribution_id: { type: 'string', maxlength: 24, nullable: true },
    attribution_type: {
      type: 'string',
      maxlength: 50,
      nullable: true,
      validations: {
        isIn: [['url', 'post', 'page', 'author', 'tag']],
      },
    },
    attribution_url: { type: 'string', maxlength: 2000, nullable: true },
    // referrer values from browser, processed by our referrerParser library
    referrer_source: { type: 'string', maxlength: 191, nullable: true },
    referrer_medium: { type: 'string', maxlength: 191, nullable: true },
    referrer_url: { type: 'string', maxlength: 2000, nullable: true },
    // raw values from URL query parameters
    utm_source: { type: 'string', maxlength: 191, nullable: true },
    utm_medium: { type: 'string', maxlength: 191, nullable: true },
    utm_campaign: { type: 'string', maxlength: 191, nullable: true },
    utm_term: { type: 'string', maxlength: 191, nullable: true },
    utm_content: { type: 'string', maxlength: 191, nullable: true },
    created_at: { type: 'dateTime', nullable: false },
    donation_message: { type: 'string', maxlength: 255, nullable: true }, // https://docs.stripe.com/payments/checkout/custom-fields
  },
  stripe_products: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    product_id: {
      type: 'string',
      maxlength: 24,
      nullable: true,
      unique: false,
      references: 'products.id',
    },
    stripe_product_id: { type: 'string', maxlength: 255, nullable: false, unique: true },
    created_at: { type: 'dateTime', nullable: false },
    updated_at: { type: 'dateTime', nullable: true },
  },
  stripe_prices: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    stripe_price_id: { type: 'string', maxlength: 255, nullable: false, unique: true },
    stripe_product_id: {
      type: 'string',
      maxlength: 255,
      nullable: false,
      unique: false,
      references: 'stripe_products.stripe_product_id',
    },
    active: { type: 'boolean', nullable: false },
    nickname: { type: 'string', maxlength: 255, nullable: true },
    // @note: this is longer than originally intended due to a bug - https://github.com/TryGhost/Ghost/pull/15606
    // so we should decide whether we should reduce it down in the future
    currency: { type: 'string', maxlength: 191, nullable: false },
    amount: { type: 'integer', nullable: false },
    type: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      defaultTo: 'recurring',
      validations: { isIn: [['recurring', 'one_time', 'donation']] },
    },
    interval: { type: 'string', maxlength: 50, nullable: true },
    description: { type: 'string', maxlength: 191, nullable: true },
    created_at: { type: 'dateTime', nullable: false },
    updated_at: { type: 'dateTime', nullable: true },
  },
  // The site-wide Stripe Checkout config. It is a single row found by its slug, so the first
  // save inserts it and later saves update it. Each part with settings of Stripe's own has its
  // own JSON column, which is null until that part is set. Which tiers ask for what checkout
  // collects into custom fields, and the countries a shipping address must be in, are tier
  // requirements.
  stripe_checkout_config: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    slug: { type: 'string', maxlength: 191, nullable: false, unique: true },
    design: { type: 'text', maxlength: 65535, nullable: true },
    created_at: { type: 'dateTime', nullable: false },
    updated_at: { type: 'dateTime', nullable: true },
  },
  actions: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    resource_id: { type: 'string', maxlength: 24, nullable: true },
    resource_type: { type: 'string', maxlength: 50, nullable: false },
    actor_id: { type: 'string', maxlength: 24, nullable: false },
    actor_type: { type: 'string', maxlength: 50, nullable: false },
    // @NOTE: The event column contains short buzzwords e.g. subscribed, started, added, deleted, edited etc.
    //        We already store and require the target resource type. No need to remember e.g. post.edited
    event: { type: 'string', maxlength: 50, nullable: false },
    // @NOTE: The context object can be used to store information about an action e.g. diffs, meta
    context: { type: 'text', maxlength: 1000000000, nullable: true },
    created_at: { type: 'dateTime', nullable: false },
    '@@INDEXES@@': [['resource_type', 'resource_id']],
  },
  emails: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    post_id: { type: 'string', maxlength: 24, nullable: false, index: true, unique: true },
    uuid: { type: 'string', maxlength: 36, nullable: false, validations: { isUUID: true } },
    status: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      defaultTo: 'pending',
      validations: { isIn: [['pending', 'submitting', 'submitted', 'failed']] },
    },
    recipient_filter: {
      type: 'text',
      maxlength: 1000000000,
      nullable: false,
    },
    error: { type: 'string', maxlength: 2000, nullable: true },
    error_data: { type: 'text', maxlength: 1000000000, fieldtype: 'long', nullable: true },
    email_count: { type: 'integer', nullable: false, unsigned: true, defaultTo: 0 },
    csd_email_count: { type: 'integer', nullable: true, unsigned: true },
    preflight_email_count: { type: 'integer', nullable: true, unsigned: true },
    candidate_count: { type: 'integer', nullable: true, unsigned: true },
    preparation_excluded_count: { type: 'integer', nullable: true, unsigned: true },
    prepared_at: { type: 'dateTime', nullable: true },
    delivered_count: { type: 'integer', nullable: false, unsigned: true, defaultTo: 0 },
    opened_count: { type: 'integer', nullable: false, unsigned: true, defaultTo: 0 },
    failed_count: { type: 'integer', nullable: false, unsigned: true, defaultTo: 0 },
    subject: { type: 'string', maxlength: 300, nullable: true },
    from: { type: 'string', maxlength: 2000, nullable: true },
    reply_to: { type: 'string', maxlength: 2000, nullable: true },
    html: { type: 'text', maxlength: 1000000000, fieldtype: 'long', nullable: true },
    plaintext: { type: 'text', maxlength: 1000000000, fieldtype: 'long', nullable: true },
    source: { type: 'text', maxlength: 1000000000, fieldtype: 'long', nullable: true },
    source_type: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      defaultTo: 'html',
      validations: { isIn: [['html', 'lexical', 'mobiledoc']] },
    },
    track_opens: { type: 'boolean', nullable: false, defaultTo: false },
    track_clicks: { type: 'boolean', nullable: false, defaultTo: false },
    feedback_enabled: { type: 'boolean', nullable: false, defaultTo: false },
    submitted_at: { type: 'dateTime', nullable: false },
    newsletter_id: { type: 'string', maxlength: 24, nullable: true, references: 'newsletters.id' },
    created_at: { type: 'dateTime', nullable: false },
    updated_at: { type: 'dateTime', nullable: true },
  },
  email_batches: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    email_id: { type: 'string', maxlength: 24, nullable: false, references: 'emails.id' },
    mailgun_message_id: { type: 'string', maxlength: 255, nullable: true },
    fallback_sending_domain: { type: 'boolean', nullable: false, defaultTo: false },
    status: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      defaultTo: 'pending',
      validations: { isIn: [['pending', 'submitting', 'submitted', 'failed']] },
    },
    member_segment: { type: 'text', maxlength: 2000, nullable: true },
    recipient_count: { type: 'integer', nullable: true, unsigned: true },
    submission_excluded_count: { type: 'integer', nullable: true, unsigned: true },
    submitted_count: { type: 'integer', nullable: true, unsigned: true },
    error_status_code: { type: 'integer', nullable: true, unsigned: true },
    error_message: { type: 'string', maxlength: 2000, nullable: true },
    error_data: { type: 'text', maxlength: 1000000000, fieldtype: 'long', nullable: true },
    created_at: { type: 'dateTime', nullable: false },
    updated_at: { type: 'dateTime', nullable: false },
  },
  email_recipients: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    email_id: { type: 'string', maxlength: 24, nullable: false, references: 'emails.id' },
    member_id: { type: 'string', maxlength: 24, nullable: false },
    batch_id: { type: 'string', maxlength: 24, nullable: false, references: 'email_batches.id' },
    processed_at: { type: 'dateTime', nullable: true },
    delivered_at: { type: 'dateTime', nullable: true },
    opened_at: { type: 'dateTime', nullable: true },
    failed_at: { type: 'dateTime', nullable: true },
    member_uuid: { type: 'string', maxlength: 36, nullable: false },
    member_email: { type: 'string', maxlength: 191, nullable: false },
    member_name: { type: 'string', maxlength: 191, nullable: true },
    '@@INDEXES@@': [
      ['email_id', 'member_email'],
      ['email_id', 'delivered_at'],
      ['email_id', 'opened_at'],
      ['email_id', 'failed_at'],
      ['member_id', 'opened_at', 'email_id'],
      ['member_id', 'email_id', 'opened_at'],
    ],
  },
  email_recipient_failures: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    email_id: { type: 'string', maxlength: 24, nullable: false, references: 'emails.id' },
    member_id: { type: 'string', maxlength: 24, nullable: true },
    email_recipient_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      references: 'email_recipients.id',
    },
    code: { type: 'integer', nullable: false, unsigned: true },
    enhanced_code: { type: 'string', maxlength: 50, nullable: true },
    message: { type: 'string', maxlength: 2000, nullable: false },
    severity: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      defaultTo: 'permanent',
      validations: { isIn: [['temporary', 'permanent']] },
    },
    failed_at: { type: 'dateTime', nullable: false },
    event_id: { type: 'string', maxlength: 255, nullable: true },
  },
  tokens: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    token: { type: 'string', maxlength: 32, nullable: false, index: true },
    uuid: {
      type: 'string',
      maxlength: 36,
      nullable: false,
      unique: true,
      validations: { isUUID: true },
    },
    data: { type: 'string', maxlength: 2000, nullable: true },
    created_at: { type: 'dateTime', nullable: false },
    updated_at: { type: 'dateTime', nullable: true },
    first_used_at: { type: 'dateTime', nullable: true },
    used_count: { type: 'integer', nullable: false, unsigned: true, defaultTo: 0 },
    otc_used_count: { type: 'integer', nullable: false, unsigned: true, defaultTo: 0 },
  },
  snippets: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    name: { type: 'string', maxlength: 191, nullable: false, unique: true },
    mobiledoc: { type: 'text', maxlength: 1000000000, fieldtype: 'long', nullable: false },
    lexical: { type: 'text', maxlength: 1000000000, fieldtype: 'long', nullable: true },
    created_at: { type: 'dateTime', nullable: false },
    updated_at: { type: 'dateTime', nullable: true },
  },
  custom_theme_settings: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    theme: { type: 'string', maxlength: 191, nullable: false },
    key: { type: 'string', maxlength: 191, nullable: false },
    type: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      validations: {
        isIn: [['select', 'boolean', 'color', 'text', 'image']],
      },
    },
    value: { type: 'text', maxlength: 65535, nullable: true },
  },
  members_newsletters: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    member_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      references: 'members.id',
      cascadeDelete: true,
    },
    newsletter_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      references: 'newsletters.id',
      cascadeDelete: true,
    },
    '@@INDEXES@@': [
      ['newsletter_id', 'member_id'],
      ['member_id', 'newsletter_id'],
    ],
  },
  comments: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    post_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      unique: false,
      references: 'posts.id',
      cascadeDelete: true,
    },
    member_id: {
      type: 'string',
      maxlength: 24,
      nullable: true,
      unique: false,
      references: 'members.id',
      setNullDelete: true,
    },
    parent_id: {
      type: 'string',
      maxlength: 24,
      nullable: true,
      unique: false,
      references: 'comments.id',
      cascadeDelete: true,
    },
    in_reply_to_id: {
      type: 'string',
      maxlength: 24,
      nullable: true,
      unique: false,
      references: 'comments.id',
      setNullDelete: true,
    },
    status: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      defaultTo: 'published',
      validations: { isIn: [['published', 'hidden', 'deleted']] },
    },
    html: { type: 'text', maxlength: 1000000000, fieldtype: 'long', nullable: true },
    edited_at: { type: 'dateTime', nullable: true },
    pinned_at: { type: 'dateTime', nullable: true },
    created_at: { type: 'dateTime', nullable: false },
    updated_at: { type: 'dateTime', nullable: false },
    '@@INDEXES@@': [
      ['post_id', 'parent_id', 'pinned_at'],
      ['created_at'],
      ['created_at', 'status', 'member_id', 'post_id'],
      ['status'],
      ['in_reply_to_id', 'status'],
      ['parent_id', 'in_reply_to_id', 'status'],
    ],
  },
  comment_likes: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    comment_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      unique: false,
      references: 'comments.id',
      cascadeDelete: true,
    },
    member_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      unique: false,
      references: 'members.id',
      cascadeDelete: true,
    },
    score: { type: 'integer', nullable: false, defaultTo: 1 },
    created_at: { type: 'dateTime', nullable: false },
    updated_at: { type: 'dateTime', nullable: false },
  },
  comment_reports: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    comment_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      unique: false,
      references: 'comments.id',
      cascadeDelete: true,
    },
    member_id: {
      type: 'string',
      maxlength: 24,
      nullable: true,
      unique: false,
      references: 'members.id',
      setNullDelete: true,
    },
    created_at: { type: 'dateTime', nullable: false },
    updated_at: { type: 'dateTime', nullable: false },
  },
  jobs: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    name: { type: 'string', maxlength: 191, nullable: false, unique: true },
    status: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      defaultTo: 'queued',
      validations: { isIn: [['started', 'finished', 'failed', 'queued']] },
    },
    started_at: { type: 'dateTime', nullable: true },
    finished_at: { type: 'dateTime', nullable: true },
    created_at: { type: 'dateTime', nullable: false },
    updated_at: { type: 'dateTime', nullable: true },
    metadata: { type: 'string', maxlength: 2000, nullable: true },
    queue_entry: { type: 'integer', nullable: true, unsigned: true },
  },
  members_feedback: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    score: { type: 'integer', nullable: false, unsigned: true, defaultTo: 0 },
    member_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      references: 'members.id',
      cascadeDelete: true,
    },
    post_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      references: 'posts.id',
      cascadeDelete: true,
    },
    created_at: { type: 'dateTime', nullable: false },
    updated_at: { type: 'dateTime', nullable: true },
  },
  suppressions: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    email: {
      type: 'string',
      maxlength: 191,
      nullable: false,
      unique: true,
      validations: { isEmail: true },
    },
    email_id: { type: 'string', maxlength: 24, nullable: true, references: 'emails.id' },
    reason: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      validations: {
        isIn: [['spam', 'bounce']],
      },
    },
    created_at: { type: 'dateTime', nullable: false },
  },
  email_spam_complaint_events: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    member_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      references: 'members.id',
      cascadeDelete: true,
    },
    email_id: { type: 'string', maxlength: 24, nullable: false, references: 'emails.id' },
    email_address: {
      type: 'string',
      maxlength: 191,
      nullable: false,
      unique: false,
      validations: { isEmail: true },
    },
    created_at: { type: 'dateTime', nullable: false },
    '@@UNIQUE_CONSTRAINTS@@': [['email_id', 'member_id']],
  },
  mentions: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    source: { type: 'string', maxlength: 2000, nullable: false },
    source_title: { type: 'string', maxlength: 2000, nullable: true },
    source_site_title: { type: 'string', maxlength: 2000, nullable: true },
    source_excerpt: { type: 'string', maxlength: 2000, nullable: true },
    source_author: { type: 'string', maxlength: 2000, nullable: true },
    source_featured_image: { type: 'string', maxlength: 2000, nullable: true },
    source_favicon: { type: 'string', maxlength: 2000, nullable: true },
    target: { type: 'string', maxlength: 2000, nullable: false },
    resource_id: { type: 'string', maxlength: 24, nullable: true },
    resource_type: { type: 'string', maxlength: 50, nullable: true },
    created_at: { type: 'dateTime', nullable: false },
    payload: { type: 'text', maxlength: 65535, nullable: true },
    deleted: { type: 'boolean', nullable: false, defaultTo: false },
    verified: { type: 'boolean', nullable: false, defaultTo: false },
    revalidation_failure_count: { type: 'integer', nullable: false, unsigned: true, defaultTo: 0 },
  },
  milestones: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    type: { type: 'string', maxlength: 24, nullable: false },
    value: { type: 'integer', nullable: false },
    currency: { type: 'string', maxlength: 24, nullable: true },
    created_at: { type: 'dateTime', nullable: false },
    email_sent_at: { type: 'dateTime', nullable: true },
  },
  collections: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    title: { type: 'string', maxlength: 191, nullable: false },
    slug: { type: 'string', maxlength: 191, nullable: false, unique: true },
    description: { type: 'string', maxlength: 2000, nullable: true },
    type: { type: 'string', maxlength: 50, nullable: false },
    filter: { type: 'text', maxlength: 1000000000, nullable: true },
    feature_image: { type: 'string', maxlength: 2000, nullable: true },
    created_at: { type: 'dateTime', nullable: false },
    updated_at: { type: 'dateTime', nullable: true },
  },
  collections_posts: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    collection_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      references: 'collections.id',
      cascadeDelete: true,
    },
    post_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      references: 'posts.id',
      cascadeDelete: true,
    },
    sort_order: { type: 'integer', nullable: false, unsigned: true, defaultTo: 0 },
  },
  recommendations: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    url: { type: 'string', maxlength: 2000, nullable: false },
    title: { type: 'string', maxlength: 2000, nullable: false },
    excerpt: { type: 'string', maxlength: 2000, nullable: true },
    featured_image: { type: 'string', maxlength: 2000, nullable: true },
    favicon: { type: 'string', maxlength: 2000, nullable: true },
    description: { type: 'string', maxlength: 2000, nullable: true },
    one_click_subscribe: { type: 'boolean', nullable: false, defaultTo: false },
    created_at: { type: 'dateTime', nullable: false },
    updated_at: { type: 'dateTime', nullable: true },
  },
  recommendation_click_events: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    recommendation_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      references: 'recommendations.id',
      unique: false,
      cascadeDelete: true,
    },
    member_id: {
      type: 'string',
      maxlength: 24,
      nullable: true,
      references: 'members.id',
      unique: false,
      setNullDelete: true,
    },
    created_at: { type: 'dateTime', nullable: false },
  },
  recommendation_subscribe_events: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    recommendation_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      references: 'recommendations.id',
      unique: false,
      cascadeDelete: true,
    },
    member_id: {
      type: 'string',
      maxlength: 24,
      nullable: true,
      references: 'members.id',
      unique: false,
      setNullDelete: true,
    },
    created_at: { type: 'dateTime', nullable: false },
  },
  outbox: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    event_type: { type: 'string', maxlength: 50, nullable: false },
    status: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      defaultTo: 'pending',
      validations: { isIn: [['pending', 'processing', 'failed', 'completed']] },
    },
    payload: { type: 'text', maxlength: 65535, nullable: false },
    created_at: { type: 'dateTime', nullable: false },
    updated_at: { type: 'dateTime', nullable: true },
    retry_count: { type: 'integer', nullable: false, unsigned: true, defaultTo: 0 },
    last_retry_at: { type: 'dateTime', nullable: true },
    message: { type: 'string', maxlength: 2000, nullable: true },
    '@@INDEXES@@': [['event_type', 'status', 'created_at']],
  },
  email_design_settings: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    slug: { type: 'string', maxlength: 191, nullable: false, unique: true },
    background_color: { type: 'string', maxlength: 50, nullable: false, defaultTo: 'light' },
    header_background_color: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      defaultTo: 'transparent',
    },
    header_image: { type: 'string', maxlength: 2000, nullable: true },
    show_header_icon: { type: 'boolean', nullable: false, defaultTo: true },
    show_header_title: { type: 'boolean', nullable: false, defaultTo: true },
    footer_content: { type: 'text', maxlength: 1000000000, nullable: true },
    button_color: { type: 'string', maxlength: 50, nullable: true, defaultTo: 'accent' },
    button_corners: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      defaultTo: 'rounded',
      validations: { isIn: [['square', 'rounded', 'pill']] },
    },
    button_style: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      defaultTo: 'fill',
      validations: { isIn: [['fill', 'outline']] },
    },
    link_color: { type: 'string', maxlength: 50, nullable: true, defaultTo: 'accent' },
    link_style: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      defaultTo: 'underline',
      validations: { isIn: [['underline', 'regular', 'bold']] },
    },
    body_font_category: {
      type: 'string',
      maxlength: 191,
      nullable: false,
      defaultTo: 'sans_serif',
      validations: { isIn: [['serif', 'sans_serif']] },
    },
    // Named "title_*" to match the newsletters table; applies to headings (and post title in newsletters)
    title_font_category: {
      type: 'string',
      maxlength: 191,
      nullable: false,
      defaultTo: 'sans_serif',
      validations: { isIn: [['serif', 'sans_serif']] },
    },
    title_font_weight: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      defaultTo: 'bold',
      validations: { isIn: [['normal', 'medium', 'semibold', 'bold']] },
    },
    image_corners: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      defaultTo: 'square',
      validations: { isIn: [['square', 'rounded']] },
    },
    divider_color: { type: 'string', maxlength: 50, nullable: true },
    section_title_color: { type: 'string', maxlength: 50, nullable: true },
    show_badge: { type: 'boolean', nullable: false, defaultTo: true },
    sender_name: { type: 'string', maxlength: 191, nullable: true },
    sender_email: {
      type: 'string',
      maxlength: 191,
      nullable: true,
      validations: { isEmail: true },
    },
    sender_reply_to: {
      type: 'string',
      maxlength: 191,
      nullable: true,
      validations: { isEmail: true },
    },
    created_at: { type: 'dateTime', nullable: false },
    updated_at: { type: 'dateTime', nullable: true },
  },
  automations: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    status: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      defaultTo: 'inactive',
      validations: { isIn: [['active', 'inactive', 'archived']] },
    },
    name: { type: 'string', maxlength: 191, nullable: false },
    description: { type: 'string', maxlength: 2000, nullable: false, defaultTo: '' },
    slug: { type: 'string', maxlength: 191, nullable: true, unique: true },
    created_at: { type: 'dateTime', nullable: false },
    updated_at: { type: 'dateTime', nullable: true },
  },
  automation_trigger_rules: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    automation_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      references: 'automations.id',
      cascadeDelete: true,
    },
    trigger_type: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      validations: {
        isIn: [
          ['free_signup', 'paid_subscription_started', 'paid_subscription_changed', 'label_added'],
        ],
      },
    },
    scope: {
      type: 'string',
      maxlength: 50,
      nullable: true,
      validations: { isIn: [['any_paid_tier', 'specific_paid_tier', 'free']] },
    },
    direction: {
      type: 'string',
      maxlength: 50,
      nullable: true,
      validations: { isIn: [['from', 'to']] },
    },
    product_id: {
      type: 'string',
      maxlength: 24,
      nullable: true,
      references: 'products.id',
      cascadeDelete: true,
    },
    label_id: {
      type: 'string',
      maxlength: 24,
      nullable: true,
      references: 'labels.id',
      restrictDelete: true,
    },
    created_at: { type: 'dateTime', nullable: false },
    // Note that this UNIQUE constraint allows duplicates if `product_id` is NULL. This is intentional.
    '@@UNIQUE_CONSTRAINTS@@': [['automation_id', 'product_id']],
  },
  automation_actions: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    created_at: { type: 'dateTime', nullable: false },
    updated_at: { type: 'dateTime', nullable: false },
    deleted_at: { type: 'dateTime', nullable: true },
    automation_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      references: 'automations.id',
      restrictDelete: true,
    },
    type: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      validations: { isIn: [['wait', 'send_email']] },
    },
  },
  automation_action_revisions: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    created_at: { type: 'dateTime', nullable: false },
    action_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      references: 'automation_actions.id',
      restrictDelete: true,
    },
    wait_hours: { type: 'integer', nullable: true, unsigned: true },
    email_subject: { type: 'string', maxlength: 300, nullable: true },
    email_lexical: { type: 'text', maxlength: 1000000000, fieldtype: 'long', nullable: true },
    email_design_setting_id: {
      type: 'string',
      maxlength: 24,
      nullable: true,
      references: 'email_design_settings.id',
      setNullDelete: true,
    },
    email_sent_count: { type: 'integer', nullable: true, unsigned: true },
    email_opened_count: { type: 'integer', nullable: true, unsigned: true },
    email_clicked_count: { type: 'integer', nullable: true, unsigned: true },
    '@@UNIQUE_CONSTRAINTS@@': [['created_at', 'action_id']],
  },
  redirects: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    from: { type: 'string', maxlength: 191, nullable: false, index: true },
    to: { type: 'string', maxlength: 2000, nullable: false },
    post_id: {
      type: 'string',
      maxlength: 24,
      nullable: true,
      unique: false,
      references: 'posts.id',
      setNullDelete: true,
    },
    automation_action_revision_id: {
      type: 'string',
      maxlength: 24,
      nullable: true,
      references: 'automation_action_revisions.id',
      setNullDelete: true,
    },
    to_hash: { type: 'binary', maxlength: 32, nullable: true },
    created_at: { type: 'dateTime', nullable: false },
    updated_at: { type: 'dateTime', nullable: true },
    '@@UNIQUE_CONSTRAINTS@@': [['automation_action_revision_id', 'to_hash']],
  },
  members_click_events: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    member_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      references: 'members.id',
      cascadeDelete: true,
    },
    redirect_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      references: 'redirects.id',
      cascadeDelete: true,
    },
    created_at: { type: 'dateTime', nullable: false },
  },
  automation_action_edges: {
    source_action_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      references: 'automation_actions.id',
      restrictDelete: true,
    },
    target_action_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      references: 'automation_actions.id',
      restrictDelete: true,
    },
    '@@PRIMARY_KEY@@': ['source_action_id', 'target_action_id'],
  },
  automation_runs: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    created_at: { type: 'dateTime', nullable: false },
    updated_at: { type: 'dateTime', nullable: false },
    automation_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      references: 'automations.id',
      restrictDelete: true,
    },
    member_id: {
      type: 'string',
      maxlength: 24,
      nullable: true,
      references: 'members.id',
      setNullDelete: true,
      index: true,
    },
    member_email: {
      type: 'string',
      maxlength: 191,
      nullable: false,
      validations: { isEmail: true },
    },
    '@@INDEXES@@': [
      ['automation_id', 'created_at'],
      ['automation_id', 'member_id'],
      ['updated_at'],
    ],
  },
  automation_run_steps: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    created_at: { type: 'dateTime', nullable: false },
    updated_at: { type: 'dateTime', nullable: false },
    automation_run_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      references: 'automation_runs.id',
      restrictDelete: true,
    },
    automation_action_revision_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      references: 'automation_action_revisions.id',
      restrictDelete: true,
    },
    priority: { type: 'integer', nullable: false, unsigned: true, defaultTo: 10 },
    ready_at: { type: 'dateTime', nullable: false },
    step_attempts: { type: 'integer', nullable: false, unsigned: true, defaultTo: 0 },
    started_at: { type: 'dateTime', nullable: true },
    finished_at: { type: 'dateTime', nullable: true },
    status: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      defaultTo: 'pending',
      validations: {
        isIn: [
          [
            'pending',
            'automation disabled',
            'failed',
            'finished',
            'member changed status',
            'member changed tier',
            'member label removed',
            'member unsubscribed',
          ],
        ],
      },
    },
    locked_by: { type: 'string', maxlength: 191, nullable: true },
    locked_at: { type: 'dateTime', nullable: true },
    '@@INDEXES@@': [
      ['status', 'ready_at', 'created_at', 'id'],
      {
        columns: ['status', 'priority', 'ready_at', 'created_at', 'id'],
        indexName: 'automation_run_steps_status_priority_ready_at_index',
      },
      ['updated_at'],
    ],
  },
  welcome_email_automated_emails: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    welcome_email_automation_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      references: 'automations.id',
      constraintName: 'weae_automation_id_foreign',
      cascadeDelete: true,
    },
    next_welcome_email_automated_email_id: {
      type: 'string',
      maxlength: 24,
      nullable: true,
      references: 'welcome_email_automated_emails.id',
      constraintName: 'weae_next_email_id_foreign',
      cascadeDelete: false,
    },
    delay_days: { type: 'integer', nullable: false, unsigned: true },
    subject: { type: 'string', maxlength: 300, nullable: false },
    lexical: { type: 'text', maxlength: 1000000000, fieldtype: 'long', nullable: true },
    sender_name: { type: 'string', maxlength: 191, nullable: true },
    sender_email: {
      type: 'string',
      maxlength: 191,
      nullable: true,
      validations: { isEmail: true },
    },
    sender_reply_to: {
      type: 'string',
      maxlength: 191,
      nullable: true,
      validations: { isEmail: true },
    },
    email_design_setting_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      references: 'email_design_settings.id',
    },
    created_at: { type: 'dateTime', nullable: false },
    updated_at: { type: 'dateTime', nullable: true },
  },
  welcome_email_automation_runs: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    welcome_email_automation_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      references: 'automations.id',
      constraintName: 'wear_automation_id_foreign',
      cascadeDelete: true,
    },
    member_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      references: 'members.id',
      constraintName: 'wear_member_id_foreign',
      cascadeDelete: true,
    },
    next_welcome_email_automated_email_id: {
      type: 'string',
      maxlength: 24,
      nullable: true,
      references: 'welcome_email_automated_emails.id',
      constraintName: 'wear_next_email_id_foreign',
      cascadeDelete: false,
    },
    ready_at: { type: 'dateTime', nullable: true },
    step_started_at: { type: 'dateTime', nullable: true },
    step_attempts: { type: 'integer', unsigned: true, nullable: false, defaultTo: 0 },
    exit_reason: {
      type: 'string',
      maxlength: 50,
      nullable: true,
      validations: {
        isIn: [
          [
            'email send failed',
            'member unsubscribed',
            'member changed status',
            'finished',
            'automation disabled',
          ],
        ],
      },
    },
    created_at: { type: 'dateTime', nullable: false },
    updated_at: { type: 'dateTime', nullable: true },
    '@@INDEXES@@': [['ready_at']],
  },
  automated_email_recipients: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    automated_email_id: {
      type: 'string',
      maxlength: 24,
      nullable: true,
      references: 'welcome_email_automated_emails.id',
    },
    automation_action_revision_id: {
      type: 'string',
      maxlength: 24,
      nullable: true,
      references: 'automation_action_revisions.id',
    },
    automation_run_step_id: {
      type: 'string',
      maxlength: 24,
      nullable: true,
      references: 'automation_run_steps.id',
    },
    member_id: { type: 'string', maxlength: 24, nullable: false, index: true },
    member_uuid: { type: 'string', maxlength: 36, nullable: false },
    member_email: { type: 'string', maxlength: 191, nullable: false },
    member_name: { type: 'string', maxlength: 191, nullable: true },
    mailgun_message_id: { type: 'string', maxlength: 1000, nullable: true },
    delivered_at: { type: 'dateTime', nullable: true },
    opened_at: { type: 'dateTime', nullable: true },
    clicked_at: { type: 'dateTime', nullable: true },
    track_opens: { type: 'boolean', nullable: false, defaultTo: false },
    track_clicks: { type: 'boolean', nullable: false, defaultTo: false },
    created_at: { type: 'dateTime', nullable: false },
    updated_at: { type: 'dateTime', nullable: true },
    '@@INDEXES@@': [
      // `mailgun_message_id` is too long for a MySQL index, so we use a
      // prefix.
      //
      // We choose 31 because Mailgun message IDs look like this:
      //
      //     20200420080647.ab01cd02ef03ba04@mailgun.domain.example
      //     YYYYMMDDHHMMSS.RANDOM-HEX-BYTES@DOMAIN
      //
      // That first part is unlikely to have conflicts, so let's use
      // that. This index is for performance, not uniqueness, so it's
      // okay if there's a conflict.
      //
      // Note that this prefix index only happens for MySQL. SQLite
      // indexes the full value.
      { columns: ['mailgun_message_id'], length: 31 },
    ],
  },
  gifts: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    token: { type: 'string', maxlength: 48, nullable: false, unique: true },

    buyer_email: { type: 'string', maxlength: 191, nullable: true, validations: { isEmail: true } },
    buyer_member_id: {
      type: 'string',
      maxlength: 24,
      nullable: true,
      unique: false,
      references: 'members.id',
      setNullDelete: true,
    },
    buyer_name: { type: 'string', maxlength: 191, nullable: true },
    recipient_name: { type: 'string', maxlength: 191, nullable: true },
    personal_message: { type: 'text', maxlength: 500, nullable: true },

    redeemer_member_id: {
      type: 'string',
      maxlength: 24,
      nullable: true,
      unique: false,
      references: 'members.id',
      setNullDelete: true,
    },

    tier_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      unique: false,
      references: 'products.id',
    },
    cadence: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      validations: {
        isIn: [['month', 'year']],
      },
    },
    duration: { type: 'integer', nullable: false, unsigned: true },

    currency: { type: 'string', maxlength: 50, nullable: false },
    amount: { type: 'integer', nullable: false, unsigned: true },

    stripe_checkout_session_id: { type: 'string', maxlength: 255, nullable: true, unique: true },
    stripe_payment_intent_id: { type: 'string', maxlength: 255, nullable: true, unique: true },

    checkout_started_at: { type: 'dateTime', nullable: true },
    consumes_at: { type: 'dateTime', nullable: true },
    expires_at: { type: 'dateTime', nullable: true },

    status: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      validations: {
        isIn: [['payment_pending', 'purchased', 'redeemed', 'consumed', 'expired', 'refunded']],
      },
    },
    purchased_at: { type: 'dateTime', nullable: true },
    redeemed_at: { type: 'dateTime', nullable: true },
    consumed_at: { type: 'dateTime', nullable: true },
    expired_at: { type: 'dateTime', nullable: true },
    refunded_at: { type: 'dateTime', nullable: true },
    consumes_soon_reminder_sent_at: { type: 'dateTime', nullable: true },
    '@@INDEXES@@': [
      ['status', 'consumes_at'],
      ['status', 'expires_at'],
      ['status', 'checkout_started_at'],
    ],
  },
  gift_deliveries: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    gift_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      unique: true,
      references: 'gifts.id',
      cascadeDelete: true,
    },
    recipient_email: {
      type: 'string',
      maxlength: 191,
      nullable: false,
      validations: { isEmail: true },
    },
    status: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      defaultTo: 'pending',
      validations: {
        isIn: [['pending', 'sending', 'sent', 'failed', 'cancelled']],
      },
    },
    scheduled_at: { type: 'dateTime', nullable: true },
    started_at: { type: 'dateTime', nullable: true },
    email_sent_at: { type: 'dateTime', nullable: true },
    email_provider_message_id: { type: 'string', maxlength: 1000, nullable: true },
    outcome: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      defaultTo: 'unknown',
      validations: {
        isIn: [['unknown', 'delivered', 'temporary_failed', 'permanent_failed']],
      },
    },
    outcome_at: { type: 'dateTime', nullable: true },
    outcome_error: { type: 'text', maxlength: 65535, nullable: true },
    '@@INDEXES@@': [
      ['status', 'started_at'],
      ['status', 'scheduled_at'],
      { columns: ['email_provider_message_id'], length: 31 },
    ],
  },
  tinybird_syncs: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    table_name: { type: 'string', maxlength: 191, nullable: false, unique: true },
    last_synced_updated_at: { type: 'dateTime', nullable: false },
    last_synced_id: { type: 'string', maxlength: 24, nullable: false },
    created_at: { type: 'dateTime', nullable: false },
    updated_at: { type: 'dateTime', nullable: true },
  },
  // One site's approval of one app.
  //
  // A row is never deleted and never revived. Uninstalling ends it, and installing the same
  // app again adds a new row, so every past install stays on record. Who installed or
  // uninstalled an app, and when, is in `actions`.
  app_installations: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    // The ID from the app's manifest. Kept on every row, installed or not.
    app_id: { type: 'string', maxlength: 191, nullable: false, index: true },
    // The same ID until the installation is uninstalled, suspended included, then null.
    // Being unique, it is what lets a site have only one installation per app however two
    // installs race, while any number of ended ones share the null.
    current_app_id: { type: 'string', maxlength: 191, nullable: true, unique: true },
    // The RFC 7638 thumbprint of the identity key the app was installed with. It never
    // changes: a manifest signed with any other key is a different app.
    identity_key_thumbprint: { type: 'string', maxlength: 64, nullable: false },
    status: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      validations: { isIn: [['active', 'suspended', 'uninstalled']] },
    },
    // The approved manifest, which is what runs, and a newer one waiting for approval.
    // Both point into app_installation_manifests. They are plain columns rather than
    // foreign keys, as those rows point back here, and are set in the same transaction.
    manifest_id: { type: 'string', maxlength: 24, nullable: false },
    pending_manifest_id: { type: 'string', maxlength: 24, nullable: true },
    // Goes up on every change to the installation. Open app sessions are pinned to it, so
    // any change ends them.
    revision: { type: 'integer', nullable: false, unsigned: true, defaultTo: 0 },
    created_at: { type: 'dateTime', nullable: false },
    updated_at: { type: 'dateTime', nullable: true },
  },
  // Every manifest an installation has run or been asked to approve.
  //
  // Append-only: a row is added when a manifest becomes an installation's approved or
  // pending one, and never changed, so the site can always tell exactly what was approved.
  app_installation_manifests: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    installation_id: {
      type: 'string',
      maxlength: 24,
      nullable: false,
      references: 'app_installations.id',
    },
    // As wide as the contract's URL limit, which is what refuses a longer one.
    manifest_url: { type: 'string', maxlength: 2000, nullable: false },
    // The validated manifest, as JSON.
    manifest: { type: 'text', maxlength: 65535, nullable: false },
    // SHA-256 of `manifest`, which names its own URL, in hex: what a publisher confirms,
    // and what tells two versions apart without parsing them. Defined by
    // services/app-installations/load-manifest.ts.
    digest: { type: 'string', maxlength: 64, nullable: false },
    // A copy of the app's own icon as a data URL, taken when the row was added, so staff
    // browsers never request it from the app. Null for a named icon. Defined by
    // services/app-installations/fetch-icon.ts.
    icon_data_url: { type: 'text', maxlength: 65535, nullable: true },
    // The RFC 7638 thumbprint of the manifest's backend key. For each app and identity key,
    // every key named on any installation is retired, other than the one named by the newest
    // installation's pending or else approved manifest: a manifest naming one is refused.
    backend_key_thumbprint: { type: 'string', maxlength: 64, nullable: false },
    // How the row was added: the app was installed, an Administrator approved changes, the
    // re-check applied a newer manifest or stored one for approval (`update`), or the
    // re-check lifted a suspension because the app reverted the pending changes (`resume`).
    source: {
      type: 'string',
      maxlength: 50,
      nullable: false,
      validations: { isIn: [['install', 'approval', 'update', 'resume']] },
    },
    // Whether this manifest had changes that needed approval when it was added.
    requires_approval: { type: 'boolean', nullable: false, defaultTo: false },
    // What differs from the manifest approved when the row was added, as JSON: field changes
    // by path and scope changes by scope, which the history shows. An install lists what it
    // grants. Defined by services/app-installations/schema.ts.
    changes: { type: 'text', maxlength: 65535, nullable: false },
    created_at: { type: 'dateTime', nullable: false },
  },
  // What a buyer gave when they started a Stripe Checkout, as JSON, which the Stripe webhook reads
  // back by the id the Checkout session's metadata holds.
  pending_checkouts: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    payload: { type: 'text', maxlength: 65535, nullable: false },
    created_at: { type: 'dateTime', nullable: false },
    expires_at: { type: 'dateTime', nullable: false, index: true },
  },
  jobs_outbox: {
    id: { type: 'string', maxlength: 24, nullable: false, primary: true },
    envelope: { type: 'text', maxlength: 65535, nullable: false },
    created_at: { type: 'dateTime', nullable: false },
    available_at: { type: 'dateTime', nullable: false },
    submitted_at: { type: 'dateTime', nullable: true },
    '@@INDEXES@@': [['submitted_at', 'available_at']],
  },
} as const satisfies Record<string, TableDefinition>;

export default schema;

export type TableName = keyof typeof schema;
