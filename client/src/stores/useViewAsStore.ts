import { create } from 'zustand';

/**
 * "Preview as role": the owner/admin sees the server the way a role does (which channels show,
 * whether they could post). Only the client's view changes; nothing is sent as that role.
 */
interface ViewAsState {
  active: { serverId: string; roleId: string; roleName: string; color: string } | null;
  start: (v: { serverId: string; roleId: string; roleName: string; color: string }) => void;
  stop: () => void;
}

export const useViewAsStore = create<ViewAsState>((set) => ({
  active: null,
  start: (v) => set({ active: v }),
  stop: () => set({ active: null }),
}));
