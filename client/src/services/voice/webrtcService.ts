import { getSocket, SOCKET_RECONNECTED_EVENT } from '../socket/socketService';
import apiClient from '../api/client';
import { useVoiceStore, type VoiceUser } from '../../stores/useVoiceStore';
import { toast } from 'sonner';
import { cameraConstraints, getMic, routeToOutput, useVoiceSettings } from './voiceSettings';

/** Fetched when joining (GET /voice/ice): STUN, plus a short-lived TURN login when the server has one */
let iceConfig: RTCConfiguration = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] };

/** Loudness (0–100 ≈ dBFS + 100, see levelMeter) above which someone you hear counts as speaking */
const SPEAKING_LEVEL = 38;
/**
 * Automatic sensitivity, like Discord's: speech has to stand this far (dB) above the room's
 * background noise, and never below AUTO_MIN, so a fan or hiss doesn't keep you "talking".
 */
const AUTO_MARGIN = 12;
const AUTO_MIN = 45;
/** How long the mic stays open after the voice drops below the sensitivity line */
const GATE_HOLD_MS = 400;
const SPEAKING_CHECK_INTERVAL = 100;
const REQUEST_OFFER_COOLDOWN_MS = 5000;

let localStream: MediaStream | null = null;
let rawMicStream: MediaStream | null = null;
let cameraStream: MediaStream | null = null;
let screenStream: MediaStream | null = null;
const peerConnections = new Map<string, RTCPeerConnection>();
const remoteAudios = new Map<string, HTMLAudioElement>();
/** Accumulated streams per peer (audio + camera); screen is stored separately in store */
const peerMainStreams = new Map<string, MediaStream>();
const lastRequestOfferTime = new Map<string, number>();
let speakingInterval: ReturnType<typeof setInterval> | null = null;
/** Whether sound gets through right now (voice above the sensitivity line, or the push-to-talk key held) */
let gateOpen = true;
let pttHeld = false;
let audioContext: AudioContext | null = null;
let analyser: AnalyserNode | null = null;
let inputGainNode: GainNode | null = null;
let inputAudioContext: AudioContext | null = null;

/**
 * Chrome starts an AudioContext "suspended" when it's made without a recent click (here: after
 * waiting for the mic prompt). A suspended context outputs silence: the call would send nothing
 * and every level meter would read 0. Resume it now, and on the next click or key if the
 * browser still says no.
 */
export function wake(ctx: AudioContext): void {
  if (ctx.state !== 'suspended') return;
  void ctx.resume().catch(() => {});
  const retry = () => {
    void ctx.resume().catch(() => {});
    window.removeEventListener('pointerdown', retry, true);
    window.removeEventListener('keydown', retry, true);
  };
  window.addEventListener('pointerdown', retry, true);
  window.addEventListener('keydown', retry, true);
}

/**
 * Ask for the microphone and route it through the input-gain node into localStream.
 * Returns false when there's no mic or the person said no (they can still listen).
 */
async function openMic(): Promise<boolean> {
  let rawStream: MediaStream;
  try {
    rawStream = await getMic(); // the chosen mic and clean-up options (Settings › Voice & Video)
  } catch {
    return false;
  }

  const inputVol = useVoiceStore.getState().inputVolume;
  inputAudioContext = new AudioContext();
  wake(inputAudioContext);
  const source = inputAudioContext.createMediaStreamSource(rawStream);
  inputGainNode = inputAudioContext.createGain();
  inputGainNode.gain.value = inputVol;
  const destination = inputAudioContext.createMediaStreamDestination();
  source.connect(inputGainNode);
  inputGainNode.connect(destination);

  rawMicStream = rawStream;
  const micTrack = destination.stream.getAudioTracks()[0];
  if (localStream) localStream.addTrack(micTrack);
  else localStream = destination.stream;
  useVoiceStore.getState().setLocalStream(localStream);
  startSpeakingDetection(rawStream);
  applyGain(); // a shut gate (push-to-talk) stays shut on the new mic
  return true;
}

/** Send a fresh offer to every peer (after adding a track). */
function renegotiateAll(): void {
  const socket = getSocket();
  for (const [targetSocketId, pc] of peerConnections) {
    pc.createOffer()
      .then((offer) => pc.setLocalDescription(offer))
      .then(() => {
        if (socket && pc.localDescription) socket.emit('voiceOffer', { targetSocketId, offer: pc.localDescription });
      })
      .catch(console.error);
  }
}

/**
 * Join a voice channel. Without a microphone (none plugged in, access refused) or without
 * Speak there (`listenOnly`, so the browser doesn't even ask), you join to listen; you can
 * unmute later, which asks for the mic then.
 */
export async function joinVoiceChannel(
  channelId: string,
  channelName: string,
  serverId: string,
  opts: { listenOnly?: boolean } = {}
): Promise<void> {
  const socket = getSocket();
  if (!socket) throw new Error('Socket not connected');

  const [hasMic] = await Promise.all([
    opts.listenOnly ? false : openMic(),
    apiClient
      .get<RTCConfiguration>('/voice/ice')
      .then((r) => (iceConfig = r.data))
      .catch(() => undefined), // keep the last config: most calls connect without TURN
  ]);

  socket.emit(
    'joinVoice',
    channelId,
    (res: {
      success: boolean;
      users?: VoiceUser[];
      error?: string;
      canSpeak?: boolean;
      serverMuted?: boolean;
      serverDeafened?: boolean;
    }) => {
      if (!res.success) {
        cleanupLocal();
        if (res.error) toast.error(res.error);
        return;
      }

      const vs = useVoiceStore.getState();
      vs.setConnected(channelId, channelName, serverId);
      if (res.serverDeafened) applyServerDeafened(true);
      else if (vs.selfDeaf) {
        vs.setDeafened(true);
        socket.emit('voiceToggleDeafen', true);
      }
      if ((vs.selfMute || vs.selfDeaf) && hasMic && res.canSpeak !== false) {
        vs.setMuted(true);
        localStream?.getAudioTracks().forEach((t) => (t.enabled = false));
        socket.emit('voiceToggleMute', true);
      }
      if (res.canSpeak === false) {
        applySuppressed(true);
        toast(
          res.serverMuted
            ? 'A moderator has server-muted you. You can listen.'
            : "You can listen here, but you can't speak in this channel."
        );
      } else if (!hasMic) {
        useVoiceStore.getState().setMuted(true);
        socket.emit('voiceToggleMute', true);
        toast('Listening only: no microphone found or access was blocked. Unmute to try the mic again.');
      }

      if (res.users) {
        const mySocketId = socket.id;
        for (const user of res.users) {
          if (user.socketId !== mySocketId) {
            // Avoid offer glare: as the joiner, wait for offers from existing users.
            createPeerConnection(user.socketId, false);
          }
        }
      }
    }
  );

  window.addEventListener('keydown', onPttKey, true);
  window.addEventListener('keyup', onPttKey, true);
  window.addEventListener('blur', releasePtt);
  gateOpen = useVoiceSettings.getState().mode !== 'ptt';
  applyGain(); // push-to-talk starts closed
  socket.on('voiceOffer', handleVoiceOffer);
  socket.on('voiceAnswer', handleVoiceAnswer);
  socket.on('voiceIceCandidate', handleIceCandidate);
  socket.on('voiceStateUpdate', handleVoiceStateUpdate);
  socket.on('voiceSound', handleVoiceSound);
  // Viewer requests a fresh offer from sharer (e.g., to recover screen share video if renegotiation was missed)
  socket.on('voiceRequestOffer', (data: { fromSocketId: string; fromUserId: string }) => {
    const pc = peerConnections.get(data.fromSocketId);
    const s = getSocket();
    if (!pc || !s || pc.signalingState === 'closed') return;
    if (pc.signalingState === 'have-local-offer') return;
    pc.createOffer()
      .then((offer) => pc.setLocalDescription(offer))
      .then(() => {
        if (pc.localDescription)
          s.emit('voiceOffer', { targetSocketId: data.fromSocketId, offer: pc.localDescription });
      })
      .catch((err) => console.error('voiceRequestOffer createOffer error:', err));
  });
  socket.on('voiceSuppressed', ({ suppressed, serverMuted }: { suppressed: boolean; serverMuted?: boolean }) => {
    applySuppressed(suppressed);
    toast(
      suppressed
        ? serverMuted
          ? 'A moderator server-muted you.'
          : 'You can no longer speak in this channel.'
        : 'You can speak again. Unmute when ready.'
    );
  });
  socket.on('voiceServerDeafened', ({ deafened }: { deafened: boolean }) => {
    applyServerDeafened(deafened);
    toast(deafened ? "A moderator server-deafened you: you can't hear the call." : 'You can hear the call again.');
  });
  socket.on(
    'voiceMoved',
    ({
      channelId: to,
      channelName: name,
      serverId: sid,
    }: {
      channelId: string;
      channelName: string;
      serverId: string;
    }) => {
      toast(`A moderator moved you to ${name}.`);
      leaveVoiceChannel();
      void joinVoiceChannel(to, name, sid);
    }
  );
  type Kicked = { channelId: string; elsewhere?: boolean; reason?: 'removed' | 'deleted' };
  socket.on('voiceKicked', ({ channelId: kickedChannelId, elsewhere, reason }: Kicked) => {
    const store = useVoiceStore.getState();
    if (!store.connected || store.channelId !== kickedChannelId) return;
    if (elsewhere) toast('You joined voice from another tab or device, so this one left.');
    else if (reason === 'deleted') toast('That voice channel was deleted, so the call ended.');
    else if (reason !== 'removed') toast.error('You have been kicked from the voice channel'); // removed: you're told about the server
    leaveVoiceChannel();
  });
}

export function leaveVoiceChannel(): void {
  const socket = getSocket();
  if (socket) {
    socket.emit('leaveVoice');
    socket.off('voiceOffer', handleVoiceOffer);
    socket.off('voiceAnswer', handleVoiceAnswer);
    socket.off('voiceIceCandidate', handleIceCandidate);
    socket.off('voiceStateUpdate', handleVoiceStateUpdate);
    socket.off('voiceSound', handleVoiceSound);
    socket.off('voiceRequestOffer');
    socket.off('voiceKicked');
    socket.off('voiceSuppressed');
    socket.off('voiceServerDeafened');
    socket.off('voiceMoved');
  }
  window.removeEventListener('keydown', onPttKey, true);
  window.removeEventListener('keyup', onPttKey, true);
  window.removeEventListener('blur', releasePtt);
  releasePtt();

  cleanupAll();
  useVoiceStore.getState().setDisconnected();
}

/** Hold the mic off while Speak is missing; lifting it leaves you muted until you unmute. */
function applySuppressed(suppressed: boolean): void {
  const store = useVoiceStore.getState();
  store.setSuppressed(suppressed);
  if (!suppressed) return;
  store.setMuted(true);
  localStream?.getAudioTracks().forEach((track) => (track.enabled = false));
}

export async function toggleMute(): Promise<void> {
  const store = useVoiceStore.getState();
  if (!store.connected) {
    // undeafening by unmuting, like Discord
    store.setSelf(store.selfDeaf ? { selfMute: false, selfDeaf: false } : { selfMute: !store.selfMute });
    return;
  }
  if (store.suppressed && store.muted) {
    toast("You don't have permission to speak in this channel.");
    return;
  }
  // joined to listen only: unmuting asks for the mic now and sends it to everyone
  if (store.muted && !rawMicStream) {
    if (!(await openMic())) {
      toast.error('No microphone available. Allow microphone access for this site, then try again.');
      return;
    }
    const track = localStream!.getAudioTracks()[0];
    for (const pc of peerConnections.values()) pc.addTrack(track, localStream!);
    renegotiateAll();
  }
  const newMuted = !store.muted;
  store.setMuted(newMuted);
  store.setSelf({ selfMute: newMuted });

  if (localStream) {
    localStream.getAudioTracks().forEach((track) => {
      track.enabled = !newMuted;
    });
  }

  getSocket()?.emit('voiceToggleMute', newMuted);
}

export function toggleDeafen(): void {
  const store = useVoiceStore.getState();
  if (!store.connected) {
    store.setSelf({ selfDeaf: !store.selfDeaf });
    return;
  }
  if (store.serverDeafened && store.deafened) {
    toast('A moderator server-deafened you. Only they can lift it.');
    return;
  }
  const newDeafened = !store.deafened;
  store.setDeafened(newDeafened);
  store.setSelf({ selfDeaf: newDeafened });

  if (localStream) {
    localStream.getAudioTracks().forEach((track) => {
      track.enabled = !(newDeafened || store.muted);
    });
  }

  for (const audio of remoteAudios.values()) {
    audio.muted = newDeafened;
  }

  getSocket()?.emit('voiceToggleDeafen', newDeafened);
}

export async function toggleCamera(): Promise<void> {
  const store = useVoiceStore.getState();
  const newEnabled = !store.cameraEnabled;
  const socket = getSocket();

  if (newEnabled) {
    try {
      cameraStream = await navigator.mediaDevices.getUserMedia({ video: cameraConstraints() });
      const videoTrack = cameraStream.getVideoTracks()[0];

      // Attach track to all existing peer connections
      for (const pc of peerConnections.values()) {
        pc.addTrack(videoTrack, cameraStream);
      }

      // Ensure localStream exists and contains the video track for local preview
      if (!localStream) {
        localStream = new MediaStream([videoTrack]);
      } else {
        localStream.addTrack(videoTrack);
      }
      store.setLocalStream(localStream);
      store.setCameraEnabled(true);

      // Renegotiate so peers receive the new camera track
      for (const [targetSocketId, pc] of peerConnections) {
        pc.createOffer()
          .then((offer) => pc.setLocalDescription(offer))
          .then(() => {
            if (socket && pc.localDescription)
              socket.emit('voiceOffer', { targetSocketId, offer: pc.localDescription });
          })
          .catch(console.error);
      }
    } catch {
      // Camera access denied or cancelled
      return;
    }
  } else {
    if (cameraStream) {
      const videoTrack = cameraStream.getVideoTracks()[0];
      for (const pc of peerConnections.values()) {
        const sender = pc.getSenders().find((s) => s.track === videoTrack);
        if (sender) pc.removeTrack(sender);
      }
      localStream?.removeTrack(videoTrack);
      videoTrack.stop();
      cameraStream = null;
    }
    store.setCameraEnabled(false);
    store.setLocalStream(localStream);

    // Renegotiate so peers remove the camera m-line cleanly
    for (const [targetSocketId, pc] of peerConnections) {
      pc.createOffer()
        .then((offer) => pc.setLocalDescription(offer))
        .then(() => {
          if (socket && pc.localDescription) socket.emit('voiceOffer', { targetSocketId, offer: pc.localDescription });
        })
        .catch(console.error);
    }
  }

  getSocket()?.emit('voiceToggleCamera', newEnabled);
}

export async function toggleScreenShare(): Promise<void> {
  const store = useVoiceStore.getState();
  const newEnabled = !store.screenShareEnabled;

  if (newEnabled) {
    try {
      screenStream = await navigator.mediaDevices.getDisplayMedia({
        video: { cursor: 'always' } as MediaTrackConstraints,
        audio: false,
      });
      const screenTrack = screenStream.getVideoTracks()[0];
      const socket = getSocket();

      // Add screen track to all peer connections and renegotiate so existing peers receive it
      for (const [targetSocketId, pc] of peerConnections) {
        pc.addTrack(screenTrack, screenStream);
        pc.createOffer()
          .then((offer) => pc.setLocalDescription(offer))
          .then(() => {
            if (socket && pc.localDescription) {
              socket.emit('voiceOffer', {
                targetSocketId,
                offer: pc.localDescription,
              });
            }
          })
          .catch(console.error);
      }

      // Handle browser native 'Stop sharing' button
      screenTrack.onended = () => {
        stopScreenShare();
      };

      store.setScreenShareEnabled(true);
      store.setLocalScreenStream(screenStream);
      socket?.emit('voiceScreenShare', true);
    } catch {
      // User cancelled the screen share picker
      return;
    }
  } else {
    stopScreenShare();
  }
}

function stopScreenShare(): void {
  const store = useVoiceStore.getState();
  const socket = getSocket();
  if (screenStream) {
    const screenTrack = screenStream.getVideoTracks()[0];
    for (const pc of peerConnections.values()) {
      const sender = pc.getSenders().find((s) => s.track === screenTrack);
      if (sender) pc.removeTrack(sender);
    }
    screenTrack.stop();
    screenStream = null;
  }
  store.setScreenShareEnabled(false);
  store.setLocalScreenStream(null);
  getSocket()?.emit('voiceScreenShare', false);

  // Renegotiate so peers remove the screen m-line cleanly
  for (const [targetSocketId, pc] of peerConnections) {
    pc.createOffer()
      .then((offer) => pc.setLocalDescription(offer))
      .then(() => {
        if (socket && pc.localDescription) socket.emit('voiceOffer', { targetSocketId, offer: pc.localDescription });
      })
      .catch(console.error);
  }
}

// The connection dropped and came back during a call: the server took you out of it, so join again
// (it used to look like you were still in the call while nobody could hear you).
window.addEventListener(SOCKET_RECONNECTED_EVENT, (e) => {
  if ((e as CustomEvent).detail === 'catchUp') return; // the call never dropped
  const { connected, channelId, channelName, serverId } = useVoiceStore.getState();
  if (!connected || !channelId || !serverId) return;
  leaveVoiceChannel();
  joinVoiceChannel(channelId, channelName ?? '', serverId).catch(() => toast.error("Couldn't rejoin the call."));
});

/** Play a soundboard sound for everyone in the call; it comes back to you too, so you hear what they hear. */
export function sendSound(sound: string): void {
  getSocket()?.emit('voiceSound', sound, (res: { success: boolean; error?: string }) => {
    if (!res?.success) toast.error(res?.error || "Couldn't play that. Try again.", { id: 'soundboard' });
  });
}

let soundTimer: ReturnType<typeof setTimeout> | undefined;
async function handleVoiceSound({ userId, sound }: { userId: string; sound: string }): Promise<void> {
  const { playSound } = await import('./soundboard');
  // read after loading: you may have left or deafened meanwhile
  const s = useVoiceStore.getState();
  if (!s.connected || s.deafened || s.localMutes[userId]) return;
  const label = playSound(sound, s.masterVolume * (s.userVolumes[userId] ?? 1));
  if (!label) return;
  s.setLastSound({ userId, label });
  clearTimeout(soundTimer);
  soundTimer = setTimeout(() => useVoiceStore.getState().setLastSound(null), 3000);
}

export interface CallQuality {
  /** People you're connected to, out of the others in the call */
  linked: number;
  others: number;
  /** The slowest link: round trip in ms (null until measured) */
  ping: number | null;
  /** Share of their audio lost since the last look (0–100) */
  loss: number;
  /** Someone is reached through the relay server rather than directly */
  relayed: boolean;
}

const lastAudio = new WeakMap<RTCPeerConnection, { lost: number; got: number }>();

/** How the call is doing right now, from the browser's own connection reports. */
export async function callQuality(): Promise<CallQuality> {
  const q: CallQuality = { linked: 0, others: peerConnections.size, ping: null, loss: 0, relayed: false };
  for (const pc of [...peerConnections.values()]) {
    if (pc.connectionState !== 'connected') continue;
    q.linked++;
    const stats = await pc.getStats().catch(() => null);
    stats?.forEach((r) => {
      if (r.type === 'candidate-pair' && r.nominated && r.state === 'succeeded') {
        if (r.currentRoundTripTime != null) q.ping = Math.max(q.ping ?? 0, Math.round(r.currentRoundTripTime * 1000));
        if (stats.get(r.localCandidateId)?.candidateType === 'relay') q.relayed = true;
        if (stats.get(r.remoteCandidateId)?.candidateType === 'relay') q.relayed = true;
      } else if (r.type === 'inbound-rtp' && r.kind === 'audio') {
        const now = { lost: r.packetsLost ?? 0, got: r.packetsReceived ?? 0 };
        const was = lastAudio.get(pc) ?? now;
        lastAudio.set(pc, now);
        const lost = Math.max(0, now.lost - was.lost);
        const all = lost + Math.max(0, now.got - was.got);
        if (all) q.loss = Math.max(q.loss, (lost / all) * 100);
      }
    });
  }
  return q;
}

export type VoiceModAction = 'mute' | 'unmute' | 'deafen' | 'undeafen' | 'disconnect' | 'move';

/** Server mute / deafen, disconnect or move someone (the server checks the permission). */
export function moderateVoice(targetUserId: string, action: VoiceModAction, channelId?: string): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = getSocket();
    if (!socket) return resolve(false);
    socket.emit('voiceModerate', { targetUserId, action, channelId }, (res: { success: boolean; error?: string }) => {
      if (!res?.success) toast.error(res?.error || "Couldn't do that. Try again.");
      resolve(!!res?.success);
    });
  });
}

/** Mute someone for yourself only (they still talk to everyone else) */
export function setLocalMute(userId: string, muted: boolean): void {
  useVoiceStore.getState().setLocalMute(userId, muted);
  applyVolumesToRemoteAudios();
}

/** A moderator's server deafen: you hear nothing and can't undeafen until it's lifted */
function applyServerDeafened(on: boolean): void {
  const store = useVoiceStore.getState();
  store.setServerDeafened(on);
  if (on !== store.deafened) {
    store.setDeafened(on);
    for (const audio of remoteAudios.values()) audio.muted = on;
    getSocket()?.emit('voiceToggleDeafen', on);
  }
}

function applyVolumesToRemoteAudios(): void {
  const store = useVoiceStore.getState();
  const { masterVolume, userVolumes, localMutes, channelId, voiceStates } = store;
  const participants = channelId ? voiceStates[channelId] || [] : [];
  const socketIdToUserId = new Map(participants.map((p) => [p.socketId, p.userId]));

  for (const [socketId, audio] of remoteAudios) {
    const userId = socketIdToUserId.get(socketId);
    const userVol = userId == null ? 1 : localMutes[userId] ? 0 : (userVolumes[userId] ?? 1);
    audio.volume = Math.max(0, Math.min(1, masterVolume * userVol));
  }
}

export function setMasterVolume(volume: number): void {
  const v = Math.max(0, Math.min(1, volume));
  useVoiceStore.getState().setMasterVolume(v);
  applyVolumesToRemoteAudios();
}

export function setUserVolume(userId: string, volume: number): void {
  const v = Math.max(0, Math.min(1, volume));
  useVoiceStore.getState().setUserVolume(userId, v);
  applyVolumesToRemoteAudios();
}

export function setInputVolume(volume: number): void {
  const v = Math.max(0, Math.min(1, volume));
  useVoiceStore.getState().setInputVolume(v);
  applyGain();
}

/** Mic gain = chosen input volume, or silence while the gate is shut. */
function applyGain(): void {
  if (!inputGainNode || !inputAudioContext) return;
  const target = gateOpen ? useVoiceStore.getState().inputVolume : 0;
  inputGainNode.gain.setTargetAtTime(target, inputAudioContext.currentTime, 0.015);
}

/** Push-to-talk: hold the chosen key to talk; typing it into a text box doesn't count. */
function onPttKey(e: KeyboardEvent): void {
  const s = useVoiceSettings.getState();
  if (s.mode !== 'ptt' || e.code !== s.pttKey.code || e.repeat) return;
  const t = e.target as HTMLElement | null;
  const typing = !!t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
  if (typing && e.key.length === 1 && e.type === 'keydown') return;
  pttHeld = e.type === 'keydown';
  useVoiceStore.getState().setPttActive(pttHeld);
}
function releasePtt(): void {
  pttHeld = false;
  useVoiceStore.getState().setPttActive(false);
}

/** Send audio to the chosen speakers on every peer's <audio>. */
export function applyOutputDevice(): void {
  for (const audio of remoteAudios.values()) void routeToOutput(audio);
}

/**
 * The mic settings changed mid-call (another device, noise suppression…): open it again and
 * swap the track on every connection, no renegotiation needed.
 */
export async function restartMic(): Promise<void> {
  if (!rawMicStream) return; // listening only: nothing to swap
  const muted = useVoiceStore.getState().muted;
  const old = localStream?.getAudioTracks() ?? [];
  stopMicGraph();
  for (const t of old) {
    localStream?.removeTrack(t);
    t.stop();
  }
  if (!(await openMic())) {
    toast.error('That microphone could not be opened.');
    return;
  }
  const track = localStream!.getAudioTracks()[0];
  track.enabled = !muted;
  for (const pc of peerConnections.values()) {
    const sender = pc.getSenders().find((x) => x.track?.kind === 'audio' || (x.track && old.includes(x.track)));
    if (sender) await sender.replaceTrack(track).catch(() => {});
  }
}

function stopMicGraph(): void {
  // the meter context keeps running: it also measures the people you hear
  localMeterSource?.disconnect();
  localMeterSource = null;
  analyser = null;
  inputAudioContext?.close().catch(() => {});
  inputAudioContext = null;
  inputGainNode = null;
  rawMicStream?.getTracks().forEach((t) => t.stop());
  rawMicStream = null;
}

// Settings changed while connected: follow them
useVoiceSettings.subscribe((s, prev) => {
  if (!useVoiceStore.getState().connected) return;
  if (
    s.inputId !== prev.inputId ||
    s.echoCancellation !== prev.echoCancellation ||
    s.noiseSuppression !== prev.noiseSuppression ||
    s.autoGainControl !== prev.autoGainControl
  )
    void restartMic();
  if (s.outputId !== prev.outputId) applyOutputDevice();
  if (s.mode !== prev.mode) releasePtt();
});

function createPeerConnection(targetSocketId: string, isInitiator: boolean): RTCPeerConnection {
  if (peerConnections.has(targetSocketId)) {
    peerConnections.get(targetSocketId)!.close();
  }

  const pc = new RTCPeerConnection(iceConfig);
  peerConnections.set(targetSocketId, pc);

  if (localStream) {
    localStream.getTracks().forEach((track) => {
      pc.addTrack(track, localStream!);
    });
  }
  // no mic of our own: still offer to receive audio, or a listener's offer would carry none
  if (isInitiator && !localStream?.getAudioTracks().length) pc.addTransceiver('audio', { direction: 'recvonly' });
  if (screenStream) {
    const t = screenStream.getVideoTracks()[0];
    if (t) pc.addTrack(t, screenStream);
  }

  pc.onicecandidate = (event) => {
    if (event.candidate) {
      getSocket()?.emit('voiceIceCandidate', {
        targetSocketId,
        candidate: event.candidate.toJSON(),
      });
    }
  };

  pc.ontrack = (event) => {
    const track = event.track;
    const isVideo = track.kind === 'video';
    const label = (track.label || '').toLowerCase();
    const isScreenByLabel =
      isVideo &&
      (label.includes('screen') ||
        label.includes('window') ||
        label.includes('display') ||
        label.includes('capture') ||
        label.includes('desktop') ||
        label.includes('browser') ||
        label.includes('application') ||
        label.includes('monitor'));

    // Detect screen vs camera:
    // - If label implies screen, treat as screen
    // - If we already have a video track in main stream, the next video is likely screen
    const mainStream = peerMainStreams.get(targetSocketId);
    const alreadyHasVideo = !!mainStream && mainStream.getVideoTracks().length > 0;
    const streamFromEvent = event.streams && event.streams[0];
    const isVideoOnlyStream =
      !!streamFromEvent && streamFromEvent.getTracks().length === 1 && streamFromEvent.getVideoTracks().length === 1;
    const isScreenTrack = isScreenByLabel || (isVideo && alreadyHasVideo) || (isVideo && isVideoOnlyStream);

    if (isVideo && isScreenTrack) {
      track.enabled = true;
      const s = (event.streams && event.streams[0]) || new MediaStream([track]);
      if (s.getVideoTracks().length === 0) s.addTrack(track);
      useVoiceStore.getState().setRemoteScreenStream(targetSocketId, s);
      track.onended = () => useVoiceStore.getState().setRemoteScreenStream(targetSocketId, null);
      return;
    }

    if (track.kind === 'audio') {
      const stream = (event.streams && event.streams[0]) || new MediaStream([track]);
      watchRemote(targetSocketId, stream);
      const audio = new Audio();
      audio.srcObject = stream;
      audio.autoplay = true;
      audio.muted = useVoiceStore.getState().deafened;
      void routeToOutput(audio);
      remoteAudios.set(targetSocketId, audio);
      applyVolumesToRemoteAudios();
    }

    // Camera video or audio: merge into one stream per peer (don't overwrite)
    let merged = peerMainStreams.get(targetSocketId);
    if (!merged) {
      merged = new MediaStream();
      peerMainStreams.set(targetSocketId, merged);
    }
    merged.addTrack(track);
    useVoiceStore.getState().setRemoteStream(targetSocketId, merged);
  };

  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
      pc.close();
      peerConnections.delete(targetSocketId);
      peerMainStreams.delete(targetSocketId);
      remoteAudios.get(targetSocketId)?.pause();
      remoteAudios.delete(targetSocketId);
      unwatchRemote(targetSocketId);
      useVoiceStore.getState().setRemoteStream(targetSocketId, null);
      useVoiceStore.getState().setRemoteScreenStream(targetSocketId, null);
    }
  };

  if (isInitiator) {
    pc.createOffer()
      .then((offer) => pc.setLocalDescription(offer))
      .then(() => {
        getSocket()?.emit('voiceOffer', {
          targetSocketId,
          offer: pc.localDescription,
        });
      })
      .catch(console.error);
  }

  return pc;
}

async function handleVoiceOffer(data: {
  fromSocketId: string;
  fromUserId: string;
  offer: RTCSessionDescriptionInit;
}): Promise<void> {
  let pc = peerConnections.get(data.fromSocketId);
  if (!pc) pc = createPeerConnection(data.fromSocketId, false);
  try {
    await pc.setRemoteDescription(new RTCSessionDescription(data.offer));
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);

    getSocket()?.emit('voiceAnswer', {
      targetSocketId: data.fromSocketId,
      answer: pc.localDescription,
    });
  } catch (error) {
    console.error('handleVoiceOffer error:', error);
  }
}

async function handleVoiceAnswer(data: { fromSocketId: string; answer: RTCSessionDescriptionInit }): Promise<void> {
  const pc = peerConnections.get(data.fromSocketId);
  if (pc) {
    try {
      await pc.setRemoteDescription(new RTCSessionDescription(data.answer));
    } catch (error) {
      console.error('handleVoiceAnswer error:', error);
    }
  }
}

async function handleIceCandidate(data: { fromSocketId: string; candidate: RTCIceCandidateInit }): Promise<void> {
  const pc = peerConnections.get(data.fromSocketId);
  if (pc) {
    try {
      await pc.addIceCandidate(new RTCIceCandidate(data.candidate));
    } catch (error) {
      console.error('handleIceCandidate error:', error);
    }
  }
}

function handleVoiceStateUpdate(data: { channelId: string; users: VoiceUser[] }): void {
  useVoiceStore.getState().updateVoiceState(data.channelId, data.users);
  applyVolumesToRemoteAudios();

  const store = useVoiceStore.getState();
  const socket = getSocket();
  if (!socket || !store.connected || store.channelId !== data.channelId) return;

  // When someone stops screen share (or has no screenShare flag), clear their remote screen stream so viewer UI updates
  for (const u of data.users) {
    if (!u.screenShare && store.remoteScreenStreams[u.socketId]) {
      store.setRemoteScreenStream(u.socketId, null);
    }
  }

  // If someone is sharing but we don't have their stream yet, request a fresh offer
  const now = Date.now();
  for (const u of data.users) {
    if (u.socketId === socket.id) continue;
    if (!u.screenShare) continue;
    if (store.remoteScreenStreams[u.socketId]) continue;
    if (!peerConnections.has(u.socketId)) continue;
    const last = lastRequestOfferTime.get(u.socketId) ?? 0;
    if (now - last < REQUEST_OFFER_COOLDOWN_MS) continue;
    lastRequestOfferTime.set(u.socketId, now);
    setTimeout(() => {
      if (useVoiceStore.getState().remoteScreenStreams[u.socketId]) return;
      getSocket()?.emit('voiceRequestOffer', { targetSocketId: u.socketId });
    }, 400);
  }

  const currentPeerIds = new Set(peerConnections.keys());
  const activeUsers = data.users.filter((u) => u.socketId !== socket.id);

  for (const user of activeUsers) {
    if (!currentPeerIds.has(user.socketId)) {
      createPeerConnection(user.socketId, true);
    }
  }

  const activeSocketIds = new Set(activeUsers.map((u) => u.socketId));
  for (const socketId of currentPeerIds) {
    if (!activeSocketIds.has(socketId)) {
      peerConnections.get(socketId)?.close();
      peerConnections.delete(socketId);
      peerMainStreams.delete(socketId);
      remoteAudios.get(socketId)?.pause();
      remoteAudios.delete(socketId);
      unwatchRemote(socketId);
      useVoiceStore.getState().setRemoteStream(socketId, null);
      useVoiceStore.getState().setRemoteScreenStream(socketId, null);
    }
  }
}

/** The context the level meters run in (yours and each person you hear) */
function meterContext(): AudioContext {
  if (!audioContext) audioContext = new AudioContext();
  wake(audioContext);
  return audioContext;
}

/** People you hear, measured to light them up while they talk (by socket id) */
const remoteMeters = new Map<
  string,
  { source: MediaStreamAudioSourceNode; analyser: AnalyserNode; speaking: boolean; lastLoud: number }
>();

function watchRemote(socketId: string, stream: MediaStream): void {
  unwatchRemote(socketId);
  const ctx = meterContext();
  const source = ctx.createMediaStreamSource(stream);
  const a = ctx.createAnalyser();
  a.fftSize = 1024;
  source.connect(a);
  remoteMeters.set(socketId, { source, analyser: a, speaking: false, lastLoud: 0 });
  startMeterLoop();
}

function unwatchRemote(socketId: string): void {
  const m = remoteMeters.get(socketId);
  if (!m) return;
  m.source.disconnect();
  remoteMeters.delete(socketId);
  if (m.speaking) useVoiceStore.getState().setSpeaking(socketId, false);
}

const meterBuf = new Float32Array(1024);
/** Loudness 0–100 (≈ dBFS + 100), the scale the sensitivity setting uses */
function levelOf(a: AnalyserNode): number {
  a.getFloatTimeDomainData(meterBuf);
  let sum = 0;
  for (const v of meterBuf) sum += v * v;
  const rms = Math.sqrt(sum / meterBuf.length);
  return Math.max(0, Math.min(100, (rms > 0 ? 20 * Math.log10(rms) : -100) + 100));
}

let wasSpeaking = false;
let lastLoud = 0;
/** The room's background level, learned while you're quiet (drops at once, creeps up slowly) */
let noiseFloor = 30;

/**
 * One 100 ms step of the background estimate: a quieter reading becomes the floor at once; a
 * louder one raises it slowly (0.5 dB/s), and slower while you're talking (0.3 dB/s), so a
 * long sentence isn't learned as noise but a fan that starts up still is, after a while.
 */
export function nextNoiseFloor(floor: number, level: number, threshold: number): number {
  if (level < floor) return level;
  return Math.min(floor + (level < threshold ? 0.05 : 0.03), level);
}
let localMeterSource: MediaStreamAudioSourceNode | null = null;

function startSpeakingDetection(micStream: MediaStream): void {
  if (!micStream) return;
  const ctx = meterContext();
  localMeterSource = ctx.createMediaStreamSource(micStream);
  analyser = ctx.createAnalyser();
  analyser.fftSize = 1024;
  localMeterSource.connect(analyser);
  wasSpeaking = false;
  startMeterLoop();
}

/**
 * Every tick: how loud your mic is, whether the gate lets it through (sensitivity or
 * push-to-talk), whether you're speaking; and who of the people you hear is speaking.
 */
function startMeterLoop(): void {
  if (speakingInterval) return;
  speakingInterval = setInterval(() => {
    const store = useVoiceStore.getState();
    if (analyser) {
      // what others actually get: the mic level after your input volume (0% = silence)
      const level = levelOf(analyser) + 20 * Math.log10(Math.max(store.inputVolume, 1e-4));
      const settings = useVoiceSettings.getState();
      const threshold =
        settings.sensitivity === 'auto' ? Math.max(noiseFloor + AUTO_MARGIN, AUTO_MIN) : settings.sensitivity;
      noiseFloor = nextNoiseFloor(noiseFloor, level, threshold);
      const now = Date.now();
      if (level >= threshold) lastLoud = now;
      const loud = now - lastLoud < GATE_HOLD_MS; // held a moment so word endings aren't clipped
      // the gate decides what is sent: push-to-talk, or loud enough to be speech
      const open = settings.mode === 'ptt' ? pttHeld : loud;
      if (open !== gateOpen) {
        gateOpen = open;
        applyGain();
      }
      const isSpeaking = open && loud && !store.muted;
      const me = getSocket()?.id;
      if (isSpeaking !== wasSpeaking && me) {
        wasSpeaking = isSpeaking;
        store.setSpeaking(me, isSpeaking);
      }
    }
    for (const [socketId, m] of remoteMeters) {
      if (levelOf(m.analyser) >= SPEAKING_LEVEL) m.lastLoud = Date.now();
      // held between words, so their light doesn't flicker
      const speaking = Date.now() - m.lastLoud < GATE_HOLD_MS;
      if (speaking !== m.speaking) {
        m.speaking = speaking;
        store.setSpeaking(socketId, speaking);
      }
    }
  }, SPEAKING_CHECK_INTERVAL);
}

function cleanupLocal(): void {
  inputGainNode = null;
  if (inputAudioContext) {
    inputAudioContext.close().catch(() => {});
    inputAudioContext = null;
  }
  if (rawMicStream) {
    rawMicStream.getTracks().forEach((t) => t.stop());
    rawMicStream = null;
  }
  if (localStream) {
    localStream.getTracks().forEach((t) => t.stop());
    localStream = null;
  }

  if (cameraStream) {
    cameraStream.getTracks().forEach((t) => t.stop());
    cameraStream = null;
  }

  if (screenStream) {
    screenStream.getTracks().forEach((t) => t.stop());
    screenStream = null;
  }
  useVoiceStore.getState().setLocalScreenStream(null);
  useVoiceStore.getState().setLocalStream(null);

  if (speakingInterval) {
    clearInterval(speakingInterval);
    speakingInterval = null;
  }

  if (audioContext) {
    audioContext.close().catch(() => {});
    audioContext = null;
    analyser = null;
  }
}

function cleanupAll(): void {
  for (const id of [...remoteMeters.keys()]) unwatchRemote(id);
  cleanupLocal();

  for (const pc of peerConnections.values()) {
    pc.close();
  }
  peerConnections.clear();
  peerMainStreams.clear();

  for (const audio of remoteAudios.values()) {
    audio.pause();
    audio.srcObject = null;
  }
  remoteAudios.clear();

  const store = useVoiceStore.getState();
  Object.keys(store.remoteStreams).forEach((id) => store.setRemoteStream(id, null));
  Object.keys(store.remoteScreenStreams).forEach((id) => store.setRemoteScreenStream(id, null));
}
