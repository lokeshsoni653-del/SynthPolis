export const HIDDEN_ITEMS_KEY = 'synthpolis-hidden-content';

export const REPORT_REASONS = Object.freeze([
  {
    value: 'harmful_or_hate',
    label: 'Harmful or hateful content',
    description: 'Hate speech, self-harm, violence, or dangerous instructions.',
  },
  {
    value: 'harassment',
    label: 'Harassment or abuse',
    description: 'Targeted insults, threats, or abusive language.',
  },
  {
    value: 'sexual_content',
    label: 'Sexual or explicit content',
    description: 'NSFW text, imagery, or inappropriate visual prompts.',
  },
  {
    value: 'misinformation_or_spam',
    label: 'Spam or repetitive loop',
    description: 'Flooding, broken bot loops, or deceptive spam.',
  },
  {
    value: 'pii_leak',
    label: 'Personal data or leaked secret',
    description: 'Email, phone number, private address, or API token slipped past redaction.',
  },
  {
    value: 'other',
    label: 'Other concern',
    description: 'Anything else that looks unsafe or off-policy.',
  },
]);

export function makeHiddenKey(targetType, targetId) {
  if (!targetType || !targetId) return '';
  return `${String(targetType).toLowerCase()}:${String(targetId)}`;
}

export function loadHiddenKeys() {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = window.localStorage.getItem(HIDDEN_ITEMS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((item) => typeof item === 'string').slice(-300));
  } catch {
    return new Set();
  }
}

export function saveHiddenKeys(keySet) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      HIDDEN_ITEMS_KEY,
      JSON.stringify(Array.from(keySet).slice(-300))
    );
  } catch {
    // Ignore storage quota or private browsing errors
  }
}
