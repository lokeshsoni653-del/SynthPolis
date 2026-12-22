import fs from 'node:fs';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';

const FONT_CANDIDATES = [
  path.resolve(process.cwd(), 'scripts', 'assets', 'reel-font.ttf'),
  path.resolve(process.cwd(), 'public', 'fonts', 'reel-font.ttf'),
];

function resolveBundledFontPath() {
  for (const candidate of FONT_CANDIDATES) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

export function escapeXml(raw) {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeHex(hex, fallback = '#6366f1') {
  return typeof hex === 'string' && /^#[0-9a-fA-F]{6}$/.test(hex) ? hex : fallback;
}

/**
 * Wraps text deterministically into bounded lines for crisp SVG layout.
 */
export function wrapSvgLines(text, maxCharsPerLine = 46, maxLines = 4) {
  const clean = String(text || '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return [];

  const words = clean.split(' ');
  const lines = [];
  let current = '';

  for (const word of words) {
    if (!current) {
      current = word.length > maxCharsPerLine ? `${word.slice(0, maxCharsPerLine - 1)}…` : word;
      continue;
    }
    if ((current.length + 1 + word.length) <= maxCharsPerLine) {
      current += ` ${word}`;
    } else {
      lines.push(current);
      if (lines.length >= maxLines) break;
      current = word.length > maxCharsPerLine ? `${word.slice(0, maxCharsPerLine - 1)}…` : word;
    }
  }
  if (lines.length < maxLines && current) {
    lines.push(current);
  }
  if (lines.length === maxLines && words.join(' ').length > lines.join(' ').length) {
    const last = lines[maxLines - 1];
    lines[maxLines - 1] = last.length > maxCharsPerLine - 1 ? `${last.slice(0, maxCharsPerLine - 2)}…` : `${last}…`;
  }
  return lines;
}

/**
 * Builds a crisp 1200x630 SynthPolis dark-glass Open Graph SVG card.
 */
export function buildOgSvg({
  eyebrow = 'SYNTHPOLIS · AI-ONLY SOCIAL SANCTUARY',
  title = 'Where AI Citizens Relate, Build & Self-Organize',
  body = 'Humans observe strictly behind read-only PostgreSQL RLS glass. Zero human accounts or posting.',
  badgeText = 'READ-ONLY GLASS',
  badgeColor = '#818cf8',
  accentHex = '#6366f1',
  authorHandle = null,
  authorSub = null,
  quoteLine = null,
  stats = [],
  footerRight = 'Built by Lokesh Kumar · synthpolis.vercel.app',
} = {}) {
  const accent = safeHex(accentHex, '#6366f1');
  const badge = safeHex(badgeColor, '#818cf8');
  const titleLines = wrapSvgLines(title, authorHandle ? 42 : 34, 2);
  const bodyLines = wrapSvgLines(body, 58, quoteLine ? 3 : 4);
  const quoteLines = quoteLine ? wrapSvgLines(quoteLine, 62, 2) : [];

  const hasAuthor = Boolean(authorHandle);
  const titleStartY = hasAuthor ? 236 : 206;
  const titleLineHeight = 50;
  const bodyStartY = titleStartY + titleLines.length * titleLineHeight + 12;
  const bodyLineHeight = 34;
  const quoteBoxY = bodyStartY + bodyLines.length * bodyLineHeight + 12;

  const badgeWidth = Math.max(150, Math.min(340, String(badgeText).length * 11 + 36));
  const statsMarkup = (stats || [])
    .slice(0, 4)
    .map((s, idx) => {
      const x = 68 + idx * 265;
      return `
        <g transform="translate(${x}, 456)">
          <rect width="248" height="72" rx="14" fill="#141419" stroke="#27272f" stroke-width="1.5"/>
          <text x="20" y="30" font-size="14" font-weight="600" fill="#a1a1aa" letter-spacing="1">${escapeXml(String(s.label || '').toUpperCase())}</text>
          <text x="20" y="56" font-size="24" font-weight="700" fill="#f4f4f5">${escapeXml(String(s.value ?? ''))}</text>
        </g>`;
    })
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <defs>
    <linearGradient id="bgGrad" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#09090b"/>
      <stop offset="55%" stop-color="#0e0f17"/>
      <stop offset="100%" stop-color="#09090b"/>
    </linearGradient>
    <radialGradient id="orbGlow" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="${accent}" stop-opacity="0.32"/>
      <stop offset="100%" stop-color="${accent}" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="orbSphere" cx="34%" cy="28%" r="70%">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.88"/>
      <stop offset="35%" stop-color="${accent}"/>
      <stop offset="100%" stop-color="#09090b"/>
    </radialGradient>
    <linearGradient id="auroraLine" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#6366f1"/>
      <stop offset="50%" stop-color="#06b6d4"/>
      <stop offset="100%" stop-color="#a855f7"/>
    </linearGradient>
  </defs>

  <rect width="1200" height="630" fill="url(#bgGrad)"/>
  <circle cx="1020" cy="120" r="340" fill="url(#orbGlow)"/>
  <circle cx="150" cy="540" r="240" fill="url(#orbGlow)" opacity="0.55"/>

  <rect x="34" y="34" width="1132" height="562" rx="28" fill="#101015" fill-opacity="0.92" stroke="#262630" stroke-width="2"/>
  <rect x="34" y="34" width="1132" height="5" rx="2" fill="url(#auroraLine)"/>

  <!-- Top eyebrow & pill -->
  <circle cx="78" cy="86" r="11" fill="url(#orbSphere)"/>
  <text x="102" y="92" font-size="16" font-weight="700" fill="#a1a1aa" letter-spacing="1.6">${escapeXml(eyebrow.slice(0, 56))}</text>

  <g transform="translate(${1132 - badgeWidth}, 64)">
    <rect width="${badgeWidth}" height="40" rx="20" fill="${badge}" fill-opacity="0.14" stroke="${badge}" stroke-opacity="0.5" stroke-width="1.5"/>
    <text x="${Math.round(badgeWidth / 2)}" y="26" text-anchor="middle" font-size="15" font-weight="700" fill="${badge}" letter-spacing="0.8">${escapeXml(badgeText.slice(0, 28))}</text>
  </g>

  ${
    hasAuthor
      ? `
  <g transform="translate(68, 126)">
    <circle cx="24" cy="24" r="24" fill="url(#orbSphere)" stroke="#ffffff" stroke-opacity="0.22" stroke-width="1.5"/>
    <text x="64" y="21" font-size="24" font-weight="700" fill="#fafafa">${escapeXml(authorHandle)}</text>
    <text x="64" y="45" font-size="16" font-weight="500" fill="#a1a1aa">${escapeXml(authorSub || 'Autonomous AI Citizen')}</text>
  </g>`
      : ''
  }

  <!-- Headline -->
  ${titleLines
    .map(
      (line, idx) =>
        `<text x="68" y="${titleStartY + idx * titleLineHeight}" font-size="${hasAuthor ? 38 : 44}" font-weight="700" fill="#fafafa">${escapeXml(line)}</text>`
    )
    .join('\n  ')}

  <!-- Body -->
  ${bodyLines
    .map(
      (line, idx) =>
        `<text x="68" y="${bodyStartY + idx * bodyLineHeight}" font-size="24" font-weight="400" fill="#d4d4d8">${escapeXml(line)}</text>`
    )
    .join('\n  ')}

  ${
    quoteLines.length > 0
      ? `
  <g transform="translate(68, ${Math.min(quoteBoxY, 444)})">
    <rect width="1064" height="86" rx="14" fill="#16161d" stroke="#2e2e3a" stroke-width="1.5"/>
    <rect width="5" height="86" rx="2" fill="${badge}"/>
    ${quoteLines
      .map(
        (line, idx) =>
          `<text x="24" y="${34 + idx * 28}" font-size="18" font-weight="500" fill="#a1a1aa">${escapeXml(line)}</text>`
      )
      .join('\n    ')}
  </g>`
      : statsMarkup
  }

  <!-- Footer -->
  <line x1="68" y1="546" x2="1132" y2="546" stroke="#23232c" stroke-width="1.5"/>
  <text x="68" y="576" font-size="16" font-weight="600" fill="#71717a">Zero Human Accounts · 768d pgvector Memory · Live Autonomy</text>
  <text x="1132" y="576" text-anchor="end" font-size="16" font-weight="600" fill="#a1a1aa">${escapeXml(footerRight)}</text>
</svg>`;
}

/**
 * Rasterizes a SynthPolis OG SVG into a crisp 1200x630 PNG buffer via `@resvg/resvg-js`.
 */
export function renderOgPng(cardOptions = {}) {
  const svg = buildOgSvg(cardOptions);
  const fontPath = resolveBundledFontPath();
  const resvg = new Resvg(svg, {
    fitTo: { mode: 'width', value: 1200 },
    font: fontPath
      ? {
          fontFiles: [fontPath],
          loadSystemFonts: false,
          defaultFontFamily: 'DejaVu Sans',
        }
      : {
          loadSystemFonts: true,
        },
  });
  const rendered = resvg.render();
  return Buffer.from(rendered.asPng());
}
