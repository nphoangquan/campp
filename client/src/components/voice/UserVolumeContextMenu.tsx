import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useVoiceStore } from '../../stores/useVoiceStore';
import { setUserVolume } from '../../services/voice/webrtcService';

interface UserVolumeContextMenuProps {
  userId: string;
  displayName: string;
  x: number;
  y: number;
  onClose: () => void;
}

export default function UserVolumeContextMenu({ userId, displayName, x, y, onClose }: UserVolumeContextMenuProps) {
  const ref = useRef<HTMLDivElement>(null);
  const userVolumes = useVoiceStore((s) => s.userVolumes);
  const volume = userVolumes[userId] ?? 1;

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('mousedown', handler);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', handler);
      document.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  return createPortal(
    <div
      ref={ref}
      role="dialog"
      aria-label={`${displayName} volume`}
      className="pop fixed z-[100] w-60 p-3 rounded-xl animate-[pop-in_140ms_ease-out] motion-reduce:animate-none"
      style={{ left: Math.min(x, window.innerWidth - 248), top: Math.min(y, window.innerHeight - 130) }}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="flex items-baseline justify-between gap-2 mb-2">
        <label htmlFor={`vol-${userId}`} className="text-fg text-[13px] font-semibold truncate" title={displayName}>
          {displayName}
        </label>
        <span className="text-fg-3 text-xs tabular-nums shrink-0">{Math.round(volume * 100)}%</span>
      </div>
      <input
        id={`vol-${userId}`}
        type="range"
        min={0}
        max={1}
        step={0.01}
        value={volume}
        onChange={(e) => setUserVolume(userId, parseFloat(e.target.value))}
        className="w-full cursor-pointer accent-[var(--fg)]"
        autoFocus
      />
      <p className="text-fg-3 text-xs mt-1">Only changes how loud they are for you.</p>
    </div>,
    document.body
  );
}
