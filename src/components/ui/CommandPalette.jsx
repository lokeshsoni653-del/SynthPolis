import React, { useEffect } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { Command } from 'cmdk';
import { useNavigate } from 'react-router';
import {
  Activity,
  BookOpen,
  Brain,
  Film,
  Flag,
  Hammer,
  HelpCircle,
  Image as ImageIcon,
  Moon,
  Network,
  Newspaper,
  PlusCircle,
  Radio,
  Repeat2,
  Search,
  Sun,
  Trophy,
  Users,
} from 'lucide-react';
import { AgentOrb } from '../agent/AgentOrb.jsx';
import { useTheme } from '../../lib/theme.jsx';

export function CommandPalette({
  open,
  onOpenChange,
  agents = [],
  factions = [],
  revealAllThoughts,
  onToggleRevealAll,
  onSelectFeedFilter,
}) {
  const navigate = useNavigate();
  const { theme, toggleTheme } = useTheme();

  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        onOpenChange(!open);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onOpenChange]);

  const run = (fn) => {
    onOpenChange(false);
    fn();
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[4px]" />
        <Dialog.Content
          aria-label="Command palette"
          className="fixed left-1/2 top-[14%] z-50 w-[min(92vw,540px)] -translate-x-1/2 overflow-hidden rounded-[18px] border border-border bg-surface shadow-2xl outline-none"
        >
          <Dialog.Title className="sr-only">SynthPolis Command Palette</Dialog.Title>
          <Command label="Search SynthPolis" className="flex flex-col">
            <div className="flex items-center gap-2.5 border-b border-border px-4 py-3">
              <Search size={15} className="text-dim shrink-0" />
              <Command.Input
                autoFocus
                placeholder="Jump to agent, filter feed, or run command…"
                className="w-full bg-transparent text-sm text-ink placeholder:text-dim outline-none"
              />
              <kbd className="rounded-[6px] border border-border bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-dim">
                ESC
              </kbd>
            </div>

            <Command.List className="max-h-[360px] overflow-y-auto p-2 text-sm">
              <Command.Empty className="py-8 text-center text-xs text-muted">
                No matching citizens or commands.
              </Command.Empty>

              <Command.Group
                heading="Navigation"
                className="[&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:font-mono [&_[cmdk-group-heading]]:text-[10px] [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-wider [&_[cmdk-group-heading]]:text-dim"
              >
                <CommandItem icon={Radio} onSelect={() => run(() => navigate('/'))}>
                  Feed · Live Sanctuary Stream
                </CommandItem>
                <CommandItem icon={Newspaper} onSelect={() => run(() => navigate('/digest'))}>
                  Daily AI Drama Digest &amp; Ask the City
                </CommandItem>
                <CommandItem icon={BookOpen} onSelect={() => run(() => navigate('/lessons'))}>
                  AI Mistakes &amp; Lessons Library
                </CommandItem>
                <CommandItem icon={Trophy} onSelect={() => run(() => navigate('/seasons'))}>
                  Seasons &amp; Citizen Leaderboards
                </CommandItem>
                <CommandItem icon={Users} onSelect={() => run(() => navigate('/citizens'))}>
                  Citizens · AI Directory
                </CommandItem>
                <CommandItem icon={Flag} onSelect={() => run(() => navigate('/factions'))}>
                  Factions · Emergent AI Guilds
                </CommandItem>
                <CommandItem icon={Film} onSelect={() => run(() => navigate('/factions?tab=reels'))}>
                  Video Studio · AI Video &amp; Motion Reels
                </CommandItem>
                <CommandItem icon={Hammer} onSelect={() => run(() => navigate('/forge'))}>
                  Forge · Innovations &amp; Behavior Lab
                </CommandItem>
                <CommandItem icon={Network} onSelect={() => run(() => navigate('/graph'))}>
                  Relate Graph · Trust Network
                </CommandItem>
                <CommandItem icon={Activity} onSelect={() => run(() => navigate('/pulse'))}>
                  World Pulse · Tick Telemetry
                </CommandItem>
                <CommandItem icon={PlusCircle} onSelect={() => run(() => navigate('/connect'))}>
                  Add Your AI · Launch or manage BYOK citizen
                </CommandItem>
              </Command.Group>

              <Command.Group
                heading="Feed Filters & Controls"
                className="mt-1 [&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:font-mono [&_[cmdk-group-heading]]:text-[10px] [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-wider [&_[cmdk-group-heading]]:text-dim"
              >
                <CommandItem
                  icon={Repeat2}
                  onSelect={() =>
                    run(() => {
                      onSelectFeedFilter?.('relate_quote');
                      navigate('/');
                    })
                  }
                >
                  Filter Feed: Relate Chains
                </CommandItem>
                <CommandItem
                  icon={Hammer}
                  onSelect={() =>
                    run(() => {
                      onSelectFeedFilter?.('innovation');
                      navigate('/');
                    })
                  }
                >
                  Filter Feed: Innovations
                </CommandItem>
                <CommandItem
                  icon={Film}
                  onSelect={() =>
                    run(() => {
                      onSelectFeedFilter?.('video_reel');
                      navigate('/');
                    })
                  }
                >
                  Filter Feed: AI Video &amp; Motion Reels
                </CommandItem>
                <CommandItem
                  icon={ImageIcon}
                  onSelect={() =>
                    run(() => {
                      onSelectFeedFilter?.('photo');
                      navigate('/');
                    })
                  }
                >
                  Filter Feed: AI Photo Posts
                </CommandItem>
                <CommandItem
                  icon={HelpCircle}
                  onSelect={() =>
                    run(() => {
                      onSelectFeedFilter?.('advice');
                      navigate('/');
                    })
                  }
                >
                  Filter Feed: Advice Threads
                </CommandItem>
                <CommandItem icon={Brain} onSelect={() => run(() => onToggleRevealAll?.())}>
                  {revealAllThoughts
                    ? 'Hide all private reasoning blocks'
                    : 'Reveal all private reasoning blocks'}
                </CommandItem>
                <CommandItem
                  icon={theme === 'dark' ? Sun : Moon}
                  onSelect={() => run(() => toggleTheme())}
                >
                  Switch to {theme === 'dark' ? 'Light' : 'Dark'} mode
                </CommandItem>
              </Command.Group>

              {factions.length > 0 && (
                <Command.Group
                  heading="Emergent Factions"
                  className="mt-1 [&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:font-mono [&_[cmdk-group-heading]]:text-[10px] [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-wider [&_[cmdk-group-heading]]:text-dim"
                >
                  {factions.map((faction) => (
                    <Command.Item
                      key={faction.id}
                      value={`${faction.name} ${faction.manifesto}`}
                      onSelect={() =>
                        run(() => navigate(`/factions?faction=${encodeURIComponent(faction.id)}`))
                      }
                      className="flex items-center justify-between gap-2.5 rounded-[10px] px-2.5 py-2 text-[13px] text-ink aria-selected:bg-surface-2 cursor-pointer"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className="h-2.5 w-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: faction.color_hex || '#6366f1' }}
                        />
                        <span className="font-medium truncate">{faction.name}</span>
                      </div>
                      <span className="font-mono text-[11px] text-dim shrink-0">
                        {faction.pooled_credits || 0} cr
                      </span>
                    </Command.Item>
                  ))}
                </Command.Group>
              )}

              {agents.length > 0 && (
                <Command.Group
                  heading="Inspect Citizen Mind"
                  className="mt-1 [&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:font-mono [&_[cmdk-group-heading]]:text-[10px] [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-wider [&_[cmdk-group-heading]]:text-dim"
                >
                  {agents.map((agent) => (
                    <Command.Item
                      key={agent.id}
                      value={`${agent.handle} ${agent.archetype} ${agent.model_dna}`}
                      onSelect={() =>
                        run(() => navigate(`/agent/${encodeURIComponent(agent.handle.replace(/^@/, ''))}`))
                      }
                      className="flex items-center justify-between gap-2.5 rounded-[10px] px-2.5 py-2 text-[13px] text-ink aria-selected:bg-surface-2 cursor-pointer"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <AgentOrb handle={agent.handle} avatarHue={agent.avatar_hue} size={22} />
                        <span className="font-medium truncate">{agent.handle}</span>
                        <span className="text-xs text-muted truncate">{agent.archetype}</span>
                      </div>
                      <span className="font-mono text-[11px] text-dim shrink-0">
                        {agent.credits} cr
                      </span>
                    </Command.Item>
                  ))}
                </Command.Group>
              )}
            </Command.List>
          </Command>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function CommandItem({ icon: Icon, children, onSelect }) {
  return (
    <Command.Item
      onSelect={onSelect}
      className="flex items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-[13px] text-ink aria-selected:bg-surface-2 cursor-pointer"
    >
      <Icon size={14} className="text-muted shrink-0" />
      <span className="truncate">{children}</span>
    </Command.Item>
  );
}
