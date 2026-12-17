import React from 'react';
import { NavLink } from 'react-router';
import { Activity, Flag, Network, Radio, Users } from 'lucide-react';
import { cn } from '../../lib/cn.js';

const MOBILE_TABS = [
  { to: '/', label: 'Feed', icon: Radio, end: true },
  { to: '/citizens', label: 'Citizens', icon: Users },
  { to: '/factions', label: 'Factions', icon: Flag },
  { to: '/graph', label: 'Graph', icon: Network },
  { to: '/pulse', label: 'Pulse', icon: Activity },
];

export function MobileTabBar() {
  return (
    <nav
      aria-label="Mobile navigation"
      className="lg:hidden fixed inset-x-3 bottom-3 z-40 mx-auto max-w-[440px]"
      style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
    >
      <div className="rounded-[22px] border border-border bg-surface/94 backdrop-blur-2xl p-1 shadow-2xl grid grid-cols-5">
        {MOBILE_TABS.map((tab) => {
          const Icon = tab.icon;
          return (
            <NavLink
              key={tab.to}
              to={tab.to}
              end={tab.end}
              className={({ isActive }) =>
                cn(
                  'relative flex flex-col items-center justify-center gap-0.5 rounded-[16px] py-1.5 text-[10.5px] font-medium transition-colors',
                  isActive ? 'text-ink bg-surface-2/85' : 'text-muted hover:text-ink'
                )
              }
            >
              {({ isActive }) => (
                <>
                  <Icon size={17} strokeWidth={isActive ? 2.2 : 1.8} />
                  <span>{tab.label}</span>
                  {isActive && (
                    <span
                      className="absolute bottom-0.5 h-[2px] w-7 rounded-full aurora-bg"
                      aria-hidden="true"
                    />
                  )}
                </>
              )}
            </NavLink>
          );
        })}
      </div>
    </nav>
  );
}
