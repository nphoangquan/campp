import { create } from 'zustand';

/**
 * Only events worth turning your head for reach the band. "Idle" is never news, so it
 * isn't a kind at all, and a person flapping online/offline is collapsed (see push).
 */
export type ActivityKind = 'online' | 'offline' | 'voice-join' | 'voice-leave' | 'message' | 'join';

export interface ActivityEvent {
  id: string;
  kind: ActivityKind;
  userId: string;
  name: string;
  /** Channel or room the event happened in, without the # */
  place?: string;
  at: number;
}

interface ActivityState {
  events: ActivityEvent[];
  push: (e: Omit<ActivityEvent, 'id' | 'at'>) => void;
  clear: () => void;
}

const MAX = 16;
const FLAP_MS = 2 * 60 * 1000;
let seq = 0;

/** Recent live activity in the open server, newest first, for the live band. */
export const useActivityStore = create<ActivityState>((set) => ({
  events: [],
  push: (e) =>
    set((s) => {
      const now = Date.now();
      let rest = s.events;
      if (e.kind === 'online' || e.kind === 'offline') {
        // A presence flip that undoes a recent opposite flip cancels it instead of adding noise.
        const opposite = e.kind === 'online' ? 'offline' : 'online';
        const recent = rest.find((x) => x.userId === e.userId && x.kind === opposite && now - x.at < FLAP_MS);
        if (recent) return { events: rest.filter((x) => x !== recent) };
        rest = rest.filter((x) => !(x.userId === e.userId && (x.kind === 'online' || x.kind === 'offline')));
      } else {
        rest = rest.filter((x) => !(x.userId === e.userId && x.kind === e.kind && x.place === e.place));
      }
      return { events: [{ ...e, id: `a${++seq}`, at: now }, ...rest].slice(0, MAX) };
    }),
  clear: () => set({ events: [] }),
}));
