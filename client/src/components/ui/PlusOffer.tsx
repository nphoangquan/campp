import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from './icons';
import { PlusCampfire, PlusMark } from './PlusMark';
import LimitScale from './LimitScale';
import { MESSAGE_MAX, PLUS_MESSAGE_MAX } from './CharCounter';
import { useUIStore, type PlusOffer as Offer } from '../../stores/useUIStore';

const n = (x: number) => x.toLocaleString('en-US');

/** What each blocked action gets in return with Plus. Limits match server/src/config/plus.ts. */
function copyFor(offer: Offer): { title: string; body: string; show: ReactNode } {
  if (offer.reason === 'length')
    return {
      title: 'This message is too long for the free plan',
      body: offer.length
        ? `It’s ${n(offer.length)} characters. Shorten it to ${n(MESSAGE_MAX)}, or send it as it is with Camp Plus.`
        : `Shorten it to ${n(MESSAGE_MAX)} characters, or send it as it is with Camp Plus.`,
      show: (
        <LimitScale
          free={MESSAGE_MAX}
          plus={PLUS_MESSAGE_MAX}
          freeLabel={n(MESSAGE_MAX)}
          plusLabel={`${n(PLUS_MESSAGE_MAX)} characters`}
          used={offer.length}
        />
      ),
    };
  if (offer.reason === 'upload')
    return {
      title: 'That’s over the free upload limit',
      body: 'Free covers files up to 25 MB, videos up to 100 MB and 2 GB a day. Camp Plus takes files up to 200 MB and 10 GB a day.',
      show: <LimitScale free={25} plus={200} freeLabel="25 MB a file" plusLabel="200 MB a file" />,
    };
  return {
    title: 'This emoji lives in another server',
    body: 'With Camp Plus you can use the emoji of every server you’re in, in any channel, DM or reaction.',
    show: (
      <div className="flex items-center gap-3 min-w-0">
        {offer.emoji ? (
          <>
            <img src={offer.emoji.url} alt="" className="w-12 h-12 shrink-0 object-contain" draggable={false} />
            <span className="min-w-0 truncate text-[14px] font-medium text-fg-2">:{offer.emoji.name}:</span>
          </>
        ) : (
          <PlusMark className="w-10 h-10 text-fg" />
        )}
      </div>
    ),
  };
}

/**
 * Shown when someone reaches for something only Camp Plus allows (another server's emoji, a long
 * message, a big file), instead of an error: what they tried, what Plus gives, and the way to it.
 */
export default function PlusOffer() {
  const offer = useUIStore((s) => s.plusOffer);
  const setOffer = useUIStore((s) => s.setPlusOffer);
  const setShowUserSettings = useUIStore((s) => s.setShowUserSettings);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!offer) return;
    const back = document.activeElement as HTMLElement | null;
    box.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOffer(null);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      back?.focus?.({ preventScroll: true });
    };
  }, [offer, setOffer]);

  if (!offer) return null;
  const { title, body, show } = copyFor(offer);
  const close = () => setOffer(null);

  return createPortal(
    <div
      className="fixed inset-0 bg-black/50 flex items-center justify-center z-[70] p-4"
      onMouseDown={(e) => e.target === e.currentTarget && close()}
    >
      <div
        ref={box}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="plus-offer-title"
        aria-describedby="plus-offer-body"
        className="relative bg-surface rounded-xl shadow-[var(--shadow-pop)] w-full max-w-[420px] max-h-full flex flex-col overflow-hidden outline-none animate-[pop-in_160ms_ease-out] motion-reduce:animate-none"
      >
        <button
          type="button"
          onClick={close}
          aria-label="Close"
          className="absolute top-3 right-3 z-[2] w-8 h-8 inline-flex items-center justify-center rounded-lg text-white/70 hover:text-white hover:bg-white/10 active:bg-white/15 transition-colors cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
        <div className="overflow-y-auto">
          <PlusCampfire className="h-[180px]" markClassName="w-[80px] h-[80px]" />
          <div className="p-6">
            <h2
              id="plus-offer-title"
              className="text-fg font-bold text-[18px] leading-snug tracking-[-0.01em] [text-wrap:balance]"
            >
              {title}
            </h2>
            <p id="plus-offer-body" className="mt-2 text-[14px] leading-relaxed text-fg-3">
              {body}
            </p>
            <div className="mt-6">{show}</div>
          </div>
        </div>
        <div className="shrink-0 px-6 py-4 bg-surface-2/60 flex flex-wrap items-center justify-end gap-2">
          <button type="button" onClick={close} className="btn-ghost text-sm h-9 py-0">
            Not now
          </button>
          <button
            type="button"
            onClick={() => {
              close();
              setShowUserSettings(true, 'plus');
            }}
            className="btn-primary text-sm h-9 py-0"
          >
            See Camp Plus
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
