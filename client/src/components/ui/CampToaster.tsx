import { Toaster } from 'sonner';
import { Bell, Check, X } from './icons';

/**
 * One toast look for the whole app (sonner, unstyled): the pop surface (12px corners, pop shadow,
 * hairline ring), a 28px icon well on the left for every type, title + optional description, and
 * the same filled action button as everywhere else. Bottom right, newest on top.
 */
export default function CampToaster({ theme }: { theme: 'light' | 'dark' }) {
  const well = 'w-7 h-7 rounded-lg flex items-center justify-center shrink-0';
  return (
    <Toaster
      position="bottom-right"
      theme={theme}
      gap={8}
      icons={{
        success: (
          <span className={`${well} bg-[color-mix(in_oklab,var(--color-online)_18%,transparent)] text-online`}>
            <Check className="w-4 h-4" />
          </span>
        ),
        error: (
          <span className={`${well} bg-[var(--mention-tint)] text-mention`}>
            <X className="w-4 h-4" />
          </span>
        ),
        warning: (
          <span className={`${well} bg-[color-mix(in_oklab,var(--color-unread)_22%,transparent)] text-fg`}>
            <Bell className="w-4 h-4" />
          </span>
        ),
        info: (
          <span className={`${well} bg-surface-2 text-fg-2`}>
            <Bell className="w-4 h-4" />
          </span>
        ),
        loading: (
          <span className={`${well} bg-surface-2`}>
            <span className="w-4 h-4 rounded-full border-2 border-fg-3 border-t-transparent animate-spin" />
          </span>
        ),
      }}
      toastOptions={{
        unstyled: true,
        classNames: {
          toast:
            'pop group w-[356px] max-w-[calc(100vw-32px)] rounded-xl px-3.5 py-3 flex items-start gap-3 font-sans text-fg',
          // plain toast() calls get the neutral bell, so every toast has the same shape
          default: 'camp-toast-default',
          icon: 'shrink-0 !m-0 !w-7 !h-7',
          content: 'flex-1 min-w-0 pt-[3px]',
          title: 'text-[14px] font-semibold leading-snug text-fg',
          description: 'mt-0.5 text-[13px] leading-snug text-fg-3',
          actionButton:
            'shrink-0 self-center h-8 px-3 rounded-lg bg-fg text-bg text-[13px] font-semibold cursor-pointer hover:opacity-90 transition-opacity',
          cancelButton:
            'shrink-0 self-center h-8 px-3 rounded-lg bg-surface-2 text-fg-2 text-[13px] font-semibold cursor-pointer hover:text-fg',
          closeButton: 'hidden',
        },
      }}
    />
  );
}
