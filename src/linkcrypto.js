// Login link tokens are stored twice:
//  - as a SHA-256 hash (members.link_hash): used to check logins, as before.
//  - encrypted with AES-256-GCM (members.link_enc): so the owner and admins can view the link again.
// The encryption key never lives in the database. It comes from LINK_KEY (env) or a key file
// next to the database (DATA_DIR/link.key, created automatically). Database backups alone
// therefore contain only unreadable links.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/** Returns a 32-byte key: from LINK_KEY (base64, 32 bytes) or DATA_DIR/link.key (created if missing). */
export function loadLinkKey({ envKey, dataDir }) {
  if (envKey) {
    const k = Buffer.from(envKey, 'base64');
    if (k.length !== 32) throw new Error('LINK_KEY must be 32 bytes, base64-encoded (openssl rand -base64 32)');
    return k;
  }
  const file = path.join(dataDir, 'link.key');
  try {
    const k = Buffer.from(fs.readFileSync(file, 'utf8').trim(), 'base64');
    if (k.length === 32) return k;
    throw new Error(`${file} is not a valid key`);
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  fs.mkdirSync(dataDir, { recursive: true });
  const k = crypto.randomBytes(32);
  // 'wx' = fail if another process created it meanwhile; 0o600 = readable by the app user only
  try {
    fs.writeFileSync(file, k.toString('base64') + '\n', { mode: 0o600, flag: 'wx' });
    return k;
  } catch (e) {
    if (e.code === 'EEXIST') return loadLinkKey({ dataDir });
    throw e;
  }
}

export function encryptToken(token, key) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([c.update(token, 'utf8'), c.final()]);
  return ['v1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), data.toString('base64url')].join(':');
}

/** Returns the token, or null if it can't be decrypted (missing, wrong key, tampered). */
export function decryptToken(stored, key) {
  if (!stored || !key) return null;
  try {
    const [v, iv, tag, data] = stored.split(':');
    if (v !== 'v1') return null;
    const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
    d.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([d.update(Buffer.from(data, 'base64url')), d.final()]).toString('utf8');
  } catch {
    return null;
  }
}
