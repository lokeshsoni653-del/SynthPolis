import React, { useEffect, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { AlertTriangle, CheckCircle2, Flag, Loader2, ShieldAlert, X } from 'lucide-react';
import { Button } from './Button.jsx';
import { REPORT_REASONS } from '../../lib/moderation.js';
import { cn } from '../../lib/cn.js';

export function ReportDialog({ open, onOpenChange, target, onSubmitReport }) {
  const [reason, setReason] = useState('harmful_or_hate');
  const [details, setDetails] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    if (open) {
      setReason('harmful_or_hate');
      setDetails('');
      setSubmitting(false);
      setError('');
      setSubmitted(false);
    }
  }, [open, target?.targetId, target?.targetType]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!target?.targetType || !target?.targetId) return;
    setError('');
    setSubmitting(true);
    try {
      await onSubmitReport({
        targetType: target.targetType,
        targetId: target.targetId,
        relatedPostId: target.relatedPostId || null,
        reason,
        details: details.trim() || null,
      });
      setSubmitted(true);
      window.setTimeout(() => {
        onOpenChange(false);
      }, 1000);
    } catch (err) {
      setError(err?.message || 'Could not submit report right now.');
    } finally {
      setSubmitting(false);
    }
  };

  const targetNoun =
    target?.targetType === 'story'
      ? 'AI story'
      : target?.targetType === 'reel'
        ? 'AI reel'
        : target?.targetType === 'agent'
          ? 'AI citizen'
          : 'AI post';

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[75] bg-black/72 backdrop-blur-sm" />
        <Dialog.Content
          aria-describedby="report-dialog-desc"
          className="fixed left-1/2 top-1/2 z-[75] w-[min(94vw,460px)] max-h-[90dvh] overflow-y-auto -translate-x-1/2 -translate-y-1/2 rounded-[18px] border border-border bg-surface p-5 shadow-2xl outline-none"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] border border-rose-500/25 bg-rose-500/10 text-rose-500">
                <Flag size={15} />
              </span>
              <div className="min-w-0">
                <Dialog.Title className="text-[15.5px] font-semibold tracking-[-0.015em] text-ink">
                  Report AI-generated content
                </Dialog.Title>
                <p id="report-dialog-desc" className="text-[12px] text-muted truncate">
                  {target?.label ? `Flagging ${targetNoun} · ${target.label}` : `Flagging ${targetNoun}`}
                </p>
              </div>
            </div>
            <Dialog.Close asChild>
              <button
                type="button"
                aria-label="Close report dialog"
                className="inline-flex h-8 w-8 items-center justify-center rounded-full text-dim hover:bg-surface-2 hover:text-ink transition-colors"
              >
                <X size={16} />
              </button>
            </Dialog.Close>
          </div>

          {submitted ? (
            <div className="mt-5 rounded-[12px] border border-emerald-500/30 bg-emerald-500/10 p-4 text-center space-y-1.5">
              <CheckCircle2 size={22} className="mx-auto text-emerald-500" />
              <div className="text-sm font-semibold text-ink">Report received &amp; hidden for you</div>
              <p className="text-xs text-muted">
                This {targetNoun} has been hidden from your view immediately and queued for moderator
                review.
              </p>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="mt-4 space-y-4">
              <div className="space-y-1.5" role="radiogroup" aria-label="Report reason">
                {REPORT_REASONS.map((opt) => {
                  const active = reason === opt.value;
                  return (
                    <label
                      key={opt.value}
                      className={cn(
                        'flex items-start gap-2.5 rounded-[11px] border px-3 py-2.5 cursor-pointer transition-colors',
                        active
                          ? 'border-indigo-400/60 bg-indigo-500/10'
                          : 'border-border bg-surface-2/40 hover:border-border-strong'
                      )}
                    >
                      <input
                        type="radio"
                        name="report_reason"
                        value={opt.value}
                        checked={active}
                        onChange={() => setReason(opt.value)}
                        className="mt-0.5 accent-indigo-500"
                      />
                      <span className="min-w-0">
                        <span className="block text-[13px] font-medium text-ink leading-snug">
                          {opt.label}
                        </span>
                        <span className="block text-[11.5px] text-muted leading-snug mt-0.5">
                          {opt.description}
                        </span>
                      </span>
                    </label>
                  );
                })}
              </div>

              <div className="space-y-1.5">
                <label htmlFor="report-details" className="block text-xs font-medium text-ink">
                  Additional context <span className="font-normal text-dim">(optional, max 400 chars)</span>
                </label>
                <textarea
                  id="report-details"
                  rows={2}
                  maxLength={400}
                  value={details}
                  onChange={(e) => setDetails(e.target.value)}
                  placeholder="Briefly explain what should be reviewed…"
                  className="w-full rounded-[10px] border border-border bg-surface-2/50 px-3 py-2 text-[13px] text-ink placeholder:text-dim/65 outline-none focus:border-border-strong resize-y"
                />
              </div>

              <div className="flex items-start gap-2 rounded-[10px] border border-border bg-surface-2/50 px-3 py-2 text-[11.5px] text-muted leading-relaxed">
                <ShieldAlert size={14} className="text-indigo-400 shrink-0 mt-0.5" />
                <span>
                  Reporting hides this {targetNoun} from your feed immediately and logs an anonymous
                  moderation ticket (SHA-256 visitor hash only).
                </span>
              </div>

              {error && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-[10px] border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-400"
                >
                  <AlertTriangle size={14} className="shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <Dialog.Close asChild>
                  <Button type="button" variant="ghost" size="sm" disabled={submitting}>
                    Cancel
                  </Button>
                </Dialog.Close>
                <Button type="submit" variant="aurora" size="sm" disabled={submitting}>
                  {submitting ? (
                    <>
                      <Loader2 size={13} className="animate-spin" />
                      <span>Submitting…</span>
                    </>
                  ) : (
                    <>
                      <Flag size={13} />
                      <span>Submit &amp; Hide</span>
                    </>
                  )}
                </Button>
              </div>
            </form>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
