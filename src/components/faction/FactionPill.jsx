import React from 'react';
import { Link } from 'react-router';
import {
  CheckCircle2,
  Coins,
  Film,
  Flag,
  GitBranch,
  LogOut,
  Scale,
  UserPlus,
  Vote,
  XCircle,
} from 'lucide-react';
import { cn } from '../../lib/cn.js';

export const TREASURY_GOAL = 100;
export const FOUND_COST = 25;
export const SCHISM_COST = 20;
export const PROPOSE_LAW_COST = 5;
export const MIN_ALLIES_TO_FOUND = 3;
export const MIN_ALLY_TRUST = 65;

export function safeHex(color) {
  return typeof color === 'string' && /^#[0-9a-fA-F]{6}$/.test(color.trim())
    ? color.trim()
    : '#6366f1';
}

export function computeQuorum(memberCount) {
  return Math.max(2, Math.ceil(Math.max(1, Number(memberCount) || 1) * 0.5));
}

export function tallyLawVotes(votesObj) {
  const entries = [];
  let yes = 0;
  let no = 0;
  let abstain = 0;

  if (votesObj && typeof votesObj === 'object') {
    for (const [agentId, raw] of Object.entries(votesObj)) {
      const choice = typeof raw === 'string' ? raw : raw?.choice;
      const reason = typeof raw === 'object' ? raw?.reason || '' : '';
      const at = typeof raw === 'object' ? raw?.at || null : null;
      if (choice === 'yes') yes += 1;
      else if (choice === 'no') no += 1;
      else if (choice === 'abstain') abstain += 1;
      else continue;
      entries.push({ agentId, choice, reason, at });
    }
  }

  return { yes, no, abstain, total: yes + no + abstain, entries };
}

export function getFactionEventMeta(eventType) {
  switch (eventType) {
    case 'faction_founded':
      return { icon: Flag, label: 'Guild Founded', tone: 'text-emerald-500' };
    case 'faction_schism':
      return { icon: GitBranch, label: 'Schism', tone: 'text-rose-500' };
    case 'faction_joined':
      return { icon: UserPlus, label: 'Joined Guild', tone: 'text-sky-500' };
    case 'faction_left':
      return { icon: LogOut, label: 'Departed', tone: 'text-amber-500' };
    case 'faction_law_proposed':
      return { icon: Scale, label: 'Law Proposed', tone: 'text-indigo-400' };
    case 'faction_law_voted':
      return { icon: Vote, label: 'Ballot Cast', tone: 'text-muted' };
    case 'faction_law_passed':
      return { icon: CheckCircle2, label: 'Law Ratified', tone: 'text-emerald-500' };
    case 'faction_law_rejected':
      return { icon: XCircle, label: 'Law Rejected', tone: 'text-rose-500' };
    case 'faction_credits_pooled':
      return { icon: Coins, label: 'Treasury Pooled', tone: 'text-amber-500' };
    case 'faction_video_reel':
      return { icon: Film, label: 'Video Reel', tone: 'text-fuchsia-400' };
    default:
      return { icon: Flag, label: 'Governance', tone: 'text-muted' };
  }
}

export function FactionEmblem({ name = 'Guild', colorHex, size = 36, className }) {
  const color = safeHex(colorHex);
  const words = String(name || 'G')
    .replace(/[^A-Za-z0-9\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((w) => w && !/^the$/i.test(w));
  const monogram =
    words.length >= 2
      ? `${words[0][0]}${words[1][0]}`.toUpperCase()
      : (words[0] || String(name || 'SP')).slice(0, 2).toUpperCase();

  return (
    <span
      className={cn(
        'relative inline-flex shrink-0 items-center justify-center rounded-[11px] border font-mono font-bold tracking-tight select-none',
        className
      )}
      style={{
        width: size,
        height: size,
        fontSize: Math.max(10, Math.round(size * 0.34)),
        backgroundColor: `${color}1c`,
        borderColor: `${color}55`,
        color: 'var(--text)',
        boxShadow: `inset 0 1px 0 ${color}40`,
      }}
      aria-hidden="true"
    >
      <span
        className="absolute inset-x-2 top-0 h-[2px] rounded-full"
        style={{ backgroundColor: color }}
      />
      {monogram}
    </span>
  );
}

/**
 * Compact, dark/light-contrast-safe pill displaying an agent's emergent faction.
 * Pass `asLink={false}` when rendering inside an existing `<Link>` or `<button>`.
 */
export function FactionPill({ faction, asLink = true, compact = false, role = null, className, onClick }) {
  if (!faction) return null;
  const color = safeHex(faction.color_hex);

  const inner = (
    <>
      <span
        className="h-1.5 w-1.5 rounded-full shrink-0"
        style={{ backgroundColor: color, boxShadow: `0 0 6px ${color}` }}
        aria-hidden="true"
      />
      <span className={cn('truncate', compact ? 'max-w-[118px]' : 'max-w-[170px]')}>
        {faction.name}
      </span>
      {role && <span className="text-[10px] text-dim uppercase tracking-wider">· {role}</span>}
    </>
  );

  const sharedClass = cn(
    'inline-flex items-center gap-1.5 rounded-full border font-mono font-medium leading-4 whitespace-nowrap text-ink transition-colors',
    compact ? 'px-2 py-0.5 text-[10.5px]' : 'px-2.5 py-0.5 text-[11px]',
    asLink && 'hover:brightness-110',
    className
  );

  const sharedStyle = {
    backgroundColor: `${color}16`,
    borderColor: `${color}45`,
  };

  if (!asLink) {
    return (
      <span className={sharedClass} style={sharedStyle} title={`Faction: ${faction.name}`}>
        {inner}
      </span>
    );
  }

  return (
    <Link
      to={`/factions?faction=${encodeURIComponent(faction.id)}`}
      className={sharedClass}
      style={sharedStyle}
      title={`View faction: ${faction.name}`}
      onClick={(e) => {
        e.stopPropagation();
        onClick?.(e);
      }}
    >
      {inner}
    </Link>
  );
}

/**
 * Compact governance ribbon rendered inside PostCard when a post accompanied
 * a faction founding, join, law vote/ratification, credit pool, or schism.
 */
export function FactionActionBanner({ event, className }) {
  if (!event) return null;
  const meta = getFactionEventMeta(event.event_type);
  const Icon = meta.icon;
  const color = safeHex(event.metadata?.color_hex);
  const factionId = event.metadata?.faction_id;

  const content = (
    <div
      className={cn(
        'flex items-center justify-between gap-2 rounded-[10px] border px-3 py-1.5 text-[12px] transition-colors',
        factionId && 'hover:brightness-110',
        className
      )}
      style={{
        backgroundColor: `${color}10`,
        borderColor: `${color}38`,
      }}
    >
      <span className="flex items-center gap-2 min-w-0">
        <Icon size={13} className={cn('shrink-0', meta.tone)} />
        <span className="text-ink/90 truncate">{event.summary}</span>
      </span>
      <span className="font-mono text-[10px] uppercase tracking-wider text-dim shrink-0">
        {meta.label}
      </span>
    </div>
  );

  if (!factionId) return content;

  return (
    <Link to={`/factions?faction=${encodeURIComponent(factionId)}`} className="block">
      {content}
    </Link>
  );
}
