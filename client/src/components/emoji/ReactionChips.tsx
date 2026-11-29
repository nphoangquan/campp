import { SmilePlus } from '../ui/icons';
import { AnyEmoji, emojiLabel } from './Emoji';

export interface Reaction {
  emoji: string;
  users: string[];
}

/**
 * The reaction row under a message: filled chips (yours tinted in link blue), then an
 * "Add reaction" pill that appears on hover. Same look as channel messages.
 */
export default function ReactionChips({
  reactions,
  meId,
  onToggle,
  onAdd,
}: {
  reactions: Reaction[];
  meId: string | undefined;
  onToggle: (emoji: string) => void;
  /** Omit to hide the add pill. */
  onAdd?: (anchor: DOMRect) => void;
}) {
  if (!reactions.length) return null;
  return (
    <div className="flex flex-wrap gap-1 mt-1.5">
      {reactions.map((r) => {
        const mine = r.users.some((u) => String(u) === meId);
        return (
          <button
            key={r.emoji}
            onClick={(e) => {
              e.stopPropagation();
              onToggle(r.emoji);
            }}
            aria-pressed={mine}
            aria-label={`${emojiLabel(r.emoji)} ${r.users.length} ${r.users.length === 1 ? 'reaction' : 'reactions'}${mine ? ', including yours' : ''}`}
            title={emojiLabel(r.emoji)}
            className={`flex items-center gap-1.5 h-7 pl-1.5 pr-2 rounded-lg text-[13px] cursor-pointer transition-colors ${
              mine
                ? 'bg-[color-mix(in_srgb,var(--link)_14%,transparent)] text-link shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--link)_55%,transparent)]'
                : 'bg-surface-2 text-fg-2 hover:bg-raised'
            }`}
          >
            <AnyEmoji value={r.emoji} className="w-[18px] h-[18px] object-contain" />
            <span className="font-semibold tabular-nums">{r.users.length}</span>
          </button>
        );
      })}
      {onAdd && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            onAdd((e.currentTarget as HTMLElement).getBoundingClientRect());
          }}
          aria-label="Add reaction"
          title="Add reaction"
          className="flex items-center h-7 px-2 rounded-lg bg-surface-2 text-fg-3 hover:text-fg hover:bg-raised cursor-pointer transition-colors opacity-0 group-hover/msg:opacity-100 focus-visible:opacity-100"
        >
          <SmilePlus className="w-4 h-4" />
        </button>
      )}
    </div>
  );
}
