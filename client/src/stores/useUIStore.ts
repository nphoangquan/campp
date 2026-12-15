import { create } from 'zustand';

interface UIState {
  showUserSettings: boolean;
  /** Page to open user settings on (e.g. 'voice' from the user bar) */
  userSettingsPage: string | null;
  setShowUserSettings: (show: boolean, page?: string) => void;
  showInbox: boolean;
  setShowInbox: (show: boolean) => void;
}

export const useUIStore = create<UIState>((set) => ({
  showUserSettings: false,
  userSettingsPage: null,
  setShowUserSettings: (show, page) => set({ showUserSettings: show, userSettingsPage: show ? (page ?? null) : null }),
  showInbox: false,
  setShowInbox: (show) => set({ showInbox: show }),
}));
