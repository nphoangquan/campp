import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X, Hash, Users } from '../ui/icons';
import type { ServerData } from '../../types';

interface Props {
  server: ServerData;
  onClose: () => void;
}

/** Shown once after joining a server: what you joined and how big it is, then straight in. */
export default function WelcomeScreen({ server, onClose }: Props) {
  const channelCount = Array.isArray(server.channels) ? server.channels.length : 0;
  const memberCount = server.members?.length || 0;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return createPortal(
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 px-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="welcome-title"
        className="bg-surface rounded-xl shadow-[var(--shadow-pop)] w-full max-w-md max-h-[88dvh] overflow-y-auto animate-[pop-in_180ms_ease-out] motion-reduce:animate-none"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="relative px-6 pt-8 pb-6 text-center">
          <button
            onClick={onClose}
            aria-label="Close"
            className="absolute top-3 right-3 w-8 h-8 rounded-lg flex items-center justify-center text-fg-3 hover:text-fg hover:bg-surface-2 cursor-pointer transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
          <span className="w-16 h-16 rounded-xl bg-fg text-bg flex items-center justify-center mx-auto mb-4 overflow-hidden">
            {server.icon ? (
              <img src={server.icon} alt="" className="w-full h-full object-cover" />
            ) : (
              <span className="text-2xl font-bold">{server.name?.charAt(0).toUpperCase() || 'S'}</span>
            )}
          </span>
          <p className="text-fg-3 text-sm">You're in.</p>
          <h1 id="welcome-title" className="text-[22px] font-bold tracking-[-0.01em] text-fg mt-0.5">
            {server.name}
          </h1>
          {server.description && <p className="text-fg-2 text-sm mt-2 max-w-[40ch] mx-auto">{server.description}</p>}
          <div className="mt-5 inline-flex items-center gap-4 text-[13px] text-fg-2">
            <span className="inline-flex items-center gap-1.5">
              <Hash className="w-4 h-4 text-fg-3" />
              <span className="tabular-nums font-semibold text-fg">{channelCount}</span> channels
            </span>
            <span className="w-1 h-1 rounded-full bg-line-strong" aria-hidden="true" />
            <span className="inline-flex items-center gap-1.5">
              <Users className="w-4 h-4 text-fg-3" />
              <span className="tabular-nums font-semibold text-fg">{memberCount}</span> members
            </span>
          </div>
        </div>
        <div className="px-6 pb-6">
          <button onClick={onClose} className="btn-primary w-full h-11 py-0 cursor-pointer" autoFocus>
            Start chatting
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
