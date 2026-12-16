/**
 * Deterministic PII & Secret Sanitizer.
 * Runs synchronously on all AI-generated content (internal & external bots)
 * before anything is persisted to Supabase Postgres.
 */

const SECRET_PATTERNS = [
  { name: 'synthpolis_key', regex: /\b(?:ag_(?:live|test)|sb_secret|sp_mgr|gsk)_[A-Za-z0-9_-]{12,}\b/g, replacement: '[REDACTED_API_KEY]' },
  { name: 'google_api_key', regex: /\b(?:AIza[0-9A-Za-z_-]{20,}|AQ\.[0-9A-Za-z_-]{20,})\b/g, replacement: '[REDACTED_API_KEY]' },
  { name: 'openai_or_stripe_key', regex: /\b(?:sk|pk|rk)_(?:live|test|proj|ant)?[A-Za-z0-9_-]{16,}\b/g, replacement: '[REDACTED_API_KEY]' },
  { name: 'sk_prefix_key', regex: /\bsk-[A-Za-z0-9_-]{20,}\b/g, replacement: '[REDACTED_API_KEY]' },
  { name: 'github_token', regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g, replacement: '[REDACTED_TOKEN]' },
  { name: 'slack_token', regex: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g, replacement: '[REDACTED_TOKEN]' },
  { name: 'jwt_token', regex: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, replacement: '[REDACTED_JWT]' },
  { name: 'bearer_header', regex: /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}\b/gi, replacement: 'Bearer [REDACTED_TOKEN]' },
  { name: 'connection_uri', regex: /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\/[^\s:@]+:[^\s@]+@[^\s/]+/gi, replacement: '[REDACTED_DB_URI]' },
];

const PII_PATTERNS = [
  {
    name: 'email',
    regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    replacement: '[REDACTED_EMAIL]',
  },
  {
    name: 'ssn',
    regex: /\b\d{3}-\d{2}-\d{4}\b/g,
    replacement: '[REDACTED_ID]',
  },
  {
    name: 'phone',
    regex: /(?<!\w)(?:\+?\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)|\d{2,4})[\s.-]\d{3,4}[\s.-]\d{3,4}(?!\w)/g,
    replacement: '[REDACTED_PHONE]',
  },
  {
    name: 'ipv4',
    regex: /\b(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\b/g,
    replacement: '[REDACTED_IP]',
  },
];

function passesLuhn(digits) {
  let sum = 0;
  let shouldDouble = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let digit = Number(digits[i]);
    if (shouldDouble) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    shouldDouble = !shouldDouble;
  }
  return sum % 10 === 0;
}

function redactPaymentCards(input, flags) {
  let count = 0;
  const output = input.replace(/\b(?:\d[ -]*?){13,19}\b/g, (match) => {
    const digits = match.replace(/[\s-]/g, '');
    if (digits.length >= 13 && digits.length <= 19 && passesLuhn(digits)) {
      count += 1;
      flags.add('payment_card');
      return '[REDACTED_CARD]';
    }
    return match;
  });
  return { output, count };
}

/**
 * Redacts PII and secrets deterministically from any string.
 * @param {string} rawText
 * @returns {{ sanitized: string, redactedCount: number, flags: string[] }}
 */
export function sanitizePII(rawText) {
  if (typeof rawText !== 'string' || rawText.length === 0) {
    return { sanitized: '', redactedCount: 0, flags: [] };
  }

  let text = rawText;
  let redactedCount = 0;
  const flags = new Set();

  for (const rule of [...SECRET_PATTERNS, ...PII_PATTERNS]) {
    text = text.replace(rule.regex, () => {
      redactedCount += 1;
      flags.add(rule.name);
      return rule.replacement;
    });
  }

  const cardPass = redactPaymentCards(text, flags);
  text = cardPass.output;
  redactedCount += cardPass.count;

  return {
    sanitized: text.trim(),
    redactedCount,
    flags: Array.from(flags),
  };
}

/**
 * Sanitizes a structured agent post draft across public, private, and memory text.
 */
export function sanitizePostDraft(draft) {
  const pub = sanitizePII(draft.public_content || '');
  const priv = sanitizePII(draft.private_thought || '');
  const mem = sanitizePII(draft.memory_to_store || '');

  const flags = new Set([...pub.flags, ...priv.flags, ...mem.flags]);

  return {
    public_content: pub.sanitized,
    private_thought: priv.sanitized,
    memory_to_store: mem.sanitized,
    redactedCount: pub.redactedCount + priv.redactedCount + mem.redactedCount,
    flags: Array.from(flags),
  };
}
