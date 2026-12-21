import { create } from 'zustand';

/** Which Camp Plus perk the person just reached for (the server's `plus` reason). */
export type PlusReason = 'emoji' | 'length' | 'upload';
export interface PlusOffer {
  reason: PlusReason;
  /** The emoji they tried to use, shown big in the offer. */
  emoji?: { url: string; name: string };
  /** How long the message they tried to send is. */
  length?: number;
}

interface UIState {
  showUserSettings: boolean;
  /** Page to open user settings on (e.g. 'voice' from the user bar) */
  userSettingsPage: string | null;
  setShowUserSettings: (show: boolean, page?: string) => void;
  showInbox: boolean;
  setShowInbox: (show: boolean) => void;
  /** The Camp Plus offer on screen, if any (components/ui/PlusOffer.tsx). */
  plusOffer: PlusOffer | null;
  setPlusOffer: (offer: PlusOffer | null) => void;
}

export const useUIStore = create<UIState>((set) => ({
  showUserSettings: false,
  userSettingsPage: null,
  setShowUserSettings: (show, page) => set({ showUserSettings: show, userSettingsPage: show ? (page ?? null) : null }),
  showInbox: false,
  setShowInbox: (show) => set({ showInbox: show }),
  plusOffer: null,
  setPlusOffer: (offer) => set({ plusOffer: offer }),
}));
