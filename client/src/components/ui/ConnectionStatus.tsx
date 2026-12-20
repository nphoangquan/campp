import { useEffect, useState } from 'react';
import { getSocket } from '../../services/socket/socketService';

type State = 'online' | 'reconnecting' | 'back';

/**
 * A small floating pill that appears only when the live connection drops, and says
 * "Back online" for a moment once it returns. Nothing shows while all is well.
 */
export default function ConnectionStatus() {
  const [state, setState] = useState<State>('online');

  useEffect(() => {
    let attached: ReturnType<typeof getSocket> = null;
    let backTimer: ReturnType<typeof setTimeout> | undefined;
    const onDown = () => setState('reconnecting');
    const onUp = () => {
      setState((prev) => (prev === 'reconnecting' ? 'back' : 'online'));
      clearTimeout(backTimer);
      backTimer = setTimeout(() => setState('online'), 2500);
    };
    const offline = () => setState('reconnecting');
    const online = () => {
      if (attached?.connected) onUp();
    };

    // The socket is created after sign-in; attach as soon as it exists.
    const attach = () => {
      const s = getSocket();
      if (!s || s === attached) return;
      attached?.off('disconnect', onDown);
      attached?.off('connect', onUp);
      attached?.io.off('reconnect_attempt', onDown);
      attached = s;
      s.on('disconnect', onDown);
      s.on('connect', onUp);
      s.io.on('reconnect_attempt', onDown);
      // a replaced socket may have connected before this attached: its 'connect' won't come again
      if (s.connected) onUp();
    };
    attach();
    const poll = setInterval(attach, 1500);
    window.addEventListener('offline', offline);
    window.addEventListener('online', online);
    return () => {
      clearInterval(poll);
      clearTimeout(backTimer);
      window.removeEventListener('offline', offline);
      window.removeEventListener('online', online);
      attached?.off('disconnect', onDown);
      attached?.off('connect', onUp);
      attached?.io.off('reconnect_attempt', onDown);
    };
  }, []);

  if (state === 'online') return null;
  const back = state === 'back';
  return (
    <div className="pointer-events-none fixed top-2 inset-x-0 z-[70] flex justify-center px-4">
      <div
        role="status"
        aria-live="polite"
        className="pop pointer-events-auto inline-flex items-center gap-2 h-8 pl-2.5 pr-3 rounded-full text-[13px] font-semibold text-fg animate-[pop-in_160ms_ease-out] motion-reduce:animate-none"
      >
        {back ? (
          <span className="w-2 h-2 rounded-full bg-online" aria-hidden="true" />
        ) : (
          <span
            className="w-3.5 h-3.5 rounded-full border-2 border-line-strong border-t-fg animate-spin motion-reduce:animate-none"
            aria-hidden="true"
          />
        )}
        {back ? 'Back online' : 'Reconnecting… messages will send when you’re back'}
      </div>
    </div>
  );
}
