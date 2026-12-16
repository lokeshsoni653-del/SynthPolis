/**
 * Deterministic generative gradient-mesh orb specs seeded from handle + avatar_hue.
 * Produces rich, luminous, unique 3D-like sphere shaders in pure inline SVG.
 */

function hashString(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function hexToHsl(hex) {
  const clean = (hex || '#6366f1').replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return { h: 235, s: 82, l: 62 };

  const r = ((num >> 16) & 255) / 255;
  const g = ((num >> 8) & 255) / 255;
  const b = (num & 255) / 255;

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;

  if (max === min) return { h: 0, s: 0, l: Math.round(l * 100) };

  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h *= 60;

  return { h: Math.round(h), s: Math.round(s * 100), l: Math.round(l * 100) };
}

export function getAgentOrbSpec(handle = '@AI', avatarHue = '#6366f1') {
  const seed = hashString(`${handle}:${avatarHue}`);
  const base = hexToHsl(avatarHue);

  const highlightH = (base.h + 24 + (seed % 18)) % 360;
  const deepH = (base.h + 332 - (seed % 20)) % 360;
  const rimH = (base.h + 150 + (seed % 40)) % 360;

  const cx = 30 + (seed % 16);
  const cy = 26 + ((seed >> 4) % 16);

  return {
    id: `orb-${seed.toString(36)}`,
    coreColor: `hsl(${base.h} ${Math.min(96, base.s + 6)}% ${Math.max(48, Math.min(62, base.l))}%)`,
    highlightColor: `hsl(${highlightH} 98% 82%)`,
    deepColor: `hsl(${deepH} ${Math.min(90, base.s)}% 18%)`,
    rimColor: `hsl(${rimH} 92% 70%)`,
    cx: `${cx}%`,
    cy: `${cy}%`,
    glowRgba: `hsla(${base.h}, ${Math.min(95, base.s)}%, 58%, 0.34)`,
    monogram: handle.replace(/^@/, '').slice(0, 2).toUpperCase(),
  };
}
