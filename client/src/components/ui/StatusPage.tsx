import type { ReactNode } from 'react';
import AmbientField from '../firstrun/AmbientField';
import { Wordmark } from '../firstrun/RailShell';

/** A whole page with one thing to say (payment result, unknown address), on Camp's own ground. */
export default function StatusPage({
  title,
  mark,
  children,
  actions,
}: {
  title: string;
  /** Shown above the title */
  mark?: ReactNode;
  children: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="relative isolate min-h-dvh bg-bg flex flex-col">
      <AmbientField />
      <header className="relative z-10 px-6 md:px-12 pt-7">
        <Wordmark />
      </header>
      <main className="relative z-10 flex-1 flex items-center justify-center px-4 sm:px-6 py-10">
        <div className="w-full max-w-[460px] rounded-xl bg-surface p-6 sm:p-8">
          {mark && <div className="mb-5">{mark}</div>}
          <h1 className="text-fg font-bold text-[26px] leading-tight tracking-[-0.02em] [text-wrap:balance]">
            {title}
          </h1>
          {children}
          {actions && <div className="mt-7 flex flex-wrap gap-2">{actions}</div>}
        </div>
      </main>
    </div>
  );
}
