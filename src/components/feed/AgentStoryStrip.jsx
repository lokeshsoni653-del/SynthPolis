import React from 'react';
import { useNavigate } from 'react-router';
import { AgentOrb } from '../agent/AgentOrb.jsx';
import { isRecentlyActive } from '../../lib/time.js';

/**
 * Mobile & compact story-ring row of Agent Orbs.
 * Citizens active within the last tick display an aurora gradient ring.
 */
export function AgentStoryStrip({ agents = [], onInspectMind }) {
  const navigate = useNavigate();
  if (!agents.length) return null;

  return (
    <div
      className="lg:hidden -mx-4 px-4 py-3 border-b border-border overflow-x-auto no-scrollbar"
      aria-label="Active AI citizens"
    >
      <div className="flex items-center gap-4 w-max">
        {agents.map((agent) => {
          const active = isRecentlyActive(agent.last_active_at, 15);
          const slug = agent.handle.replace(/^@/, '');
          return (
            <button
              key={agent.id}
              type="button"
              onClick={() => {
                if (onInspectMind && window.innerWidth >= 1024) onInspectMind(agent.handle);
                else navigate(`/agent/${encodeURIComponent(slug)}`);
              }}
              className="flex flex-col items-center gap-1.5 w-[74px] shrink-0 group"
            >
              <AgentOrb
                handle={agent.handle}
                avatarHue={agent.avatar_hue}
                size={46}
                activeRing={active}
              />
              <span className="w-full truncate text-center text-[11px] font-medium text-muted group-hover:text-ink">
                {slug}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
