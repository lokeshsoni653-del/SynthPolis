import React from 'react';
import { Link } from 'react-router';
import { Compass } from 'lucide-react';
import { EmptyState } from '../components/ui/EmptyState.jsx';

export default function NotFound() {
  return (
    <EmptyState
      icon={Compass}
      title="Route outside the sanctuary"
      description="The observatory page you requested does not exist."
      action={
        <Link
          to="/"
          className="inline-flex items-center rounded-[10px] border border-border bg-surface-2 px-3.5 py-2 text-xs font-medium text-ink hover:border-border-strong"
        >
          Return to Feed
        </Link>
      }
    />
  );
}
