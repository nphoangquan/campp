import { create } from 'zustand';

const VOICE_MASTER_KEY = 'camp-voice-master-volume';
const VOICE_USER_VOLUMES_KEY = 'camp-voice-user-volumes';
const VOICE_INPUT_VOLUME_KEY = 'camp-voice-input-volume';
const VOICE_LOCAL_MUTES_KEY = 'camp-voice-local-mutes';
const VOICE_SELF_KEY = 'camp-voice-self';

/** Your own mute / deafen choice: works outside a call too, and the next call starts that way */
function loadSelf(): { selfMute: boolean; selfDeaf: boolean } {
  try {
    const v = JSON.parse(localStorage.getItem(VOICE_SELF_KEY) || '{}');
    return { selfMute: !!v.selfMute, selfDeaf: !!v.selfDeaf };
  } catch {
    return { selfMute: false, selfDeaf: false };
  }
}

/** People you muted for yourself only (kept across calls, like Discord) */
function loadLocalMutes(): Record<string, boolean> {
  try {
    const v = JSON.parse(localStorage.getItem(VOICE_LOCAL_MUTES_KEY) || '{}');
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

function loadMasterVolume(): number {
  try {
    const v = localStorage.getItem(VOICE_MASTER_KEY);
    if (v != null) {
      const n = parseFloat(v);
      if (n >= 0 && n <= 1) return n;
    }
  } catch {
    /* storage blocked or unreadable: fall back to the default */
  }
  return 1;
}

function loadUserVolumes(): Record<string, number> {
  try {
    const v = localStorage.getItem(VOICE_USER_VOLUMES_KEY);
    if (v) {
      const o = JSON.parse(v) as Record<string, unknown>;
      if (o && typeof o === 'object') {
        const out: Record<string, number> = {};
        for (const [k, val] of Object.entries(o)) {
          if (typeof val === 'number' && val >= 0 && val <= 1) out[k] = val;
        }
        return out;
      }
    }
  } catch {
    /* storage blocked or unreadable: fall back to the default */
  }
  return {};
}

function loadInputVolume(): number {
  try {
    const v = localStorage.getItem(VOICE_INPUT_VOLUME_KEY);
    if (v != null) {
      const n = parseFloat(v);
      if (n >= 0 && n <= 1) return n;
    }
  } catch {
    /* storage blocked or unreadable: fall back to the default */
  }
  return 1;
}

export interface VoiceUser {
  socketId: string;
  userId: string;
  /** Name and picture when they joined; see useVoiceFace */
  displayName?: string;
  avatar?: string;
  muted: boolean;
  deafened: boolean;
  camera?: boolean;
  screenShare?: boolean;
  /** A moderator's server mute / deafen */
  serverMuted?: boolean;
  serverDeafened?: boolean;
}

interface VoiceState {
  connected: boolean;
  channelId: string | null;
  channelName: string | null;
  serverId: string | null;
  muted: boolean;
  /** No Speak permission in this channel (or muted by a moderator): mic held off */
  suppressed: boolean;
  /** Push-to-talk key held right now */
  pttActive: boolean;
  deafened: boolean;
  /** Deafened by a moderator: can't undeafen until they lift it */
  serverDeafened: boolean;
  cameraEnabled: boolean;
  screenShareEnabled: boolean;
  voiceStates: Record<string, VoiceUser[]>;
  speakingUsers: Set<string>;
  /** The soundboard sound playing in your call, and who played it */
  lastSound: { userId: string; label: string } | null;
  localStream: MediaStream | null;
  remoteStreams: Record<string, MediaStream>;
  /** Screen share stream from local user (host sees their own screen) */
  localScreenStream: MediaStream | null;
  /** Screen share streams from remote peers (keyed by socketId) */
  remoteScreenStreams: Record<string, MediaStream>;
  /** Master volume 0-1 for all remote audio */
  masterVolume: number;
  /** Per-user volume 0-1, keyed by userId for persistence */
  userVolumes: Record<string, number>;
  /** Input volume 0-1 (mic gain, how loud you sound to others) */
  inputVolume: number;
  /** People muted for you only, keyed by userId */
  localMutes: Record<string, boolean>;
  /** What you chose with the mute / deafen buttons (kept between calls) */
  selfMute: boolean;
  selfDeaf: boolean;
  setSelf: (patch: Partial<{ selfMute: boolean; selfDeaf: boolean }>) => void;

  setConnected: (channelId: string, channelName: string, serverId: string) => void;
  setDisconnected: () => void;
  setMuted: (muted: boolean) => void;
  setSuppressed: (suppressed: boolean) => void;
  setPttActive: (pttActive: boolean) => void;
  setDeafened: (deafened: boolean) => void;
  setServerDeafened: (serverDeafened: boolean) => void;
  setLocalMute: (userId: string, muted: boolean) => void;
  setCameraEnabled: (enabled: boolean) => void;
  setScreenShareEnabled: (enabled: boolean) => void;
  updateVoiceState: (channelId: string, users: VoiceUser[]) => void;
  setAllVoiceStates: (states: Record<string, VoiceUser[]>) => void;
  setSpeaking: (userId: string, speaking: boolean) => void;
  setLastSound: (lastSound: VoiceState['lastSound']) => void;
  setLocalStream: (stream: MediaStream | null) => void;
  setRemoteStream: (peerId: string, stream: MediaStream | null) => void;
  setLocalScreenStream: (stream: MediaStream | null) => void;
  setRemoteScreenStream: (peerId: string, stream: MediaStream | null) => void;
  setMasterVolume: (volume: number) => void;
  setUserVolume: (userId: string, volume: number) => void;
  setInputVolume: (volume: number) => void;
}

export const useVoiceStore = create<VoiceState>((set) => ({
  connected: false,
  channelId: null,
  channelName: null,
  serverId: null,
  muted: loadSelf().selfMute || loadSelf().selfDeaf,
  suppressed: false,
  pttActive: false,
  deafened: loadSelf().selfDeaf,
  serverDeafened: false,
  cameraEnabled: false,
  screenShareEnabled: false,
  voiceStates: {},
  speakingUsers: new Set(),
  lastSound: null,
  localStream: null,
  remoteStreams: {},
  localScreenStream: null,
  remoteScreenStreams: {},
  masterVolume: loadMasterVolume(),
  userVolumes: loadUserVolumes(),
  inputVolume: loadInputVolume(),
  localMutes: loadLocalMutes(),
  ...loadSelf(),
  setSelf: (patch) =>
    set((s) => {
      const next = { selfMute: patch.selfMute ?? s.selfMute, selfDeaf: patch.selfDeaf ?? s.selfDeaf };
      try {
        localStorage.setItem(VOICE_SELF_KEY, JSON.stringify(next));
      } catch {
        /* storage blocked: it just won't persist */
      }
      // outside a call the buttons show your choice
      return s.connected ? next : { ...next, muted: next.selfMute || next.selfDeaf, deafened: next.selfDeaf };
    }),

  setConnected: (channelId, channelName, serverId) =>
    set({
      connected: true,
      channelId,
      channelName,
      serverId,
      muted: false,
      deafened: false,
      cameraEnabled: false,
      screenShareEnabled: false,
      localScreenStream: null,
      remoteScreenStreams: {},
    }),
  setDisconnected: () =>
    set((s) => ({
      connected: false,
      channelId: null,
      channelName: null,
      serverId: null,
      muted: s.selfMute || s.selfDeaf,
      suppressed: false,
      deafened: s.selfDeaf,
      serverDeafened: false,
      cameraEnabled: false,
      screenShareEnabled: false,
      localStream: null,
      remoteStreams: {},
      localScreenStream: null,
      remoteScreenStreams: {},
    })),
  setMuted: (muted) => set({ muted }),
  setSuppressed: (suppressed) => set({ suppressed }),
  setServerDeafened: (serverDeafened) => set({ serverDeafened }),
  setLocalMute: (userId, muted) =>
    set((s) => {
      const next = { ...s.localMutes };
      if (muted) next[userId] = true;
      else delete next[userId];
      try {
        localStorage.setItem(VOICE_LOCAL_MUTES_KEY, JSON.stringify(next));
      } catch {
        /* storage blocked or full: it just won't persist */
      }
      return { localMutes: next };
    }),
  setPttActive: (pttActive) => set({ pttActive }),
  setDeafened: (deafened) => set({ deafened }),
  setCameraEnabled: (cameraEnabled) => set({ cameraEnabled }),
  setScreenShareEnabled: (screenShareEnabled) => set({ screenShareEnabled }),
  updateVoiceState: (channelId, users) =>
    set((s) => ({
      voiceStates: { ...s.voiceStates, [channelId]: users },
    })),
  setAllVoiceStates: (states) => set({ voiceStates: states }),
  setSpeaking: (userId, speaking) =>
    set((s) => {
      const next = new Set(s.speakingUsers);
      if (speaking) next.add(userId);
      else next.delete(userId);
      return { speakingUsers: next };
    }),
  setLastSound: (lastSound) => set({ lastSound }),
  setLocalStream: (localStream) => set({ localStream }),
  setRemoteStream: (peerId, stream) =>
    set((s) => {
      const next = { ...s.remoteStreams };
      if (stream) next[peerId] = stream;
      else delete next[peerId];
      return { remoteStreams: next };
    }),
  setLocalScreenStream: (stream) => set({ localScreenStream: stream }),
  setRemoteScreenStream: (peerId, stream) =>
    set((s) => {
      const next = { ...s.remoteScreenStreams };
      if (stream) next[peerId] = stream;
      else delete next[peerId];
      return { remoteScreenStreams: next };
    }),
  setMasterVolume: (masterVolume) => {
    const v = Math.max(0, Math.min(1, masterVolume));
    try {
      localStorage.setItem(VOICE_MASTER_KEY, String(v));
    } catch {
      /* storage blocked or full: the setting just won't persist */
    }
    set({ masterVolume: v });
  },
  setUserVolume: (userId, volume) =>
    set((s) => {
      const v = Math.max(0, Math.min(1, volume));
      const next = { ...s.userVolumes, [userId]: v };
      try {
        localStorage.setItem(VOICE_USER_VOLUMES_KEY, JSON.stringify(next));
      } catch {
        /* storage blocked or full: the setting just won't persist */
      }
      return { userVolumes: next };
    }),
  setInputVolume: (volume) => {
    const v = Math.max(0, Math.min(1, volume));
    try {
      localStorage.setItem(VOICE_INPUT_VOLUME_KEY, String(v));
    } catch {
      /* storage blocked or full: the setting just won't persist */
    }
    set({ inputVolume: v });
  },
}));
