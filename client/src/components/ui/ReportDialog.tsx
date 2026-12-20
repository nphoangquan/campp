import { useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import { X } from './icons';
import { RadioRow } from './controls/Checkbox';
import { REPORT_REASON_LABELS, safetyApi, type ReportReason } from '../../services/api/safety.api';

/** Report one message to the server's moderators: a reason, optional details. */
export default function ReportDialog({
  messageId,
  authorName,
  onClose,
}: {
  messageId: string;
  authorName: string;
  onClose: () => void;
}) {
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [details, setDetails] = useState('');
  const [sending, setSending] = useState(false);

  const submit = async () => {
    if (!reason) return;
    setSending(true);
    try {
      await safetyApi.report(messageId, reason, details.trim() || undefined);
      toast.success("Report sent. The server's moderators will take a look.");
      onClose();
    } catch (err) {
      const msg = (err as { response?: { data?: { error?: string } } })?.response?.data?.error;
      toast.error(msg || "Couldn't send the report. Try again.");
      setSending(false);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[110] bg-black/50 flex items-center justify-center px-4"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
      onKeyDown={(e) => e.key === 'Escape' && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="report-title"
        className="w-full max-w-md max-h-[88dvh] bg-surface rounded-xl shadow-[var(--shadow-pop)] overflow-y-auto"
      >
        <div className="px-5 pt-5 flex items-start gap-3">
          <div className="flex-1 min-w-0">
            <h2 id="report-title" className="text-fg font-bold text-lg">
              Report message
            </h2>
            <p className="text-fg-3 text-sm mt-0.5">
              From {authorName}. Only this server's moderators see reports, and they won't see who sent it to{' '}
              {authorName}.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="-mr-1.5 w-8 h-8 rounded-lg flex items-center justify-center text-fg-3 hover:text-fg hover:bg-surface-2 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <fieldset className="px-5 mt-5">
          <legend className="text-[11px] font-semibold text-fg-3 uppercase tracking-[0.08em] mb-2">
            What's wrong?
          </legend>
          <div className="space-y-1">
            {(Object.keys(REPORT_REASON_LABELS) as ReportReason[]).map((r) => (
              <RadioRow
                key={r}
                name="report-reason"
                value={r}
                checked={reason === r}
                onChange={() => setReason(r)}
                autoFocus={r === 'spam'}
                label={REPORT_REASON_LABELS[r]}
              />
            ))}
          </div>
        </fieldset>
        <div className="px-5 pt-3">
          <label
            htmlFor="report-details"
            className="block text-[11px] font-semibold text-fg-3 uppercase tracking-[0.08em] mb-1.5"
          >
            Anything else? <span className="normal-case tracking-normal font-normal text-fg-4">(optional)</span>
          </label>
          <textarea
            id="report-details"
            value={details}
            onChange={(e) => setDetails(e.target.value)}
            maxLength={500}
            rows={3}
            placeholder="Context that helps the moderators decide"
            className="w-full input text-sm px-3 py-2 resize-none"
          />
        </div>
        <div className="mt-4 bg-surface-2 px-5 py-3.5 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="btn-secondary text-sm">
            Cancel
          </button>
          <button
            type="button"
            onClick={submit}
            disabled={!reason || sending}
            className="btn-danger text-sm disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {sending ? 'Sending…' : 'Send report'}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
