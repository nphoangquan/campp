import { create } from 'zustand';

/** The thread open in the side panel (one at a time), by id and the channel it belongs to. */
interface ThreadState {
  /** focusId: a reply to scroll to and highlight once it loads (from a mention or a link) */
  open: { id: string; parentId: string; focusId?: string } | null;
  openThread: (id: string, parentId: string, focusId?: string) => void;
  closeThread: () => void;
}

export const useThreadStore = create<ThreadState>((set) => ({
  open: null,
  openThread: (id, parentId, focusId) => set({ open: { id, parentId, focusId } }),
  closeThread: () => set({ open: null }),
}));
