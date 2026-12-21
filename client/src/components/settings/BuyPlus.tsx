import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { Card } from './kit';
import { CreditCard, ExternalLink, Paypal, QrCode } from '../ui/icons';
import { useAuthStore } from '../../stores/useAuthStore';
import {
  formatPrice,
  plusApi,
  type PayProviderId,
  type PlusInfo,
  type PlusOrder,
  type PlusOrderStatus,
  type PlusPlanId,
} from '../../services/api/plus.api';

const PLAN_NAME: Record<PlusPlanId, string> = { month: '1 month', year: '1 year' };
const PAY_WITH: Record<PayProviderId, { name: string; hint: string; icon: ReactNode }> = {
  payos: {
    name: 'Bank transfer',
    hint: 'Scan a QR code with your banking app (payOS)',
    icon: <QrCode className="w-5 h-5" />,
  },
  vnpay: {
    name: 'Vietnamese bank card',
    hint: 'ATM card, international card or VNPAY-QR',
    icon: <CreditCard className="w-5 h-5" />,
  },
  paypal: { name: 'PayPal', hint: 'PayPal account, charged in US dollars', icon: <Paypal className="w-5 h-5" /> },
};
const STATUS: Record<PlusOrderStatus, string> = {
  pending: 'Waiting for payment',
  processing: 'Payment being confirmed',
  paid: 'Paid',
  cancelled: 'Cancelled',
  expired: 'Not paid',
  refunded: 'Refunded',
  review: 'We’re looking into it',
};
const dateFmt = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const isOpen = (o: PlusOrder) => o.status === 'pending' || o.status === 'processing';

/** A radio as a whole tile: the chosen one gets the ink ring and dot every Camp choice uses. */
function Choice({
  name,
  checked,
  onChange,
  icon,
  children,
}: {
  name: string;
  checked: boolean;
  onChange: () => void;
  icon?: ReactNode;
  children: ReactNode;
}) {
  return (
    <label
      className={`group flex items-start gap-3 rounded-lg p-4 cursor-pointer transition-[background-color,box-shadow] duration-150 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-link/70 ${
        checked
          ? 'bg-surface-2 shadow-[inset_0_0_0_2px_var(--fg)]'
          : 'bg-surface-2/60 hover:bg-raised active:bg-surface-2'
      }`}
    >
      <input type="radio" name={name} checked={checked} onChange={onChange} className="sr-only" />
      <span
        aria-hidden="true"
        className={`mt-px w-[18px] h-[18px] rounded-full shrink-0 flex items-center justify-center transition-colors duration-150 ${
          checked
            ? 'bg-fg'
            : 'bg-surface shadow-[inset_0_0_0_1.5px_var(--line-strong)] group-hover:shadow-[inset_0_0_0_1.5px_var(--fg-4)]'
        }`}
      >
        <span
          className={`w-2 h-2 rounded-full bg-bg transition-transform duration-150 ease-out ${checked ? 'scale-100' : 'scale-0'}`}
        />
      </span>
      <span className="min-w-0 flex-1">{children}</span>
      {icon && (
        <span
          aria-hidden="true"
          className={`shrink-0 self-center transition-colors ${checked ? 'text-fg' : 'text-fg-4 group-hover:text-fg-2'}`}
        >
          {icon}
        </span>
      )}
    </label>
  );
}

const SHOWN = 4;

/** Choosing a plan and a way to pay, and the person's past orders. */
/** `history` lists past payments under the form (Settings); the Plus showcase leaves it out. */
export default function BuyPlus({ extending, history = true }: { extending: boolean; history?: boolean }) {
  const plusUntil = useAuthStore((s) => s.user?.plusUntil);
  const setPlusUntil = useAuthStore((s) => s.setPlusUntil);
  const [info, setInfo] = useState<PlusInfo | null>(null);
  const [failed, setFailed] = useState(false);
  const [orders, setOrders] = useState<PlusOrder[]>([]);
  const [plan, setPlan] = useState<PlusPlanId>('month');
  const [provider, setProvider] = useState<PayProviderId | null>(null);
  const [opening, setOpening] = useState(false);
  const [showAll, setShowAll] = useState(false);

  const load = useCallback(() => {
    setFailed(false);
    plusApi
      .info()
      .then((i) => {
        setInfo(i);
        setProvider((p) => p ?? i.providers[0]?.id ?? null);
      })
      .catch(() => setFailed(true));
  }, []);
  useEffect(load, [load]);

  // again whenever Plus changes: a payment finished, maybe in another tab
  useEffect(() => {
    plusApi
      .orders()
      .then(setOrders)
      .catch(() => {});
  }, [plusUntil]);

  const check = useCallback(
    async (id: string, announce: boolean) => {
      try {
        const res = await plusApi.check(id);
        setOrders((all) => all.map((o) => (o._id === id ? res.order : o)));
        setPlusUntil(res.plusUntil);
        if (announce && isOpen(res.order)) toast('No payment yet. If you just paid, it can take a minute.');
      } catch {
        if (announce) toast.error("Couldn't check the payment. Try again.");
      }
    },
    [setPlusUntil]
  );

  // back from the payment tab: look at the newest open order without being asked
  const waitingId = orders.find(isOpen)?._id;
  useEffect(() => {
    if (!waitingId) return;
    const onFocus = () => void check(waitingId, false);
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [waitingId, check]);

  const pay = async () => {
    if (!provider || opening) return;
    setOpening(true);
    // A new tab, so a call or a half-written message here is not lost. It has to open during the
    // click itself (pop-up blockers), before the address is known.
    const tab = window.open('', '_blank');
    try {
      const { order, url } = await plusApi.buy(plan, provider);
      setOrders((all) => [order, ...all.filter((o) => o._id !== order._id)]);
      if (tab) {
        tab.opener = null;
        tab.location.href = url;
      } else window.location.assign(url);
    } catch (err) {
      tab?.close();
      const res = (err as { response?: { data?: { error?: string } } })?.response;
      toast.error(res?.data?.error ?? "Couldn't open the payment page. Nothing was charged. Try again.");
    } finally {
      setOpening(false);
    }
  };

  if (failed) {
    return (
      <Card title="Get Plus" description="Couldn’t load the prices.">
        <button type="button" onClick={load} className="btn-secondary text-sm h-9 py-0">
          Try again
        </button>
      </Card>
    );
  }
  if (!info) {
    return (
      <Card title="Get Plus">
        <div role="status" aria-label="Loading prices" className="h-40 rounded-lg bg-surface-2 animate-pulse" />
      </Card>
    );
  }

  const open = info.providers.length > 0;
  const currency = info.providers.find((p) => p.id === provider)?.currency ?? 'VND';
  const month = info.plans.find((p) => p.id === 'month');
  const chosen = info.plans.find((p) => p.id === plan);
  const from = Math.max(Date.now(), plusUntil ? new Date(plusUntil).getTime() : 0);
  const lasts = chosen && dateFmt.format(new Date(from + chosen.days * 86_400_000));

  return (
    <>
      <Card
        title={extending ? 'Add more time' : 'Get Plus'}
        description={
          open
            ? `You pay once; nothing renews by itself.${extending ? ' New days are added after the ones you have.' : ''}`
            : 'You pay once; nothing renews by itself. Buying opens soon.'
        }
      >
        {info.sandbox && open && (
          <p className="mb-4 rounded-lg bg-unread/20 px-3 py-2 text-[13px] text-fg">
            Test mode: VNPAY and PayPal use test money.
          </p>
        )}
        <fieldset className="grid sm:grid-cols-2 gap-3">
          <legend className="sr-only">How long</legend>
          {info.plans.map((p) => {
            const save = month && p.id === 'year' ? 1 - p.price[currency] / (12 * month.price[currency]) : 0;
            return (
              <Choice key={p.id} name="plus-plan" checked={plan === p.id} onChange={() => setPlan(p.id)}>
                <span className="block text-fg-3 text-[13px] font-medium">
                  {PLAN_NAME[p.id]} ({p.days} days)
                </span>
                <span className="block text-fg font-bold text-[22px] tracking-[-0.01em] tabular-nums mt-0.5">
                  {formatPrice(p.price[currency], currency)}
                </span>
                <span className="block text-fg-3 text-[13px]">
                  {save > 0 ? `${Math.round(save * 100)}% less than paying monthly` : 'One payment'}
                </span>
              </Choice>
            );
          })}
        </fieldset>

        {open && (
          <fieldset className="mt-5 grid gap-2">
            <legend className="text-fg font-semibold text-[14px] mb-2">Pay with</legend>
            {info.providers.map((p) => (
              <Choice
                key={p.id}
                name="plus-provider"
                checked={provider === p.id}
                onChange={() => setProvider(p.id)}
                icon={PAY_WITH[p.id].icon}
              >
                <span className="block text-fg font-medium text-[14px]">{PAY_WITH[p.id].name}</span>
                <span className="block text-fg-3 text-[13px]">{PAY_WITH[p.id].hint}</span>
              </Choice>
            ))}
          </fieldset>
        )}

        <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2">
          <button
            type="button"
            onClick={pay}
            disabled={!open || opening}
            aria-busy={opening}
            className="btn-primary w-full sm:w-auto sm:min-w-[148px] text-sm h-11 sm:h-10 py-0 inline-flex items-center justify-center gap-2 tabular-nums active:scale-[0.98] transition-[background-color,transform]"
          >
            {!open
              ? 'Coming soon'
              : opening
                ? 'Opening…'
                : `Pay ${chosen ? formatPrice(chosen.price[currency], currency) : ''}`}
            {open && !opening && <ExternalLink className="w-4 h-4" aria-hidden="true" />}
          </button>
          {open && lasts && <p className="text-fg-2 text-[13px]">Paid today, Plus lasts until {lasts}.</p>}
        </div>
        {open && (
          <p className="mt-3 text-fg-3 text-[13px] text-pretty">
            The payment page opens in a new tab. By paying you agree to the{' '}
            <a href="/terms#plus" target="_blank" rel="noopener" className="text-link hover:underline">
              Camp Plus and refund terms
            </a>
            .
          </p>
        )}
      </Card>

      {history && orders.length > 0 && (
        <Card title="Your payments">
          <ul className="divide-y divide-line">
            {(showAll ? orders : orders.slice(0, SHOWN)).map((o) => (
              <li key={o._id} className="py-3 first:pt-0 last:pb-0 flex flex-wrap items-center gap-x-4 gap-y-2">
                <div className="min-w-0 basis-full sm:flex-1 sm:basis-56">
                  <p className="text-fg text-[14px] font-medium tabular-nums">
                    {PLAN_NAME[o.plan]}, {formatPrice(o.amount, o.currency)}
                  </p>
                  <p className="text-fg-3 text-[13px]">
                    {dateFmt.format(new Date(o.createdAt))}, {PAY_WITH[o.provider].name}.{' '}
                    <span className="whitespace-nowrap">
                      Order <span className="tabular-nums select-all">{o.code}</span>
                    </span>
                  </p>
                </div>
                <p
                  className={`text-[13px] font-medium ${
                    o.status === 'review' ? 'text-mention' : o.status === 'paid' || isOpen(o) ? 'text-fg' : 'text-fg-3'
                  }`}
                >
                  {STATUS[o.status]}
                </p>
                {isOpen(o) && (
                  <div className="flex gap-2">
                    {o.checkoutUrl && (
                      <a
                        href={o.checkoutUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="btn-secondary text-[13px] h-8 py-0 px-3 inline-flex items-center"
                      >
                        Pay
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => check(o._id, true)}
                      className="btn-secondary text-[13px] h-8 py-0 px-3"
                    >
                      Check
                    </button>
                  </div>
                )}
                {o.status === 'review' && (
                  <p className="basis-full text-fg-3 text-[13px]">
                    The payment doesn’t match the order. Write to the contact address in the{' '}
                    <a href="/terms" target="_blank" rel="noopener" className="text-link hover:underline">
                      Terms
                    </a>{' '}
                    with the order number, and we’ll sort it out.
                  </p>
                )}
              </li>
            ))}
          </ul>
          {orders.length > SHOWN && (
            <button
              type="button"
              onClick={() => setShowAll(!showAll)}
              aria-expanded={showAll}
              className="btn-ghost text-[13px] h-8 py-0 mt-3 -ml-3"
            >
              {showAll ? 'Show fewer' : `Show all ${orders.length}`}
            </button>
          )}
        </Card>
      )}
    </>
  );
}
