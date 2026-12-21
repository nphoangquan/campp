/**
 * A free limit against its Camp Plus limit, to scale: the pale part is what everyone has, the solid
 * part is what Plus adds. `used` marks where the thing the person is trying to send falls.
 */
export default function LimitScale({
  free,
  plus,
  freeLabel,
  plusLabel,
  used,
}: {
  free: number;
  plus: number;
  freeLabel: string;
  plusLabel: string;
  used?: number;
}) {
  const at = (n: number) => `${Math.min(100, (n / plus) * 100)}%`;
  return (
    <div>
      <div className="relative" aria-hidden="true">
        <div className="flex h-1.5 gap-0.5 rounded-full overflow-hidden">
          <span className="bg-line-strong" style={{ width: at(free) }} />
          <span className="flex-1 bg-fg" />
        </div>
        {used !== undefined && (
          <span
            className="absolute -top-[5px] h-4 w-1 -ml-0.5 rounded-full bg-tick-now ring-2 ring-surface"
            style={{ left: at(used) }}
          />
        )}
      </div>
      <p className="mt-2 flex flex-wrap justify-between gap-x-4 text-[13px] tabular-nums">
        <span className="text-fg-3">Free: {freeLabel}</span>
        <span className="text-fg font-semibold">Plus: {plusLabel}</span>
      </p>
    </div>
  );
}
