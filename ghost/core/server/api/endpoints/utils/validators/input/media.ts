import type { Frame } from '@tryghost/api-framework';
import { getLimitService } from '../../../../../../legacy-registry/limits';

type UploadFrame = Frame & { file: { size: number } };

module.exports = {
  async upload(apiConfig: unknown, frame: UploadFrame) {
    await getLimitService().errorIfIsOverLimit('uploads', { currentCount: frame.file.size });
  },

  async uploadThumbnail(apiConfig: unknown, frame: UploadFrame) {
    await getLimitService().errorIfIsOverLimit('uploads', { currentCount: frame.file.size });
  },
};
