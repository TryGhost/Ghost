import crypto from 'node:crypto';
import { combineTransactionalMigrations, addSetting } from '../../utils';

// The keypair that signs Explore pings, separate from the members and staff keys.
// PKCS#1 PEM, like the keys the settings model generates for new sites.
const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'pkcs1', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
});

const settings: Array<{ key: string; value: string | null }> = [
  { key: 'explore_public_key', value: publicKey },
  { key: 'explore_private_key', value: privateKey },
  // Empty until the key is rotated
  { key: 'explore_next_private_key', value: null },
  { key: 'explore_previous_public_key', value: null },
];

export default combineTransactionalMigrations(
  ...settings.map(({ key, value }) =>
    addSetting({
      key,
      value,
      type: 'string',
      group: 'core',
    }),
  ),
);
