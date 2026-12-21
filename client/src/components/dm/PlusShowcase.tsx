import { useRef, type ReactNode } from 'react';
import { ChevronLeft, Paperclip } from '../ui/icons';
import InboxButton from '../ui/InboxButton';
import LimitScale from '../ui/LimitScale';
import { PlusFirelight, PlusMark, PlusStars } from '../ui/PlusMark';
import { MESSAGE_MAX, PLUS_MESSAGE_MAX } from '../ui/CharCounter';
import BuyPlus from '../settings/BuyPlus';
import { useAuthStore } from '../../stores/useAuthStore';
import { useEmojiStore } from '../../stores/useEmojiStore';
import { useUIStore } from '../../stores/useUIStore';
import { isPlus } from '../../utils/plus';
import { avatarStyle, nameStyle } from '../../utils/identity';

const n = (x: number) => x.toLocaleString('en-US');
// same style as the buy card's dates, so the page shows one date format
const dateFmt = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

const reduceMotion = () => {
  const pref = document.documentElement.dataset.motion;
  return pref ? pref === 'reduce' : matchMedia('(prefers-reduced-motion: reduce)').matches;
};

/** A limit row: what it is on the left, free against Plus to scale on the right. */
function Limit({ name, note, children }: { name: string; note?: string; children: ReactNode }) {
  return (
    <li className="py-4 first:pt-0 last:pb-0 grid gap-x-8 gap-y-3 @xl:grid-cols-[168px_minmax(0,1fr)] @xl:items-center">
      <div>
        <p className="text-fg font-medium text-[14px]">{name}</p>
        {note && <p className="mt-0.5 text-fg-3 text-[13px] text-pretty">{note}</p>}
      </div>
      {children}
    </li>
  );
}

/**
 * The Camp Plus page opened from the row above Friends. One night scene from top to bottom: stars
 * over the headline, the cards floating on the dark, and the firelight waiting at the bottom where
 * the buy card sits, so scrolling walks toward the fire. Dark in both themes (a nested dark scope).
 */
export default function PlusShowcase({ onBack }: { onBack?: () => void }) {
  const user = useAuthStore((s) => s.user);
  const byServer = useEmojiStore((s) => s.byServer);
  const buyRef = useRef<HTMLDivElement>(null);
  const plus = isPlus(user);
  const until = plus ? new Date(user!.plusUntil!) : null;
  const daysLeft = until ? Math.ceil((until.getTime() - Date.now()) / 86_400_000) : 0;
  const emoji = Object.values(byServer).flat();

  const toBuy = () => buyRef.current?.scrollIntoView({ behavior: reduceMotion() ? 'auto' : 'smooth', block: 'start' });

  return (
    <div className="flex-1 flex flex-col bg-bg min-w-0 overflow-hidden">
      <div className="h-12 px-4 flex items-center gap-3 bg-surface shadow-[0_1px_0_var(--line)] relative z-[1] shrink-0">
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to messages"
            className="-ml-2 w-10 h-10 flex items-center justify-center rounded-lg text-fg-3 hover:text-fg hover:bg-surface-2 transition-colors cursor-pointer"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
        )}
        <h1 className="flex items-center gap-2 text-fg font-semibold text-[15px]">
          <PlusMark className="w-[18px] h-[18px]" />
          Camp Plus
        </h1>
        <div className="ml-auto">
          <InboxButton />
        </div>
      </div>

      <div data-theme="dark" className="@container flex-1 overflow-y-auto bg-ember-night text-fg">
        <div className="relative isolate min-h-full flex flex-col">
          <div aria-hidden="true" className="absolute inset-0 -z-[1] overflow-hidden">
            <PlusStars className="absolute inset-x-0 top-0 h-[65%]" />
            <PlusFirelight
              className="absolute inset-x-0 bottom-0 h-[900px]"
              glowClassName="w-[min(1300px,180%)] h-[780px] -bottom-[360px]"
              rise={640}
              wide
            />
          </div>

          <header className="px-6 pt-14 @xl:pt-20 pb-12 flex flex-col items-center text-center">
            <div className="relative grid place-items-center">
              <div
                aria-hidden="true"
                className="plus-glow absolute w-[220px] h-[160px] left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/3 rounded-full"
              />
              <PlusMark live className="relative plus-mark-in w-[96px] h-[96px]" />
            </div>
            <h2 className="mt-7 max-w-[18ch] text-white font-bold text-[32px] @xl:text-[44px] leading-[1.08] tracking-[-0.03em] text-balance">
              {plus ? 'You have Camp Plus' : 'More room around the fire'}
            </h2>
            <p className="mt-4 max-w-[46ch] text-white/70 text-[15px] leading-relaxed text-pretty">
              {plus
                ? `Yours until ${dateFmt.format(until!)}, ${n(daysLeft)} ${daysLeft === 1 ? 'day' : 'days'} left. It doesn’t renew by itself.`
                : 'Longer messages, bigger files and your server emoji everywhere. Everything that’s free stays free.'}
            </p>
            <button
              type="button"
              onClick={toBuy}
              className={`mt-7 h-11 px-6 rounded-lg font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-ember-night transition-colors duration-150 cursor-pointer ${
                plus
                  ? 'text-white ring-1 ring-inset ring-white/25 hover:bg-white/10 active:bg-white/15'
                  : 'bg-white text-ember-night hover:bg-white/85 active:bg-white/75'
              }`}
            >
              {plus ? 'Add more time' : 'Get Camp Plus'}
            </button>
          </header>

          <div className="w-full max-w-[720px] mx-auto px-4 @xl:px-8 grid gap-3">
            <section aria-labelledby="plus-look" className="bg-surface rounded-xl p-5">
              <h3 id="plus-look" className="text-fg font-semibold text-[15px]">
                {plus ? 'How your messages look' : 'How your messages would look'}
              </h3>
              <div className="mt-4 rounded-lg bg-bg p-4 flex gap-3" aria-hidden="true">
                {user?.avatar ? (
                  <img src={user.avatar} alt="" className="w-10 h-10 rounded-full object-cover shrink-0" />
                ) : (
                  <span
                    style={avatarStyle(user?._id)}
                    className="w-10 h-10 rounded-full shrink-0 grid place-items-center font-bold text-[15px]"
                  >
                    {user?.displayName?.[0]?.toUpperCase()}
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-2 min-w-0">
                    <span style={nameStyle(user?._id)} className="truncate font-semibold text-[15px]">
                      {user?.displayName}
                    </span>
                    <span className="text-fg-4 text-[12px] shrink-0">Today</span>
                  </p>
                  <p className="mt-0.5 text-fg-2 text-[15px] leading-relaxed">
                    Back from the lake. Here’s the whole trip, uncut.
                    {emoji.slice(0, 3).map((e) => (
                      <img
                        key={e._id}
                        src={e.url}
                        alt=""
                        loading="lazy"
                        className="inline-block w-[22px] h-[22px] object-contain align-[-5px] ml-1"
                      />
                    ))}
                  </p>
                  <div className="mt-2 inline-flex items-center gap-3 max-w-full rounded-lg bg-surface-2 pl-3 pr-4 h-12">
                    <Paperclip className="w-5 h-5 text-fg-3 shrink-0" />
                    <span className="min-w-0">
                      <span className="block truncate text-link text-[14px] font-medium">lake-trip.mp4</span>
                      <span className="block text-fg-3 text-[12px] tabular-nums">180 MB</span>
                    </span>
                  </div>
                  {emoji.length > 3 && (
                    <div className="mt-2 flex flex-wrap gap-1">
                      {emoji.slice(3, 6).map((e, i) => (
                        <span
                          key={e._id}
                          className="h-7 pl-1.5 pr-2 rounded-md bg-surface-2 inline-flex items-center gap-1 text-fg-2 text-[12px] font-semibold tabular-nums"
                        >
                          <img src={e.url} alt="" loading="lazy" className="w-[18px] h-[18px] object-contain" />
                          {[4, 2, 1][i]}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
              <p className="mt-4 text-fg-3 text-[13px] leading-relaxed text-pretty">
                Your server emoji work in every server, in DMs and as reactions. A 180 MB video goes through; without
                Plus, videos stop at 100 MB. Your profile gets a Plus badge.
              </p>
            </section>

            <section aria-labelledby="plus-room" className="bg-surface rounded-xl p-5">
              <h3 id="plus-room" className="text-fg font-semibold text-[15px] mb-4">
                More room
              </h3>
              <ul className="divide-y divide-line">
                <Limit name="Message length">
                  <LimitScale
                    free={MESSAGE_MAX}
                    plus={PLUS_MESSAGE_MAX}
                    freeLabel={n(MESSAGE_MAX)}
                    plusLabel={`${n(PLUS_MESSAGE_MAX)} characters`}
                  />
                </Limit>
                <Limit name="File size" note="Videos: 100 MB free, 200 MB with Plus.">
                  <LimitScale free={25} plus={200} freeLabel="25 MB" plusLabel="200 MB" />
                </Limit>
                <Limit name="Uploads a day">
                  <LimitScale free={2} plus={10} freeLabel="2 GB" plusLabel="10 GB" />
                </Limit>
              </ul>
            </section>
          </div>

          <div ref={buyRef} className="w-full max-w-[720px] mx-auto px-4 @xl:px-8 mt-auto pt-24 pb-28 grid gap-3">
            <BuyPlus extending={plus} history={false} />
            <p className="text-center text-white/60 text-[13px]">
              Past payments are in{' '}
              <button
                type="button"
                onClick={() => useUIStore.getState().setShowUserSettings(true, 'plus')}
                className="text-white underline underline-offset-2 decoration-white/40 hover:decoration-white cursor-pointer"
              >
                Settings
              </button>
              .
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
