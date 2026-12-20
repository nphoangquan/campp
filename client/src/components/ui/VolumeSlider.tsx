/** A named 0–100% slider for menus (a volume from 0 to 1) */
export default function VolumeSlider({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
}) {
  return (
    <div className="px-2.5 pt-1.5 pb-2.5">
      <div className="flex items-baseline justify-between mb-1.5">
        <span className="text-[13.5px] text-fg font-medium">{label}</span>
        <span className="text-xs text-fg-3 tabular-nums">{Math.round(value * 100)}%</span>
      </div>
      <input
        type="range"
        min={0}
        max={100}
        value={Math.round(value * 100)}
        onChange={(e) => onChange(Number(e.target.value) / 100)}
        aria-label={label}
        className="w-full accent-[var(--fg)] cursor-pointer"
      />
    </div>
  );
}
