import { useCallback, useEffect, useState } from 'react';
import { formatDistanceToNowStrict } from 'date-fns';
import { toast } from 'sonner';
import { Page, Card } from './kit';
import { Check, X, Trash2 } from '../ui/icons';
import { REPORT_REASON_LABELS, safetyApi, type ReportItem, type ReportStatus } from '../../services/api/safety.api';
import { messageApi } from '../../services/api/message.api';
import { getSocket } from '../../services/socket/socketService';

const TABS: [ReportStatus, string][] = [
  ['open', 'Open'],
  ['resolved', 'Resolved'],
  ['dismissed', 'Dismissed'],
];

/** Moderators' queue of reported messages: delete the message, resolve, or dismiss. */
export default function ReportsPage({ serverId }: { serverId: string }) {
  const [status, setStatus] = useState<ReportStatus>('open');
  const [reports, setReports] = useState<ReportItem[] | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [openCount, setOpenCount] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await safetyApi.listReports(serverId, status);
      setReports(r.reports);
      setHasMore(r.hasMore);
      setOpenCount(r.openCount);
    } catch {
      setReports([]);
      toast.error("Couldn't load reports. Try again.");
    }
  }, [serverId, status]);

  useEffect(() => {
    setReports(null);
    load();
  }, [load]);

  // New reports (or another moderator closing one) refresh the list
  useEffect(() => {
    const socket = getSocket();
    const onChange = (p: { serverId: string }) => p.serverId === serverId && load();
    socket?.on('reportsChanged', onChange);
    return () => {
      socket?.off('reportsChanged', onChange);
    };
  }, [serverId, load]);

  const more = async () => {
    const last = reports?.[reports.length - 1];
    if (!last) return;
    try {
      const r = await safetyApi.listReports(serverId, status, last._id);
      setReports((prev) => [...(prev ?? []), ...r.reports]);
      setHasMore(r.hasMore);
    } catch {
      toast.error("Couldn't load more. Try again.");
    }
  };

  const close = async (r: ReportItem, next: 'resolved' | 'dismissed', deleteMessage = false) => {
    setBusy(r._id);
    try {
      if (deleteMessage) {
        try {
          await messageApi.deleteMessage(r.messageId);
        } catch (err) {
          // already gone counts as done; anything else stops here, report stays open
          if ((err as { response?: { status?: number } })?.response?.status !== 404) {
            toast.error("Couldn't delete the message, so the report stays open. Check your permissions and try again.");
            return;
          }
        }
      }
      await safetyApi.closeReport(r._id, next);
      setReports((prev) => (prev ?? []).filter((x) => x._id !== r._id));
      setOpenCount((n) => Math.max(0, n - 1));
      toast.success(
        deleteMessage ? 'Message deleted and report resolved' : next === 'resolved' ? 'Resolved' : 'Dismissed'
      );
    } catch {
      toast.error("Couldn't update the report. Try again.");
    } finally {
      setBusy(null);
    }
  };

  const channelName = (r: ReportItem) => (typeof r.channelId === 'object' ? r.channelId.name : 'a channel');

  return (
    <Page
      title="Reports"
      description="Messages members flagged for moderators. Reporters stay anonymous to the people they report."
    >
      <div
        role="tablist"
        aria-label="Report status"
        className="inline-flex gap-0.5 p-0.5 rounded-lg bg-surface-2 self-start"
      >
        {TABS.map(([key, label]) => (
          <button
            key={key}
            role="tab"
            aria-selected={status === key}
            onClick={() => setStatus(key)}
            className={`h-8 px-3 rounded-md text-[13px] font-semibold cursor-pointer transition-colors inline-flex items-center gap-1.5 ${
              status === key ? 'bg-surface text-fg shadow-[var(--shadow-soft)]' : 'text-fg-3 hover:text-fg'
            }`}
          >
            {label}
            {key === 'open' && openCount > 0 && (
              <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-chip-red text-white text-[11px] font-bold tabular-nums flex items-center justify-center">
                {openCount > 99 ? '99+' : openCount}
              </span>
            )}
          </button>
        ))}
      </div>

      <Card>
        {!reports ? (
          <div
            className="h-24 rounded-lg bg-surface-2 animate-pulse motion-reduce:animate-none"
            aria-label="Loading reports"
          />
        ) : reports.length === 0 ? (
          <p className="text-sm text-fg-3 py-2">
            {status === 'open' ? 'Nothing waiting. Reported messages show up here.' : `No ${status} reports.`}
          </p>
        ) : (
          <ul className="-mx-2 divide-y divide-line">
            {reports.map((r) => (
              <li key={r._id} className="px-2 py-3.5">
                <p className="text-[13px] text-fg-3">
                  <span className="font-semibold text-fg-2">{REPORT_REASON_LABELS[r.reason]}</span> ·{' '}
                  {r.targetUserId?.displayName ?? 'Someone'} in #{channelName(r)} · reported by{' '}
                  {r.reporterId?.displayName ?? 'someone'} ·{' '}
                  {formatDistanceToNowStrict(new Date(r.createdAt), { addSuffix: true })}
                </p>
                <blockquote className="mt-1.5 rounded-lg bg-surface-2 px-3 py-2 text-sm text-fg-2 whitespace-pre-wrap break-words line-clamp-6">
                  {r.snapshot || <span className="italic text-fg-4">Attachment only</span>}
                </blockquote>
                {r.details && <p className="mt-1.5 text-[13px] text-fg-3">“{r.details}”</p>}
                {r.status === 'open' ? (
                  <div className="mt-2.5 flex flex-wrap gap-2">
                    <a
                      href={`/channels/${serverId}/${typeof r.channelId === 'object' ? r.channelId._id : r.channelId}?m=${r.messageId}`}
                      className="h-8 px-3 rounded-lg bg-surface-2 text-fg-2 hover:text-fg hover:bg-raised text-[13px] font-semibold inline-flex items-center gap-1.5 no-underline"
                    >
                      Go to message
                    </a>
                    <button
                      type="button"
                      disabled={busy === r._id}
                      onClick={() => close(r, 'resolved', true)}
                      className="h-8 px-3 rounded-lg bg-[var(--mention-tint)] text-mention text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                      <Trash2 className="w-3.5 h-3.5" /> Delete message
                    </button>
                    <button
                      type="button"
                      disabled={busy === r._id}
                      onClick={() => close(r, 'resolved')}
                      className="h-8 px-3 rounded-lg bg-surface-2 text-fg-2 hover:text-fg hover:bg-raised text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                      <Check className="w-3.5 h-3.5" /> Mark resolved
                    </button>
                    <button
                      type="button"
                      disabled={busy === r._id}
                      onClick={() => close(r, 'dismissed')}
                      className="h-8 px-3 rounded-lg text-fg-3 hover:text-fg hover:bg-surface-2 text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                      <X className="w-3.5 h-3.5" /> Dismiss
                    </button>
                  </div>
                ) : (
                  r.handledBy && (
                    <p className="mt-1.5 text-xs text-fg-4">
                      {r.status === 'resolved' ? 'Resolved' : 'Dismissed'} by {r.handledBy.displayName}
                      {r.handledAt ? ` · ${formatDistanceToNowStrict(new Date(r.handledAt), { addSuffix: true })}` : ''}
                    </p>
                  )
                )}
              </li>
            ))}
          </ul>
        )}
        {hasMore && (
          <button
            type="button"
            onClick={more}
            className="mt-2 w-full h-9 rounded-lg text-[13px] font-semibold text-fg-2 hover:text-fg hover:bg-surface-2 cursor-pointer"
          >
            Load older reports
          </button>
        )}
      </Card>
    </Page>
  );
}
