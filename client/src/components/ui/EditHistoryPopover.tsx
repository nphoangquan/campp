import { useEffect, useRef, useState } from 'react';
import { format } from 'date-fns';
import { X } from './icons';
import MarkdownContent from './MarkdownContent';
import { messageApi } from '../../services/api/message.api';

type Version = { content: string; editedAt: string; current?: boolean };

/** "(edited)" opens this: every kept version of a message, newest first. */
export default function EditHistoryPopover({
  messageId,
  anchor,
  onClose,
}: {
  messageId: string;
  anchor: DOMRect;
  onClose: () => void;
}) {
  const [versions, setVersions] = useState<Version[] | null>(null);
  const [failed, setFailed] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    messageApi
      .getEditHistory(messageId)
      .then(({ versions }) => alive && setVersions([...versions].reverse()))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [messageId]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  const width = Math.min(360, window.innerWidth - 16);
  const left = Math.max(8, Math.min(anchor.left, window.innerWidth - width - 8));
  const below = anchor.bottom + 6;
  const openUp = below + 320 > window.innerHeight;

  return (
    <div
      ref={ref}
      role="dialog"
      aria-label="Edit history"
      style={{
        left,
        width,
        ...(openUp ? { bottom: window.innerHeight - anchor.top + 6 } : { top: below }),
      }}
      className="fixed z-50 max-h-[320px] flex flex-col rounded-xl bg-surface shadow-[var(--shadow-pop)] overflow-hidden"
    >
      <div className="h-10 pl-3.5 pr-1.5 flex items-center shrink-0 shadow-[0_1px_0_var(--line)]">
        <span className="text-fg text-sm font-semibold">Edit history</span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close edit history"
          className="ml-auto w-8 h-8 rounded-lg flex items-center justify-center text-fg-3 hover:text-fg hover:bg-surface-2 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
      <div className="overflow-y-auto p-1.5">
        {failed ? (
          <p className="px-2 py-3 text-sm text-fg-3">Couldn't load the earlier versions. Try again in a moment.</p>
        ) : !versions ? (
          <div className="m-1.5 h-12 rounded-lg bg-surface-2 animate-pulse motion-reduce:animate-none" />
        ) : (
          <ol>
            {versions.map((v, i) => (
              <li key={i} className="px-2 py-2 rounded-lg">
                <p className="text-[11px] text-fg-4 tabular-nums mb-0.5">
                  {v.current ? 'Now' : i === versions.length - 1 ? 'Original' : 'Earlier'} ·{' '}
                  {format(new Date(v.editedAt), 'd MMM, HH:mm')}
                </p>
                <div className={`text-sm break-words ${v.current ? 'text-fg-2' : 'text-fg-3'}`}>
                  <MarkdownContent content={v.content} />
                </div>
              </li>
            ))}
          </ol>
        )}
        {versions && versions.length === 1 && (
          <p className="px-2 pb-2 text-xs text-fg-4">
            Earlier versions from before edit history was kept aren't available.
          </p>
        )}
      </div>
    </div>
  );
}
