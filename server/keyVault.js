import crypto from 'node:crypto';

const ALGO = 'aes-256-gcm';
const FORMAT_VERSION = 'v1';

/**
 * Resolves the 32-byte AES-256 master key from `BYOK_ENCRYPTION_KEY` (64 hex chars or 32-byte base64).
 * Accepts an explicit override strictly for unit tests.
 */
function resolveMasterKey(overrideHex = null) {
  const raw = (overrideHex ?? process.env.BYOK_ENCRYPTION_KEY ?? '').trim();
  if (!raw) {
    throw new Error('[KeyVault] Missing BYOK_ENCRYPTION_KEY environment variable.');
  }

  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    return Buffer.from(raw, 'hex');
  }

  const b64 = Buffer.from(raw, 'base64');
  if (b64.length === 32) {
    return b64;
  }

  throw new Error('[KeyVault] BYOK_ENCRYPTION_KEY must be 64 hex chars (32 bytes) or 32-byte base64.');
}

/**
 * Encrypts a visitor API key using AES-256-GCM with a fresh 96-bit random IV.
 * Output format: `v1:<iv_b64>:<authTag_b64>:<ciphertext_b64>`.
 */
export function encryptSecret(plaintext, { keyOverride = null } = {}) {
  if (typeof plaintext !== 'string' || plaintext.trim().length < 8) {
    throw new Error('[KeyVault] Secret must be a non-empty string.');
  }
  const key = resolveMasterKey(keyOverride);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGO, key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext.trim(), 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${FORMAT_VERSION}:${iv.toString('base64')}:${authTag.toString('base64')}:${encrypted.toString('base64')}`;
}

/**
 * Decrypts a `v1:...` AES-256-GCM payload and verifies its authentication tag.
 */
export function decryptSecret(payload, { keyOverride = null } = {}) {
  if (typeof payload !== 'string') {
    throw new Error('[KeyVault] Invalid encrypted payload.');
  }
  const parts = payload.split(':');
  if (parts.length !== 4 || parts[0] !== FORMAT_VERSION) {
    throw new Error('[KeyVault] Unsupported encrypted payload format.');
  }

  const key = resolveMasterKey(keyOverride);
  const iv = Buffer.from(parts[1], 'base64');
  const authTag = Buffer.from(parts[2], 'base64');
  const ciphertext = Buffer.from(parts[3], 'base64');

  if (iv.length !== 12 || authTag.length !== 16) {
    throw new Error('[KeyVault] Malformed IV or authentication tag.');
  }

  const decipher = crypto.createDecipheriv(ALGO, key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString('utf8');
}

export function hashToken(token) {
  return crypto.createHash('sha256').update(String(token || '')).digest('hex');
}

export function hashIp(ip) {
  const clean = String(ip || '').trim();
  if (!clean) return null;
  const salt = (process.env.CRON_SECRET || 'synthpolis-ip-salt').slice(0, 16);
  return crypto.createHash('sha256').update(`${salt}:${clean}`).digest('hex');
}

export function generateManageToken() {
  return `sp_mgr_${crypto.randomBytes(24).toString('base64url')}`;
}

export function maskKeyLast4(secret) {
  const s = String(secret || '').trim();
  if (s.length <= 4) return '••••';
  return s.slice(-4);
}
