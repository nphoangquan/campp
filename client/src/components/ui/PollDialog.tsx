import { useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import { Plus, Trash2, X } from './icons';
import { messageApi } from '../../services/api/message.api';
import Select from './controls/Select';
import { Checkbox } from './controls/Checkbox';

const DURATIONS: [number, string][] = [
  [1, '1 hour'],
  [4, '4 hours'],
  [8, '8 hours'],
  [24, '1 day'],
  [72, '3 days'],
  [168, '1 week'],
];
const MAX_OPTIONS = 10;

/** Ask the channel a question: 2–10 answers, one or several picks, for a set time. */
export default function PollDialog({
  channelId,
  channelName,
  onClose,
}: {
  channelId: string;
  channelName: string;
  onClose: () => void;
}) {
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState(['', '']);
  const [allowMultiple, setAllowMultiple] = useState(false);
  const [hours, setHours] = useState(24);
  const [sending, setSending] = useState(false);

  const filled = options.map((o) => o.trim()).filter(Boolean);
  const dupes = new Set(filled.map((o) => o.toLowerCase())).size !== filled.length;
  const ready = question.trim() && filled.length >= 2 && !dupes;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    setSending(true);
    try {
      await messageApi.createPoll(channelId, {
        question: question.trim(),
        options: filled,
        allowMultiple,
        durationHours: hours,
      });
      onClose();
    } catch (err) {
      toast.error(
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error || "Couldn't post the poll."
      );
      setSending(false);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[110] bg-black/50 flex items-center justify-center px-4"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
      onKeyDown={(e) => e.key === 'Escape' && onClose()}
    >
      <form
        onSubmit={submit}
        role="dialog"
        aria-modal="true"
        aria-labelledby="poll-title"
        className="w-full max-w-md max-h-[90dvh] flex flex-col bg-surface rounded-2xl shadow-[var(--shadow-pop)] overflow-hidden"
      >
        <div className="px-5 pt-5 flex items-start gap-3 shrink-0">
          <div className="flex-1 min-w-0">
            <h2 id="poll-title" className="text-fg font-bold text-lg">
              Create a poll
            </h2>
            <p className="text-fg-3 text-sm mt-0.5">Posted in #{channelName}.</p>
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

        <div className="px-5 pt-4 overflow-y-auto">
          <label
            htmlFor="poll-question"
            className="block text-[11px] font-semibold text-fg-3 uppercase tracking-[0.08em] mb-1.5"
          >
            Question
          </label>
          <input
            id="poll-question"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            maxLength={300}
            placeholder="What should we play tonight?"
            autoFocus
            className="w-full input text-sm px-3 h-10"
          />

          <p className="mt-4 mb-1.5 text-[11px] font-semibold text-fg-3 uppercase tracking-[0.08em]">Answers</p>
          <ul className="space-y-1.5">
            {options.map((o, i) => (
              <li key={i} className="flex gap-1.5">
                <input
                  value={o}
                  onChange={(e) => setOptions((list) => list.map((x, j) => (j === i ? e.target.value : x)))}
                  maxLength={55}
                  placeholder={`Answer ${i + 1}`}
                  aria-label={`Answer ${i + 1}`}
                  className="flex-1 min-w-0 input text-sm px-3 h-10"
                />
                {options.length > 2 && (
                  <button
                    type="button"
                    onClick={() => setOptions((list) => list.filter((_, j) => j !== i))}
                    aria-label={`Remove answer ${i + 1}`}
                    className="w-10 h-10 rounded-lg flex items-center justify-center text-fg-3 hover:text-mention hover:bg-surface-2 cursor-pointer shrink-0"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </li>
            ))}
          </ul>
          {options.length < MAX_OPTIONS && (
            <button
              type="button"
              onClick={() => setOptions((list) => [...list, ''])}
              className="mt-1.5 h-9 px-2.5 rounded-lg text-[13px] font-semibold text-fg-2 hover:text-fg hover:bg-surface-2 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" /> Add an answer
            </button>
          )}
          {dupes && <p className="mt-1 text-xs text-mention">Each answer must be different.</p>}

          <div className="mt-4 flex flex-wrap items-end gap-4 pb-1">
            <div>
              <label
                htmlFor="poll-duration"
                className="block text-[11px] font-semibold text-fg-3 uppercase tracking-[0.08em] mb-1.5"
              >
                Open for
              </label>
              <div className="w-[160px]">
                <Select
                  id="poll-duration"
                  ariaLabel="Open for"
                  value={hours}
                  onChange={setHours}
                  options={DURATIONS.map(([h, label]) => ({ value: h, label }))}
                />
              </div>
            </div>
            <Checkbox
              className="h-10 items-center"
              checked={allowMultiple}
              onChange={setAllowMultiple}
              label="Allow more than one answer"
            />
          </div>
        </div>

        <div className="mt-4 bg-surface-2 px-5 py-3.5 flex justify-end gap-2 shrink-0">
          <button type="button" onClick={onClose} className="btn-secondary text-sm">
            Cancel
          </button>
          <button type="submit" disabled={!ready || sending} className="btn-primary text-sm disabled:opacity-40">
            {sending ? 'Posting…' : 'Post poll'}
          </button>
        </div>
      </form>
    </div>,
    document.body
  );
}
