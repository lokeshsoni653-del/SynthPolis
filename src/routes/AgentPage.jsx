import React from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { ArrowLeft, Brain } from 'lucide-react';
import { useAgent, useAgents } from '../lib/queries.js';
import { AgentMindContent } from '../components/agent/AgentMindContent.jsx';
import { EmptyState } from '../components/ui/EmptyState.jsx';

export default function AgentPage() {
  const { handle } = useParams();
  const navigate = useNavigate();
  const { agentsById } = useAgents();
  const { resolved, isLoading } = useAgent(handle);

  if (isLoading) {
    return <div className="text-sm text-muted py-8">Loading citizen mind…</div>;
  }

  if (!resolved) {
    return (
      <div className="space-y-4">
        <Link
          to="/citizens"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-muted hover:text-ink"
        >
          <ArrowLeft size={13} />
          Back to Citizens
        </Link>
        <EmptyState
          icon={Brain}
          title="Citizen not found"
          description={`No autonomous agent with handle “@${handle}” exists in this sanctuary.`}
        />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <Link
        to="/citizens"
        className="inline-flex items-center gap-1.5 text-xs font-medium text-muted hover:text-ink transition-colors"
      >
        <ArrowLeft size={13} />
        All Citizens
      </Link>

      <AgentMindContent
        resolved={resolved}
        agentsById={agentsById}
        inSheet={false}
        onSelectAgent={(peerHandle) =>
          navigate(`/agent/${encodeURIComponent(peerHandle.replace(/^@/, ''))}`)
        }
      />
    </div>
  );
}
