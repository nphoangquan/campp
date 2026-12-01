import { toast } from 'sonner';
import { AtSign, Hash, MessageSquare, X } from './icons';
import { AnyEmoji, renderEmojiText } from '../emoji/Emoji';
import { avatarStyle, identityColor, initials } from '../../utils/identity';

export interface NotifyPayload {
  kind: 'mention' | 'everyone' | 'here' | 'keyword' | 'all' | 'reaction' | 'dm';
  title: string;
  body: string;
  url: string;
  channelId?: string;
  keyword?: string;
  emoji?: string;
  author?: { id: string; name: string; avatar: string };
  server?: { id: string; name: string; icon: string } | null;
  channelName?: string;
  inThread?: boolean;
}

const DURATION = 7000;

/** What happened, said after the name ("mentioned you", "reacted", …) */
function Verb({ n }: { n: NotifyPayload }) {
  switch (n.kind) {
    case 'reaction':
      return (
        <>
          reacted <AnyEmoji value={n.emoji ?? '👍'} className="emoji inline-block w-[18px] h-[18px] align-[-4px]" /> to
          you
        </>
      );
    case 'everyone':
    case 'here':
      return <>pinged @{n.kind}</>;
    case 'keyword':
      return (
        <>
          said{' '}
          <span className="px-1.5 py-px rounded-md bg-[color-mix(in_oklab,var(--color-unread)_22%,transparent)] text-fg font-semibold">
            {n.keyword}
          </span>
        </>
      );
    case 'dm':
      return <>sent you a message</>;
    case 'all':
      return <>wrote</>;
    default:
      return <>mentioned you</>;
  }
}

/**
 * Camp's notice card: the person's face with the server's tile pinned to its corner, what they
 * did, where, and a quote of the message. The whole card is the link;
 * a thin line along the bottom shows the time left and stops while you hover.
 */
function Card({ n, id, onOpen }: { n: NotifyPayload; id: string | number; onOpen: () => void }) {
  const who = n.author;
  const color = identityColor(who?.id);
  const open = () => {
    toast.dismiss(id);
    onOpen();
  };
  const where = n.kind === 'dm' ? 'Direct message' : `${n.inThread ? 'Thread ' : '#'}${n.channelName ?? ''}`;
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={open}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), open())}
      aria-label={`${n.title}. Open`}
      className="pop group/nt relative w-[360px] max-w-[calc(100vw-32px)] rounded-xl p-3 pr-9 flex gap-3 text-left cursor-pointer overflow-hidden font-sans transition-transform duration-150 hover:-translate-y-px focus-visible:outline focus-visible:outline-2 focus-visible:outline-link"
    >
      {/* face + place */}
      <span className="relative shrink-0 w-10 h-10">
        <span
          className="w-10 h-10 rounded-full overflow-hidden flex items-center justify-center text-[15px] font-semibold"
          style={avatarStyle(who?.id)}
        >
          {who?.avatar ? (
            <img src={who.avatar} alt="" className="w-full h-full object-cover" />
          ) : (
            (who?.name ?? '?').charAt(0)
          )}
        </span>
        {n.server ? (
          <span
            className="absolute -right-1.5 -bottom-1.5 w-[18px] h-[18px] rounded-[6px] overflow-hidden bg-surface-2 text-fg text-[8px] font-bold flex items-center justify-center shadow-[0_0_0_2.5px_var(--surface)]"
            title={n.server.name}
          >
            {n.server.icon ? (
              <img src={n.server.icon} alt="" className="w-full h-full object-cover" />
            ) : (
              initials(n.server.name)
            )}
          </span>
        ) : (
          <span className="absolute -right-1.5 -bottom-1.5 w-[18px] h-[18px] rounded-full bg-surface-2 text-fg-2 flex items-center justify-center shadow-[0_0_0_2.5px_var(--surface)]">
            <MessageSquare className="w-3 h-3" />
          </span>
        )}
      </span>

      <span className="min-w-0 flex-1">
        <span className="block text-[14px] leading-snug text-fg-2">
          <span className="font-semibold" style={{ color }}>
            {who?.name ?? 'Someone'}
          </span>{' '}
          <Verb n={n} />
        </span>
        <span className="mt-0.5 flex items-center gap-1 text-[12px] text-fg-3 min-w-0">
          {n.kind === 'mention' ? (
            <AtSign className="w-3 h-3 shrink-0" />
          ) : n.kind !== 'dm' ? (
            <Hash className="w-3 h-3 shrink-0" />
          ) : null}
          <span className="truncate">
            {where.replace(/^#/, '')}
            {n.server && <span className="text-fg-4"> · {n.server.name}</span>}
          </span>
        </span>
        {n.body && (
          <span className="mt-2 block rounded-lg bg-surface-2 px-2.5 py-1.5 text-[13px] leading-snug text-fg line-clamp-2 break-words">
            {renderEmojiText(n.body, `nt-${n.url}`)}
          </span>
        )}
      </span>

      <button
        type="button"
        aria-label="Dismiss"
        onClick={(e) => {
          e.stopPropagation();
          toast.dismiss(id);
        }}
        className="absolute top-2 right-2 w-6 h-6 rounded-md flex items-center justify-center text-fg-4 hover:text-fg hover:bg-surface-2 opacity-0 group-hover/nt:opacity-100 focus-visible:opacity-100 cursor-pointer transition-opacity"
      >
        <X className="w-3.5 h-3.5" />
      </button>

      {/* time left: stops while hovered, like the toast itself */}
      <span
        aria-hidden="true"
        className="absolute left-0 bottom-0 h-[2px] w-full origin-left animate-[nt-time_linear_forwards] group-hover/nt:[animation-play-state:paused] motion-reduce:hidden"
        style={{ background: 'var(--fg-4)', animationDuration: `${DURATION}ms`, opacity: 0.5 }}
      />
    </div>
  );
}

/** Show a notice; clicking it opens `n.url` through `go`. Same channel/thread replaces the last one. */
export function showNotifyToast(n: NotifyPayload, go: (url: string) => void): void {
  toast.custom((id) => <Card n={n} id={id} onOpen={() => go(n.url)} />, {
    id: `notify:${n.kind === 'dm' ? n.url : `${n.channelId}:${n.kind}`}`,
    duration: DURATION,
    unstyled: true,
    // the card is its own surface: drop the shared toast shell around it
    classNames: { toast: 'camp-toast-bare' },
  });
}
