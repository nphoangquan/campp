interface Props {
  status?: string;
  /** Colour of the ring that separates the dot from the avatar; match the surface behind it. */
  ringClass?: string;
  className?: string;
  /** Pixel size for large avatars (profile card); the default is 12px. */
  size?: number;
}

const LABEL: Record<string, string> = {
  online: 'Online',
  idle: 'Idle',
  dnd: 'Do not disturb',
  offline: 'Offline',
  invisible: 'Offline',
};

/**
 * Presence by shape as well as colour: a filled dot for online, a hollow ring for
 * idle, a filled dot with a bar for do-not-disturb, and a grey ring for offline.
 */
export default function StatusDot({ status = 'offline', ringClass = 'ring-surface', className = '', size }: Props) {
  const s = status === 'invisible' ? 'offline' : status;
  const base = `block rounded-full ${size ? 'ring-4' : 'w-3 h-3 ring-[2.5px]'} ${ringClass} ${className}`;
  const style = size ? { width: size, height: size } : undefined;
  const label = LABEL[s] ?? 'Offline';
  if (s === 'online') return <span role="img" aria-label={label} style={style} className={`${base} bg-online`} />;
  if (s === 'idle')
    return (
      <span
        role="img"
        aria-label={label}
        style={style}
        className={`${base} bg-surface ${size ? 'border-[4px]' : 'border-[3px]'} border-idle`}
      />
    );
  if (s === 'dnd')
    return (
      <span role="img" aria-label={label} style={style} className={`${base} bg-dnd flex items-center justify-center`}>
        <span className={size ? 'block w-[9px] h-[3px] bg-white' : 'block w-[6px] h-[2px] bg-white'} />
      </span>
    );
  return (
    <span
      role="img"
      aria-label={label}
      style={style}
      className={`${base} bg-surface ${size ? 'border-[3px]' : 'border-2'} border-fg-4`}
    />
  );
}
