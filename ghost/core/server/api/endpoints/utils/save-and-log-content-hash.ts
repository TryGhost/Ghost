import crypto from 'node:crypto';
import fs from 'node:fs';
import errors from '@tryghost/errors';
import logging from '@tryghost/logging';

async function hashFile(filePath: string): Promise<{ sha256: string; bytes: number }> {
  const hash = crypto.createHash('sha256');
  let bytes = 0;
  for await (const chunk of fs.createReadStream(filePath)) {
    // Without an encoding the stream yields Buffers; anything else fails the hash, not the upload
    if (!Buffer.isBuffer(chunk)) {
      throw new errors.IncorrectUsageError({
        message: 'Expected the upload to be read as Buffer chunks',
      });
    }
    hash.update(chunk);
    bytes += chunk.length;
  }
  return { sha256: hash.digest('hex'), bytes };
}

/**
 * Runs `save` and logs a content hash of the uploaded file once it succeeds, so we can
 * measure how often the same content is uploaded more than once and what
 * content-addressable storage would save. Duplicates by filename (the `-N` suffix) are a
 * different thing: they miss renamed copies and count unrelated files that share a name.
 *
 * The hash is read alongside the save, so a large upload does not wait for a second read.
 *
 * @param eventName such as `media.upload.saved`
 * @param filePath the upload as received, which may differ from what `save` stores
 * @param save stores the upload and returns its URL
 */
export async function saveAndLogContentHash(
  eventName: string,
  filePath: string,
  save: () => Promise<string>,
): Promise<string> {
  const [url, hashed] = await Promise.all([
    save(),
    hashFile(filePath).catch((err: unknown) => {
      // A failed measurement must not fail the upload
      logging.warn({ err }, 'Could not hash upload');
      return null;
    }),
  ]);

  if (hashed) {
    logging.info({ event: { name: eventName }, ...hashed, url }, 'Upload saved');
  }

  return url;
}
