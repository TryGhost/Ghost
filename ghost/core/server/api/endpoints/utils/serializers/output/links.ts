import type { Frame } from '@tryghost/api-framework';
import type ObjectID from 'bson-objectid';
import type { LinkRecord } from './schemas/api-contracts/admin';

interface PostLink {
  post_id: ObjectID;
  link: { link_id?: ObjectID; from: URL; to: URL; edited: boolean };
  count: { clicks: number };
}

module.exports = {
  bulkEdit(data: unknown, apiConfig: unknown, frame: Frame) {
    frame.response = data;
  },

  // Plain objects, which the response schemas can strip
  browsePost(links: PostLink[], apiConfig: unknown, frame: Frame) {
    frame.response = {
      links: links.map(({ post_id: postId, link, count }): LinkRecord => ({
        post_id: postId.toHexString(),
        link: {
          link_id: String(link.link_id),
          from: link.from.href,
          to: link.to.href,
          edited: link.edited,
        },
        count: { clicks: count.clicks },
      })),
    };
  },
};
