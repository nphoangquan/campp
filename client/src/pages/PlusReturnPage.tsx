import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import StatusPage from '../components/ui/StatusPage';
import { PlusMark } from '../components/ui/PlusMark';
import { formatPrice, plusApi, type PlusOrder } from '../services/api/plus.api';
import { useAuthStore } from '../stores/useAuthStore';
import { useUIStore } from '../stores/useUIStore';

const EVERY = 3500;
const TRIES = 20;
const dateFmt = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'long', year: 'numeric' });

/**
 * Where payOS, VNPAY and PayPal send people back to. The address proves nothing: the server is asked
 * how the order stands, for about a minute (bank transfers can be a little slower than the person).
 */
export default function PlusReturnPage() {
  const { orderId = '' } = useParams();
  const [query] = useSearchParams();
  const navigate = useNavigate();
  const plusUntil = useAuthStore((s) => s.user?.plusUntil);
  const [order, setOrder] = useState<PlusOrder | null>(null);
  const [missing, setMissing] = useState(false);
  const [gaveUp, setGaveUp] = useState(false);
  // PayPal comes back with a token but no PayerID when the person pressed Cancel there
  const leftPaypal = query.has('token') && !query.has('PayerID');

  useEffect(() => {
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = async (left: number) => {
      try {
        const res = await plusApi.check(orderId);
        if (stop) return;
        setOrder(res.order);
        useAuthStore.getState().setPlusUntil(res.plusUntil);
        if (res.order.status !== 'pending' && res.order.status !== 'processing') return;
      } catch (err) {
        if (stop) return;
        const status = (err as { response?: { status?: number } })?.response?.status;
        if (status === 404 || status === 400) {
          setMissing(true);
          return;
        }
      }
      if (left > 0) timer = setTimeout(() => ask(left - 1), EVERY);
      else setGaveUp(true);
    };
    ask(leftPaypal ? 0 : TRIES);
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [orderId, leftPaypal]);

  let title = 'Checking your payment';
  let body = 'This usually takes a few seconds.';
  let busy = false;
  if (missing) {
    title = 'We can’t find this payment';
    body = 'You may be signed in to a different account than the one you paid from.';
  } else if (order?.status === 'paid') {
    title = 'You have Camp Plus';
    body = `Thank you! It’s active until ${plusUntil ? dateFmt.format(new Date(plusUntil)) : 'its end date'}. You can close this tab and go back to Camp.`;
  } else if (order?.status === 'refunded') {
    title = 'This payment was refunded';
    body = 'The money is on its way back to you.';
  } else if (order?.status === 'review') {
    title = 'We need to look at this payment';
    body = `What arrived doesn’t match the order. Write to the contact address in our Terms with order number ${order.code}.`;
  } else if (
    order?.status === 'cancelled' ||
    order?.status === 'expired' ||
    (leftPaypal && order?.status === 'pending')
  ) {
    title = 'The payment wasn’t finished';
    body = 'Camp hasn’t received any money. You can try again whenever you like.';
  } else if (gaveUp) {
    title = 'Still waiting for the payment';
    body =
      'If you paid, your Plus is added by itself as soon as the payment is confirmed. You can close this tab; don’t pay a second time.';
  } else busy = true;

  const retry = ['cancelled', 'expired'].includes(order?.status ?? '') || (leftPaypal && order?.status === 'pending');
  const toPlus = () => {
    useUIStore.getState().setShowUserSettings(true, 'plus');
    navigate('/channels');
  };

  return (
    <StatusPage
      title={title}
      mark={order?.status === 'paid' && <PlusMark live className="w-14 h-14 plus-mark-in" />}
      actions={
        !busy && (
          <>
            {retry && (
              <button type="button" onClick={toPlus} className="btn-primary text-sm h-10 py-0">
                Try again
              </button>
            )}
            <Link
              to="/channels"
              className={`${retry ? 'btn-secondary' : 'btn-primary'} text-sm h-10 py-0 inline-flex items-center`}
            >
              Open Camp
            </Link>
          </>
        )
      }
    >
      <div role="status" aria-live="polite">
        {busy && <span className="sr-only">{title}</span>}
        <p className="mt-3 text-fg-3 text-[15px] leading-relaxed">{body}</p>
      </div>
      {busy && (
        <div aria-hidden="true" className="mt-6 h-1.5 rounded-full bg-surface-2 overflow-hidden">
          <span className="block h-full w-1/3 rounded-full bg-fg animate-[wait-slide_1.4s_ease-in-out_infinite] motion-reduce:w-full motion-reduce:opacity-40" />
        </div>
      )}
      {order && (
        <dl className="mt-6 rounded-lg bg-surface-2 px-4 py-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-2 text-[13px]">
          <dt className="text-fg-3">Camp Plus</dt>
          <dd className="text-right text-fg font-medium tabular-nums">{order.days} days</dd>
          <dt className="text-fg-3">Amount</dt>
          <dd className="text-right text-fg font-medium tabular-nums">{formatPrice(order.amount, order.currency)}</dd>
          <dt className="text-fg-3">Order</dt>
          <dd className="text-right text-fg font-medium tabular-nums select-all [overflow-wrap:anywhere]">
            {order.code}
          </dd>
        </dl>
      )}
    </StatusPage>
  );
}
