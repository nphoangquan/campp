import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import { X } from '../ui/icons';
import { useServerStore } from '../../stores/useServerStore';
import { useAuthStore } from '../../stores/useAuthStore';
import { communityApi } from '../../services/api/community.api';
import ServerBanner from '../ui/ServerBanner';

/** Opens the welcome card for the current server (the composer's "Read the rules" uses it). */
export const OPEN_WELCOME_EVENT = 'camp:open-welcome';
const seenKey = (serverId: string) => `camp-welcomed:${serverId}`;

/**
 * A server's welcome card: shown once on the first visit when onboarding is on, and every
 * visit while the server still needs "I agree" from you. Agreeing unlocks posting right away.
 */
export default function WelcomeDialog() {
  const server = useServerStore((s) => s.currentServer);
  const me = useAuthStore((s) => s.user);
  const [open, setOpen] = useState(false);
  const [agreeing, setAgreeing] = useState(false);

  const ob = server?.onboarding;
  const membership = server?.members.find((m) => m.userId === me?._id);
  const isOwner = !!server && server.ownerId === me?._id;
  const mustAgree = !!ob?.enabled && ob.requireAgreement && !isOwner && !!membership && !membership.rulesAcceptedAt;

  useEffect(() => {
    if (!server || !ob?.enabled || !membership) return;
    if (mustAgree || !localStorage.getItem(seenKey(server._id))) setOpen(true);
    // once per server switch
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [server?._id, ob?.enabled]);

  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(OPEN_WELCOME_EVENT, show);
    return () => window.removeEventListener(OPEN_WELCOME_EVENT, show);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!open || !server || !ob?.enabled) return null;

  const close = () => {
    localStorage.setItem(seenKey(server._id), '1');
    setOpen(false);
  };
  const agree = async () => {
    setAgreeing(true);
    try {
      const { rulesAcceptedAt } = await communityApi.acceptRules(server._id);
      useServerStore.getState().updateServer({
        ...server,
        members: server.members.map((m) => (m.userId === me?._id ? { ...m, rulesAcceptedAt } : m)),
      });
      toast.success('Welcome in! You can chat now.');
      close();
    } catch {
      toast.error("Couldn't save that. Try again.");
    } finally {
      setAgreeing(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[110] flex items-center justify-center p-4 bg-black/50">
      <div className="absolute inset-0" onClick={close} aria-hidden="true" />
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="welcome-title"
        className="pop relative w-full max-w-[480px] max-h-[86vh] flex flex-col rounded-xl overflow-hidden"
      >
        <div className="relative h-24 shrink-0 bg-surface-2 overflow-hidden">
          <ServerBanner id={server._id} banner={server.banner} />
          <button
            type="button"
            onClick={close}
            aria-label="Close"
            className="absolute top-3 right-3 w-8 h-8 rounded-lg bg-black/30 text-white flex items-center justify-center hover:bg-black/50 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="relative z-10 px-6 -mt-8 shrink-0">
          <span className="w-16 h-16 rounded-2xl bg-surface shadow-[0_0_0_4px_var(--surface)] overflow-hidden flex items-center justify-center text-xl font-bold text-fg">
            {server.icon ? (
              <img src={server.icon} alt="" className="w-full h-full object-cover" />
            ) : (
              server.name.charAt(0)
            )}
          </span>
        </div>
        <div className="px-6 pt-3 pb-5 overflow-y-auto">
          <h2 id="welcome-title" className="text-[22px] font-bold text-fg leading-tight">
            {ob.welcomeTitle || `Welcome to ${server.name}!`}
          </h2>
          {ob.welcomeMessage && <p className="mt-2 text-[15px] text-fg-2 whitespace-pre-line">{ob.welcomeMessage}</p>}
          {ob.rules.length > 0 && (
            <>
              <h3 className="mt-5 mb-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-3">
                Server rules
              </h3>
              <ol className="space-y-1.5">
                {ob.rules.map((r, i) => (
                  <li key={i} className="flex gap-3 px-3 py-2.5 rounded-lg bg-surface-2">
                    <span className="w-5 shrink-0 text-sm font-bold text-fg-3 tabular-nums">{i + 1}</span>
                    <span className="text-sm text-fg">{r}</span>
                  </li>
                ))}
              </ol>
            </>
          )}
        </div>
        <div className="px-6 py-4 bg-surface-2 flex items-center justify-end gap-2 shrink-0">
          {mustAgree ? (
            <>
              <span className="mr-auto text-xs text-fg-3">You can read now; agree to start chatting.</span>
              <button type="button" onClick={close} className="btn-secondary text-sm">
                Later
              </button>
              <button
                type="button"
                onClick={agree}
                disabled={agreeing}
                className="btn-primary text-sm disabled:opacity-50"
              >
                {agreeing ? 'Saving…' : 'I agree'}
              </button>
            </>
          ) : (
            <button type="button" onClick={close} className="btn-primary text-sm">
              Let’s go
            </button>
          )}
        </div>
      </section>
    </div>,
    document.body
  );
}
