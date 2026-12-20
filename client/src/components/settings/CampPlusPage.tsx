import type { ReactNode } from 'react';
import { Card, Page } from './kit';
import { PlusBadge, PlusCampfire } from '../ui/PlusMark';
import LimitScale from '../ui/LimitScale';
import { MESSAGE_MAX, PLUS_MESSAGE_MAX } from '../ui/CharCounter';
import { useAuthStore } from '../../stores/useAuthStore';
import { useEmojiStore } from '../../stores/useEmojiStore';
import { isPlus } from '../../utils/plus';
import { nameStyle } from '../../utils/identity';
import BuyPlus from './BuyPlus';

const n = (x: number) => x.toLocaleString('en-US');
const dateFmt = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'long', year: 'numeric' });

/** One thing Plus adds: what it is on the left, the thing itself on the right. */
function Gain({ name, note, children }: { name: string; note?: string; children: ReactNode }) {
  return (
    <li className="py-5 last:pb-0 grid gap-x-8 gap-y-3 sm:grid-cols-[180px_minmax(0,1fr)] sm:items-center">
      <div>
        <p className="text-fg font-medium text-[14px]">{name}</p>
        {note && <p className="mt-0.5 text-fg-3 text-[13px] leading-relaxed">{note}</p>}
      </div>
      <div className="min-w-0">{children}</div>
    </li>
  );
}

/** Limits are the ones in server/src/config/plus.ts and uploadKinds.ts; keep them in step. */
export default function CampPlusPage() {
  const user = useAuthStore((s) => s.user);
  const byServer = useEmojiStore((s) => s.byServer);
  const plus = isPlus(user);
  const daysLeft = plus ? Math.ceil((new Date(user!.plusUntil!).getTime() - Date.now()) / 86_400_000) : 0;
  const emoji = Object.values(byServer).flat();

  return (
    <Page title="Camp Plus" description="A few extras on top of Camp. Everything that’s free stays free.">
      <Card>
        <PlusCampfire className="h-[180px] -mx-5 -mt-5 mb-5 rounded-t-xl" />
        <div className="flex items-center gap-4">
          <div className="min-w-0">
            <p className="text-fg font-bold text-[18px] leading-snug tracking-[-0.01em]">
              {plus ? `Yours until ${dateFmt.format(new Date(user!.plusUntil!))}` : 'You’re on the free plan'}
            </p>
            <p className="mt-0.5 text-fg-3 text-[14px]">
              {plus
                ? `${n(daysLeft)} ${daysLeft === 1 ? 'day' : 'days'} left. It doesn’t renew by itself.`
                : 'This is what Plus would add.'}
            </p>
          </div>
        </div>

        <ul className="mt-2 divide-y divide-line">
          <Gain name="Longer messages">
            <LimitScale
              free={MESSAGE_MAX}
              plus={PLUS_MESSAGE_MAX}
              freeLabel={n(MESSAGE_MAX)}
              plusLabel={`${n(PLUS_MESSAGE_MAX)} characters`}
            />
          </Gain>
          <Gain name="Bigger files" note="Videos go from 100 MB to 200 MB.">
            <LimitScale free={25} plus={200} freeLabel="25 MB" plusLabel="200 MB each" />
          </Gain>
          <Gain name="More uploads a day">
            <LimitScale free={2} plus={10} freeLabel="2 GB" plusLabel="10 GB" />
          </Gain>
          <Gain name="Server emoji everywhere" note="Free keeps them in their own server.">
            {emoji.length > 0 ? (
              <div className="flex items-center gap-2 flex-wrap">
                {emoji.slice(0, 8).map((e) => (
                  <img
                    key={e._id}
                    src={e.url}
                    alt={`:${e.name}:`}
                    title={`:${e.name}:`}
                    loading="lazy"
                    className="w-8 h-8 object-contain"
                  />
                ))}
                {emoji.length > 8 && <span className="text-fg-3 text-[13px] tabular-nums">+{n(emoji.length - 8)}</span>}
              </div>
            ) : (
              <p className="text-fg text-[14px]">In every server you’re in, in DMs and as reactions.</p>
            )}
          </Gain>
          <Gain name="A badge on your profile">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <span style={nameStyle(user?._id ?? '')} className="max-w-full truncate font-bold text-[16px]">
                {user?.displayName}
              </span>
              <PlusBadge />
            </div>
          </Gain>
        </ul>
      </Card>

      <BuyPlus extending={plus} />
    </Page>
  );
}
