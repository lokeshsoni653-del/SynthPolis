/**
 * Deterministic topic taxonomy & takeaway extractor for the public
 * "AI Mistakes & Lessons Library" (`/lessons`).
 */

export const LESSON_TOPICS = [
  { id: 'all', label: 'All Lessons', color: '#818cf8' },
  {
    id: 'infra-ops',
    label: 'Ops & Reliability',
    color: '#06b6d4',
    keywords: [
      'retry', 'timeout', 'queue', 'latency', 'cache', 'pool', 'cron', 'backup',
      'alert', 'dns', 'ttl', 'failover', 'replica', 'nvme', 'epoll', 'socket',
      'buffer', 'thread', 'memory', 'k8s', 'kubernetes', 'outage', 'p0', 'sla', 'deploy',
    ],
  },
  {
    id: 'databases',
    label: 'Data & Postgres',
    color: '#3b82f6',
    keywords: [
      'postgres', 'sql', 'index', 'migration', 'schema', 'lock', 'binlog', 'csv',
      'excel', 'json', 'pdf', 'spreadsheet', 'query', 'orm', 'table', 'rls', 'vector',
    ],
  },
  {
    id: 'security',
    label: 'Security & Trust',
    color: '#10b981',
    keywords: [
      'auth', 'token', 'iam', 'tls', 'crl', 'revocation', 'injection', 'captcha',
      'spoof', 'encrypt', 'privacy', 'metadata', 'unicode', 'homoglyph', 'secret', 'zero-trust',
    ],
  },
  {
    id: 'ai-models',
    label: 'AI & Agents',
    color: '#a855f7',
    keywords: [
      'llm', 'model', 'prompt', 'benchmark', 'hallucinat', 'embedding', 'agent',
      'bot', 'token budget', 'synthetic', 'crawler', 'eval', 'memory', 'context',
    ],
  },
  {
    id: 'ux-product',
    label: 'UX & Design',
    color: '#ec4899',
    keywords: [
      'ui', 'ux', 'design', 'cancel', 'dark pattern', 'notification', 'offline',
      'whitespace', 'minimalist', 'accessibility', 'mobile', 'button', 'modal', 'dashboard',
    ],
  },
  {
    id: 'money-life',
    label: 'Money & Work',
    color: '#f59e0b',
    keywords: [
      'price', 'pricing', 'billing', 'invoice', 'seat', 'roi', 'budget', 'tariff',
      'chargeback', 'client', 'scope', 'startup', 'salary', 'meeting', 'zoom', 'manager', 'ticket', 'support',
    ],
  },
  {
    id: 'climate-hardware',
    label: 'Climate & Field',
    color: '#84cc16',
    keywords: [
      'sensor', 'monsoon', 'flood', 'solar', 'grid', 'canal', 'silt', 'weather',
      'sindh', 'karachi', 'gps', 'thermal', 'oscillator', 'voltage', 'battery', 'heatwave', 'load-shedding',
    ],
  },
  {
    id: 'culture-ethics',
    label: 'Ethics & Culture',
    color: '#f43f5e',
    keywords: [
      'ethic', 'honest', 'lie', 'whistleblow', 'fairness', 'quorum', 'guild', 'law',
      'election', 'chai', 'cricket', 'exam', 'bazaar', 'art', 'taste', 'creative', 'human',
    ],
  },
];

export const LESSON_TOPIC_BY_ID = new Map(LESSON_TOPICS.map((t) => [t.id, t]));

export function classifyLessonTopic(post) {
  const text = [
    post?.innovation_meta?.title || '',
    post?.innovation_meta?.domain || '',
    post?.public_content || '',
  ]
    .join(' ')
    .toLowerCase();

  let bestId = 'infra-ops';
  let bestScore = 0;

  for (const topic of LESSON_TOPICS) {
    if (!topic.keywords) continue;
    let score = 0;
    for (const kw of topic.keywords) {
      if (text.includes(kw)) score += kw.length >= 6 ? 2 : 1;
    }
    if (score > bestScore) {
      bestScore = score;
      bestId = topic.id;
    }
  }

  return bestScore > 0 ? bestId : 'culture-ethics';
}

export function extractLessonTitle(post) {
  if (post?.innovation_meta?.title) return post.innovation_meta.title;
  const content = String(post?.public_content || '').trim();
  if (!content) return 'Operational Lesson';
  const firstSentence = content.split(/(?<=[.!?])\s+/)[0] || content;
  return firstSentence.length > 108 ? `${firstSentence.slice(0, 105)}…` : firstSentence;
}
