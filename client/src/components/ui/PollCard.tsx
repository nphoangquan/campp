import { useEffect, useState } from 'react';
import { formatDistanceToNowStrict } from 'date-fns';
import { toast } from 'sonner';
import { Check, Poll as PollIcon } from './icons';
import { messageApi } from '../../services/api/message.api';
import { useMessageStore } from '../../stores/useMessageStore';
import type { Message } from '../../types';

/**
 * A poll in the chat. Before you vote (and while it's open) the options are choices; after you
 * vote, or once it ends, they turn into result bars with your pick marked.
 */
export default function PollCard({ message, meId, canEnd }: { message: Message; meId?: string; canEnd: boolean }) {
  const poll = message.poll!;
  const [, setTick] = useState(0);
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [changing, setChanging] = useState(false);

  const endsAt = new Date(poll.endsAt).getTime();
  const ended = endsAt <= Date.now();
  // Re-render when it closes (and each minute for the "ends in" text)
  useEffect(() => {
    if (ended) return;
    const t = setTimeout(() => setTick((n) => n + 1), Math.min(endsAt - Date.now() + 50, 60_000));
    return () => clearTimeout(t);
  });

  const mine = poll.options.filter((o) => meId && o.votes.includes(meId)).map((o) => o._id);
  const voted = mine.length > 0;
  const voters = new Set(poll.options.flatMap((o) => o.votes)).size;
  const totalVotes = poll.options.reduce((n, o) => n + o.votes.length, 0);
  const top = Math.max(0, ...poll.options.map((o) => o.votes.length));
  const showResults = ended || (voted && !changing);

  const submit = async (optionIds: string[]) => {
    setBusy(true);
    try {
      const { message: updated } = await messageApi.votePoll(message._id, optionIds);
      useMessageStore.getState().updateMessage(updated);
      setPicked([]);
      setChanging(false);
    } catch (err) {
      toast.error(
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error || "Couldn't vote. Try again."
      );
    } finally {
      setBusy(false);
    }
  };

  const choose = (id: string) => {
    if (poll.allowMultiple) setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
    else void submit([id]);
  };

  const end = async () => {
    try {
      const { message: updated } = await messageApi.endPoll(message._id);
      useMessageStore.getState().updateMessage(updated);
    } catch {
      toast.error("Couldn't end the poll. Try again.");
    }
  };

  return (
    <div className="mt-1 max-w-[440px] rounded-xl bg-surface-2/70 ring-1 ring-line p-3.5">
      <p className="flex items-start gap-2 text-fg font-semibold text-[15px] leading-snug">
        <PollIcon aria-hidden="true" className="w-4 h-4 mt-0.5 text-fg-3 shrink-0" />
        <span className="break-words min-w-0">{poll.question}</span>
      </p>
      <p className="mt-0.5 pl-6 text-xs text-fg-3">
        {ended ? 'Final results' : poll.allowMultiple ? 'Pick one or more' : 'Pick one'}
      </p>

      <ul className="mt-2.5 space-y-1.5" role={showResults ? undefined : 'group'} aria-label={poll.question}>
        {poll.options.map((o) => {
          const count = o.votes.length;
          const pct = totalVotes ? Math.round((count / totalVotes) * 100) : 0;
          const isMine = mine.includes(o._id);
          if (showResults) {
            return (
              <li
                key={o._id}
                className={`relative overflow-hidden rounded-lg px-3 h-10 flex items-center gap-2 ${isMine ? 'ring-1 ring-fg/40' : ''}`}
              >
                <span
                  aria-hidden="true"
                  className={`absolute inset-y-0 left-0 transition-[width] duration-500 ease-out motion-reduce:transition-none ${
                    ended && count === top && top > 0 ? 'bg-fg/20' : 'bg-fg/10'
                  }`}
                  style={{ width: `${pct}%` }}
                />
                <span className="relative flex-1 min-w-0 truncate text-sm text-fg font-medium">{o.text}</span>
                {isMine && <Check aria-label="Your vote" className="relative w-4 h-4 text-fg shrink-0" />}
                <span className="relative text-[13px] text-fg-2 tabular-nums shrink-0">
                  {pct}% · {count}
                </span>
              </li>
            );
          }
          const on = poll.allowMultiple ? picked.includes(o._id) : false;
          return (
            <li key={o._id}>
              <button
                type="button"
                disabled={busy}
                onClick={() => choose(o._id)}
                aria-pressed={poll.allowMultiple ? on : undefined}
                className={`w-full rounded-lg px-3 h-10 flex items-center gap-2.5 text-left text-sm font-medium cursor-pointer transition-colors disabled:opacity-60 ${
                  on ? 'bg-fg/15 text-fg' : 'bg-surface text-fg-2 hover:bg-raised hover:text-fg'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`w-4 h-4 shrink-0 flex items-center justify-center ${poll.allowMultiple ? 'rounded' : 'rounded-full'} ${
                    on ? 'bg-fg text-bg' : 'ring-2 ring-fg-4'
                  }`}
                >
                  {on && <Check className="w-3 h-3" />}
                </span>
                <span className="truncate">{o.text}</span>
              </button>
            </li>
          );
        })}
      </ul>

      <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-fg-3">
        <span className="tabular-nums">
          {voters} {voters === 1 ? 'vote' : 'votes'}
        </span>
        <span>·</span>
        <span>
          {ended ? 'Poll ended' : `Ends ${formatDistanceToNowStrict(new Date(poll.endsAt), { addSuffix: true })}`}
        </span>
        <span className="ml-auto flex gap-1">
          {!showResults && poll.allowMultiple && (
            <button
              type="button"
              disabled={busy || picked.length === 0}
              onClick={() => submit(picked)}
              className="h-7 px-3 rounded-md bg-fg text-bg font-semibold cursor-pointer disabled:opacity-40"
            >
              Vote
            </button>
          )}
          {!ended && voted && !changing && (
            <button
              type="button"
              onClick={() => {
                setChanging(true);
                setPicked(poll.allowMultiple ? mine : []);
              }}
              className="h-7 px-2 rounded-md font-semibold text-fg-2 hover:text-fg hover:bg-surface cursor-pointer"
            >
              Change vote
            </button>
          )}
          {!ended && changing && (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => submit([])}
                className="h-7 px-2 rounded-md font-semibold text-fg-2 hover:text-fg hover:bg-surface cursor-pointer"
              >
                Remove vote
              </button>
              <button
                type="button"
                onClick={() => setChanging(false)}
                className="h-7 px-2 rounded-md font-semibold text-fg-3 hover:text-fg hover:bg-surface cursor-pointer"
              >
                Cancel
              </button>
            </>
          )}
          {!ended && canEnd && (
            <button
              type="button"
              onClick={end}
              className="h-7 px-2 rounded-md font-semibold text-fg-3 hover:text-mention hover:bg-surface cursor-pointer"
            >
              End poll
            </button>
          )}
        </span>
      </div>
    </div>
  );
}
