import { useEffect, useRef, useState } from 'react';
import {
  Mic,
  MicOff,
  Video,
  VideoOff,
  Monitor,
  MonitorOff,
  Headphones,
  HeadphoneOff,
  PhoneOff,
  Volume2,
  X,
  Maximize2,
  Minimize2,
} from '../ui/icons';
import { avatarStyle } from '../../utils/identity';
import { useVoiceStore } from '../../stores/useVoiceStore';
import { useServerStore } from '../../stores/useServerStore';
import { useAuthStore } from '../../stores/useAuthStore';
import {
  toggleMute,
  toggleDeafen,
  toggleCamera,
  toggleScreenShare,
  leaveVoiceChannel,
  kickVoiceUser,
  setMasterVolume,
} from '../../services/voice/webrtcService';
import UserVolumeContextMenu from './UserVolumeContextMenu';

interface VoiceCallViewProps {
  onOpenDM?: (id: string) => void;
  /** Inside the corner dock: the dock's own bar names the call, so the header is dropped. */
  compact?: boolean;
  /** Shrinks the call (to the corner dock on desktop, back to chat on phones). */
  onMinimize?: () => void;
  minimizeLabel?: string;
}

export default function VoiceCallView({
  compact = false,
  onMinimize,
  minimizeLabel = 'Back to chat',
}: VoiceCallViewProps) {
  const user = useAuthStore((s) => s.user);
  const { currentServer, members } = useServerStore();
  const {
    channelId,
    channelName,
    muted,
    deafened,
    cameraEnabled,
    screenShareEnabled,
    voiceStates,
    speakingUsers,
    localStream,
    remoteStreams,
    localScreenStream,
    remoteScreenStreams,
    masterVolume,
  } = useVoiceStore();

  const [volumePopoverOpen, setVolumePopoverOpen] = useState(false);
  const [userVolumeMenu, setUserVolumeMenu] = useState<{
    userId: string;
    displayName: string;
    x: number;
    y: number;
  } | null>(null);
  const volumePopoverRef = useRef<HTMLDivElement>(null);

  const [expandedScreenId, setExpandedScreenId] = useState<string | null>(null);

  useEffect(() => {
    if (!volumePopoverOpen) return;
    const handler = (e: MouseEvent) => {
      if (volumePopoverRef.current && !volumePopoverRef.current.contains(e.target as Node)) {
        setVolumePopoverOpen(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [volumePopoverOpen]);

  const participants = channelId ? voiceStates[channelId] || [] : [];

  const getMember = (userId: string) => members.find((m) => m._id === userId);
  const myServerMember = currentServer && user ? currentServer.members.find((m) => m.userId === user._id) : undefined;
  const canKick =
    !!user &&
    !!currentServer &&
    (currentServer.ownerId === user._id || myServerMember?.role === 'admin' || myServerMember?.role === 'moderator');

  return (
    <div className="flex-1 flex h-full bg-bg overflow-hidden">
      <div className="flex-1 flex flex-col min-w-0 relative">
        <div
          className={`h-12 px-4 items-center gap-3 bg-surface shadow-[0_1px_0_var(--line)] relative z-[1] shrink-0 ${compact ? 'hidden' : 'flex'}`}
        >
          <Volume2 className="w-[18px] h-[18px] text-fg-3 shrink-0" aria-hidden="true" />
          <span className="text-fg font-semibold text-[15px] truncate">{channelName || 'Voice channel'}</span>
          <span className="inline-flex items-center gap-1.5 h-6 px-2 rounded-md bg-surface-2 text-fg-2 text-xs font-semibold shrink-0 tabular-nums">
            <span className="w-1.5 h-1.5 rounded-full bg-online" aria-hidden="true" />
            {participants.length} in call
          </span>
          <div className="flex-1" />
          <div className="hidden sm:flex -space-x-1.5">
            {participants.slice(0, 5).map((p) => {
              const member = getMember(p.userId);
              return (
                <span
                  key={p.userId}
                  style={avatarStyle(p.userId)}
                  className="w-7 h-7 rounded-full ring-2 ring-surface flex items-center justify-center overflow-hidden"
                  title={member?.displayName || 'Member'}
                >
                  {member?.avatar ? (
                    <img src={member.avatar} alt="" className="w-full h-full object-cover" />
                  ) : (
                    <span className="text-[11px] font-semibold">
                      {(member?.displayName || '?').charAt(0).toUpperCase()}
                    </span>
                  )}
                </span>
              );
            })}
            {participants.length > 5 && (
              <span className="w-7 h-7 rounded-full ring-2 ring-surface bg-surface-2 flex items-center justify-center text-fg-2 text-[11px] font-bold">
                +{participants.length - 5}
              </span>
            )}
          </div>
          <div className="relative" ref={volumePopoverRef}>
            <button
              type="button"
              onClick={() => setVolumePopoverOpen((o) => !o)}
              aria-expanded={volumePopoverOpen}
              aria-label="Call volume"
              title="Call volume"
              className={`w-8 h-8 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${volumePopoverOpen ? 'bg-surface-2 text-fg' : 'text-fg-3 hover:text-fg hover:bg-surface-2'}`}
            >
              <Volume2 className="w-[18px] h-[18px]" />
            </button>
            {volumePopoverOpen && <VolumePopover volume={masterVolume} onChange={(v) => setMasterVolume(v)} />}
          </div>
          {onMinimize && (
            <button
              type="button"
              onClick={onMinimize}
              title={minimizeLabel}
              className="h-8 pl-2 pr-2.5 rounded-lg text-fg-2 hover:text-fg hover:bg-surface-2 inline-flex items-center gap-1.5 text-[13px] font-semibold cursor-pointer transition-colors shrink-0"
            >
              <Minimize2 className="w-4 h-4" />
              <span className="hidden sm:inline">{minimizeLabel}</span>
            </button>
          )}
        </div>

        {/* Screen shares + participants: extend screen only when total frames is ODD; when EVEN, all frames same size in one grid */}
        {compact ? (
          <div
            className="flex-1 min-h-0 px-3 pt-3 flex items-start gap-2 overflow-x-auto"
            aria-label="People in the call"
          >
            {participants.map((p) => {
              const member = getMember(p.userId);
              const speaking = speakingUsers.has(p.socketId) || speakingUsers.has(p.userId);
              const name = member?.displayName || 'Member';
              return (
                <span key={p.socketId} className="flex flex-col items-center gap-1 w-14 shrink-0" title={name}>
                  <span className="relative">
                    <span
                      style={avatarStyle(p.userId)}
                      className={`w-11 h-11 rounded-full flex items-center justify-center overflow-hidden transition-shadow ${speaking ? 'shadow-[0_0_0_2px_var(--surface),0_0_0_4px_var(--online)]' : ''}`}
                    >
                      {member?.avatar ? (
                        <img src={member.avatar} alt="" className="w-full h-full object-cover" />
                      ) : (
                        <span className="text-sm font-semibold">{name.charAt(0).toUpperCase()}</span>
                      )}
                    </span>
                    {(p.muted || p.deafened) && (
                      <span
                        role="img"
                        aria-label={p.deafened ? 'Deafened' : 'Muted'}
                        className="absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full bg-mention text-white ring-2 ring-surface flex items-center justify-center"
                      >
                        {p.deafened ? <HeadphoneOff className="w-2.5 h-2.5" /> : <MicOff className="w-2.5 h-2.5" />}
                      </span>
                    )}
                  </span>
                  <span className="text-[11px] text-fg-2 truncate max-w-full">
                    {p.userId === user?._id ? 'You' : name.split(' ').slice(-1)[0]}
                  </span>
                </span>
              );
            })}
          </div>
        ) : (
          (() => {
            const screenShares: { id: string; stream: MediaStream; label: string }[] = [];
            if (localScreenStream) {
              screenShares.push({ id: 'local', stream: localScreenStream, label: 'Your screen' });
            }
            for (const socketId of Object.keys(remoteScreenStreams)) {
              const stream = remoteScreenStreams[socketId];
              if (!stream) continue;
              const p = participants.find((x) => x.socketId === socketId);
              const member = p ? getMember(p.userId) : null;
              const label = member?.displayName ? `${member.displayName}'s screen` : 'Screen share';
              screenShares.push({ id: socketId, stream, label });
            }
            const totalFrames = screenShares.length + participants.length;
            const extendScreenShare = screenShares.length > 0 && totalFrames % 2 === 1;

            const screenShareCard = ({ id, stream, label }: { id: string; stream: MediaStream; label: string }) => (
              <div
                key={id}
                className="relative rounded-xl overflow-hidden bg-black group cursor-pointer h-full min-h-0 shadow-[var(--shadow-soft)]"
                onDoubleClick={() => setExpandedScreenId((prev) => (prev === id ? null : id))}
              >
                <ScreenShareVideo stream={stream} label={label} isRemote={id !== 'local'} />
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setExpandedScreenId((prev) => (prev === id ? null : id));
                  }}
                  className="absolute top-2 right-2 w-8 h-8 rounded-lg bg-black/55 hover:bg-black/75 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity z-10"
                  title={expandedScreenId === id ? 'Minimize' : 'Expand'}
                >
                  {expandedScreenId === id ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
                </button>
                <div className="absolute bottom-2 left-2 max-w-[calc(100%-16px)]">
                  <p className="h-6 px-2 rounded-md bg-black/55 backdrop-blur-sm text-white text-xs font-semibold truncate leading-6">
                    {label}
                  </p>
                </div>
              </div>
            );

            const expandedOverlay =
              expandedScreenId &&
              (() => {
                const item = screenShares.find((s) => s.id === expandedScreenId);
                if (!item) return null;
                return (
                  <div
                    className="fixed inset-0 z-50 bg-black/95 flex items-center justify-center"
                    onClick={() => setExpandedScreenId(null)}
                  >
                    <div className="w-full h-full flex flex-col p-4" onClick={(e) => e.stopPropagation()}>
                      <div className="flex items-center justify-between mb-2">
                        <span className="text-white font-semibold">{item.label}</span>
                        <button
                          type="button"
                          onClick={() => setExpandedScreenId(null)}
                          className="w-9 h-9 rounded-lg bg-white/10 hover:bg-white/20 text-white flex items-center justify-center"
                          title="Minimize"
                        >
                          <Minimize2 className="w-5 h-5" />
                        </button>
                      </div>
                      <div className="flex-1 min-h-0 rounded-xl overflow-hidden relative">
                        <ScreenShareVideo stream={item.stream} label={item.label} isRemote={item.id !== 'local'} />
                      </div>
                    </div>
                  </div>
                );
              })();

            const gridClassFor = (n: number) =>
              n <= 1
                ? 'grid-cols-1'
                : n <= 2
                  ? 'grid-cols-2'
                  : n <= 4
                    ? 'grid-cols-2'
                    : n <= 6
                      ? 'grid-cols-3'
                      : 'grid-cols-4';

            // EVEN total: one grid, screen shares + participants same size
            if (screenShares.length > 0 && !extendScreenShare) {
              return (
                <div className="flex-1 min-h-0 p-4 pb-24 relative flex flex-col">
                  <div className={`grid ${gridClassFor(totalFrames)} gap-3 flex-1 min-h-0 h-full auto-rows-fr`}>
                    {screenShares.map((s) => screenShareCard(s))}
                    {participants.map((p) => {
                      const isMe = p.userId === user?._id;
                      const member = getMember(p.userId);
                      const isSpeaking = speakingUsers.has(p.socketId) || speakingUsers.has(p.userId);
                      const isOwner = p.userId === currentServer?.ownerId;
                      const hasScreen = isMe ? !!screenShareEnabled : !!remoteScreenStreams[p.socketId];
                      const hasCamera = isMe ? cameraEnabled : p.camera;
                      const stream = isMe ? localStream : remoteStreams[p.socketId];
                      const screenStream = isMe ? null : remoteScreenStreams[p.socketId] || null;
                      return (
                        <ParticipantTile
                          key={p.socketId}
                          userId={p.userId}
                          displayName={member?.displayName || 'Unknown'}
                          avatar={member?.avatar || ''}
                          muted={p.muted}
                          deafened={p.deafened}
                          isSpeaking={isSpeaking}
                          isOwner={!!isOwner}
                          hasCamera={!!hasCamera && !hasScreen}
                          hasScreen={!!hasScreen}
                          stream={stream || null}
                          screenStream={screenStream}
                          isMe={isMe}
                          fillCell
                          canKick={!!canKick && !isMe && !isOwner}
                          onKick={() => {
                            if (window.confirm(`Remove ${member?.displayName || 'this person'} from the call?`)) {
                              kickVoiceUser(p.socketId);
                            }
                          }}
                          onContextMenu={(e) => {
                            if (!isMe) {
                              e.preventDefault();
                              setUserVolumeMenu({
                                userId: p.userId,
                                displayName: member?.displayName || 'Unknown',
                                x: e.clientX,
                                y: e.clientY,
                              });
                            }
                          }}
                        />
                      );
                    })}
                  </div>
                  {expandedOverlay}
                </div>
              );
            }

            // ODD total: screen share extended on top, participants below
            if (screenShares.length > 0 && extendScreenShare) {
              return (
                <div className="flex-1 flex flex-col min-h-0 p-4 pb-24 relative">
                  <div
                    className={`flex-1 min-h-0 grid gap-3 grid-rows-[1fr] ${screenShares.length === 1 ? 'grid-cols-1' : 'grid-cols-1 md:grid-cols-2'}`}
                  >
                    {screenShares.map((s) => screenShareCard(s))}
                  </div>
                  {expandedOverlay}
                  <div className="flex-1 min-h-0 pt-3 overflow-auto">
                    <ParticipantGrid
                      participants={participants}
                      localStream={localStream}
                      remoteStreams={remoteStreams}
                      remoteScreenStreams={remoteScreenStreams}
                      speakingUsers={speakingUsers}
                      currentUserId={user?._id || ''}
                      ownerId={currentServer?.ownerId || ''}
                      getMember={getMember}
                      cameraEnabled={cameraEnabled}
                      screenShareEnabled={screenShareEnabled}
                      canKick={canKick}
                      onUserContextMenu={setUserVolumeMenu}
                    />
                  </div>
                </div>
              );
            }

            // No screen share
            return (
              <div className="flex-1 min-h-0 p-4 pb-24 overflow-auto flex flex-col">
                <ParticipantGrid
                  participants={participants}
                  localStream={localStream}
                  remoteStreams={remoteStreams}
                  remoteScreenStreams={remoteScreenStreams}
                  speakingUsers={speakingUsers}
                  currentUserId={user?._id || ''}
                  ownerId={currentServer?.ownerId || ''}
                  getMember={getMember}
                  cameraEnabled={cameraEnabled}
                  screenShareEnabled={screenShareEnabled}
                  canKick={canKick}
                  onUserContextMenu={setUserVolumeMenu}
                />
              </div>
            );
          })()
        )}

        {/* Floating call controls */}
        <div
          className={
            compact
              ? 'flex justify-center px-3 pb-3 pt-1'
              : 'pointer-events-none absolute inset-x-0 bottom-4 z-10 flex justify-center px-4'
          }
        >
          <div
            role="toolbar"
            aria-label="Call controls"
            className="pop pointer-events-auto flex items-center gap-1.5 p-1.5 rounded-full"
          >
            <ControlButton
              state={muted ? 'off' : 'idle'}
              onClick={toggleMute}
              icon={muted ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
              title={muted ? 'Unmute' : 'Mute'}
            />
            <ControlButton
              state={deafened ? 'off' : 'idle'}
              onClick={toggleDeafen}
              icon={deafened ? <HeadphoneOff className="w-5 h-5" /> : <Headphones className="w-5 h-5" />}
              title={deafened ? 'Undeafen' : 'Deafen'}
            />
            <span aria-hidden="true" className="w-px h-6 bg-line mx-0.5" />
            <ControlButton
              state={cameraEnabled ? 'on' : 'idle'}
              onClick={toggleCamera}
              icon={cameraEnabled ? <Video className="w-5 h-5" /> : <VideoOff className="w-5 h-5" />}
              title={cameraEnabled ? 'Turn camera off' : 'Turn camera on'}
            />
            <ControlButton
              state={screenShareEnabled ? 'on' : 'idle'}
              onClick={toggleScreenShare}
              icon={screenShareEnabled ? <MonitorOff className="w-5 h-5" /> : <Monitor className="w-5 h-5" />}
              title={screenShareEnabled ? 'Stop sharing' : 'Share your screen'}
            />
            <button
              onClick={leaveVoiceChannel}
              aria-label="Leave call"
              title="Leave call"
              className={`ml-1 h-11 ${compact ? 'px-3.5' : 'px-5'} rounded-full bg-danger-500 text-white hover:brightness-110 active:scale-95 flex items-center justify-center gap-2 cursor-pointer transition text-sm font-semibold`}
            >
              <PhoneOff className="w-5 h-5" />
              {!compact && <span>Leave</span>}
            </button>
          </div>
        </div>
      </div>

      {userVolumeMenu && (
        <UserVolumeContextMenu
          userId={userVolumeMenu.userId}
          displayName={userVolumeMenu.displayName}
          x={userVolumeMenu.x}
          y={userVolumeMenu.y}
          onClose={() => setUserVolumeMenu(null)}
        />
      )}
    </div>
  );
}

/* ===== Volume popover (master volume) ===== */
function VolumePopover({ volume, onChange }: { volume: number; onChange: (v: number) => void }) {
  return (
    <div
      className="pop absolute right-0 top-full mt-2 z-50 w-56 p-3 rounded-xl animate-[pop-in_140ms_ease-out] motion-reduce:animate-none"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="flex items-baseline justify-between mb-2">
        <label htmlFor="call-volume" className="text-fg text-[13px] font-semibold">
          Call volume
        </label>
        <span className="text-fg-3 text-xs tabular-nums">{Math.round(volume * 100)}%</span>
      </div>
      <input
        id="call-volume"
        type="range"
        min={0}
        max={1}
        step={0.01}
        value={volume}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="w-full cursor-pointer accent-[var(--fg)]"
      />
      <p className="text-fg-3 text-xs mt-1">Everyone in the call. Right-click a person to set theirs.</p>
    </div>
  );
}

/* ===== Screen share video element ===== */
function ScreenShareVideo({
  stream,
  label,
  isRemote = false,
}: {
  stream: MediaStream;
  label: string;
  isRemote?: boolean;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const track = stream.getVideoTracks()[0];
  const trackId = track?.id ?? '';
  useEffect(() => {
    const el = videoRef.current;
    if (!el || !stream) return;
    const t = stream.getVideoTracks()[0];
    if (t) t.enabled = true;
    el.srcObject = stream;
    const play = () => el.play().catch(() => {});
    play();
    const onUnmute = () => play();
    const onLoaded = () => play();
    const onCanPlay = () => play();
    const onPlaying = () => play();
    t?.addEventListener('unmute', onUnmute);
    el.addEventListener('loadeddata', onLoaded);
    el.addEventListener('loadedmetadata', onLoaded);
    el.addEventListener('canplay', onCanPlay);
    el.addEventListener('playing', onPlaying);
    const timeouts: ReturnType<typeof setTimeout>[] = [];
    [100, 300, 600, 1000, 1500, 2000, 3000, 4000, 5000].forEach((ms) => {
      timeouts.push(setTimeout(play, ms));
    });
    return () => {
      t?.removeEventListener('unmute', onUnmute);
      el.removeEventListener('loadeddata', onLoaded);
      el.removeEventListener('loadedmetadata', onLoaded);
      el.removeEventListener('canplay', onCanPlay);
      el.removeEventListener('playing', onPlaying);
      timeouts.forEach(clearTimeout);
    };
  }, [stream, trackId]);
  const streamKey = `${stream?.id ?? ''}-${trackId}`;
  return (
    <div className="absolute inset-0 bg-black">
      <video
        key={streamKey}
        ref={videoRef}
        autoPlay
        playsInline
        muted
        className="w-full h-full object-contain"
        title={label}
      />
      {isRemote && track?.muted && (
        <span className="absolute inset-0 flex items-center justify-center text-white/70 text-sm">
          Waiting for video…
        </span>
      )}
    </div>
  );
}

/* ===== Participant Video Grid ===== */
function ParticipantGrid({
  participants,
  localStream,
  remoteStreams,
  remoteScreenStreams,
  speakingUsers,
  currentUserId,
  ownerId,
  getMember,
  cameraEnabled,
  screenShareEnabled,
  canKick,
  onUserContextMenu,
}: {
  participants: { socketId: string; userId: string; muted: boolean; deafened: boolean; camera?: boolean }[];
  localStream: MediaStream | null;
  remoteStreams: Record<string, MediaStream>;
  remoteScreenStreams: Record<string, MediaStream>;
  speakingUsers: Set<string>;
  currentUserId: string;
  ownerId: string;
  getMember: (id: string) => { _id: string; displayName: string; avatar: string; status: string } | undefined;
  cameraEnabled: boolean;
  screenShareEnabled?: boolean;
  canKick?: boolean;
  onUserContextMenu?: (data: { userId: string; displayName: string; x: number; y: number }) => void;
}) {
  const count = participants.length;
  const gridClass =
    count <= 1
      ? 'grid-cols-1'
      : count <= 2
        ? 'grid-cols-2'
        : count <= 4
          ? 'grid-cols-2'
          : count <= 6
            ? 'grid-cols-3'
            : 'grid-cols-4';

  return (
    <div
      className={`grid ${gridClass} gap-3 flex-1 min-h-0 ${count === 1 ? 'max-h-[50vh] w-full max-w-2xl mx-auto self-start' : 'h-full'} auto-rows-fr`}
    >
      {participants.map((p) => {
        const isMe = p.userId === currentUserId;
        const member = getMember(p.userId);
        const isSpeaking = speakingUsers.has(p.socketId) || speakingUsers.has(p.userId);
        const isOwner = p.userId === ownerId;
        const hasScreen = isMe ? !!screenShareEnabled : !!remoteScreenStreams[p.socketId];
        const hasCamera = isMe ? cameraEnabled : p.camera;
        const stream = isMe ? localStream : remoteStreams[p.socketId];
        const screenStream = isMe ? null : remoteScreenStreams[p.socketId] || null;

        return (
          <ParticipantTile
            key={p.socketId}
            userId={p.userId}
            displayName={member?.displayName || 'Unknown'}
            avatar={member?.avatar || ''}
            muted={p.muted}
            deafened={p.deafened}
            isSpeaking={isSpeaking}
            isOwner={isOwner}
            hasCamera={!!hasCamera && !hasScreen}
            hasScreen={!!hasScreen}
            stream={stream || null}
            screenStream={screenStream}
            isMe={isMe}
            fillCell={count >= 2}
            canKick={!!canKick && !isMe && !isOwner}
            onKick={() => {
              if (window.confirm(`Remove ${member?.displayName || 'this person'} from the call?`)) {
                kickVoiceUser(p.socketId);
              }
            }}
            onContextMenu={
              onUserContextMenu && !isMe
                ? (e) => {
                    e.preventDefault();
                    onUserContextMenu({
                      userId: p.userId,
                      displayName: member?.displayName || 'Unknown',
                      x: e.clientX,
                      y: e.clientY,
                    });
                  }
                : undefined
            }
          />
        );
      })}
    </div>
  );
}

/* ===== Single Participant Tile ===== */
function ParticipantTile({
  userId,
  displayName,
  avatar,
  muted,
  deafened,
  isSpeaking,
  isOwner,
  hasCamera,
  hasScreen,
  stream,
  isMe,
  fillCell,
  canKick,
  onKick,
  onContextMenu,
}: {
  userId: string;
  displayName: string;
  avatar: string;
  muted: boolean;
  deafened: boolean;
  isSpeaking: boolean;
  isOwner: boolean;
  hasCamera: boolean;
  hasScreen?: boolean;
  stream: MediaStream | null;
  screenStream?: MediaStream | null;
  isMe: boolean;
  fillCell?: boolean;
  canKick?: boolean;
  onKick?: () => void;
  onContextMenu?: (e: React.MouseEvent) => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    if (videoRef.current && stream && hasCamera) {
      videoRef.current.srcObject = stream;
    }
  }, [stream, hasCamera]);

  // Show camera video in tile; when user is sharing screen, show avatar in tile (screen is in the big area above) so avatar is never missing
  const showVideoInTile = hasCamera && stream && !hasScreen;

  return (
    <div
      className={`group relative rounded-xl overflow-hidden min-h-0 transition-shadow duration-200 ${showVideoInTile ? 'bg-black' : 'bg-surface'} ${fillCell ? 'h-full w-full' : 'aspect-video'} ${
        isSpeaking ? 'shadow-[0_0_0_2px_var(--online),var(--shadow-soft)]' : 'shadow-[var(--shadow-soft)]'
      }`}
      onContextMenu={onContextMenu}
    >
      {showVideoInTile ? (
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted={isMe}
          className="w-full h-full object-cover absolute inset-0"
        />
      ) : (
        <div className="w-full h-full flex items-center justify-center">
          <span
            style={avatarStyle(userId)}
            className={`rounded-full flex items-center justify-center overflow-hidden transition-all duration-200 ${isSpeaking ? 'w-20 h-20 shadow-[0_0_0_4px_color-mix(in_oklab,var(--online)_30%,transparent)]' : 'w-16 h-16'}`}
          >
            {avatar ? (
              <img src={avatar} alt="" className="w-full h-full object-cover" />
            ) : (
              <span className="text-xl font-bold">{displayName.charAt(0).toUpperCase()}</span>
            )}
          </span>
        </div>
      )}

      <div className="absolute bottom-2 left-2 flex items-center gap-1 max-w-[calc(100%-16px)]">
        <span
          className={`h-6 px-2 rounded-md text-xs font-semibold truncate leading-6 ${showVideoInTile ? 'bg-black/55 text-white backdrop-blur-sm' : 'bg-surface-2 text-fg'}`}
        >
          {displayName}
          {isMe ? ' (you)' : ''}
        </span>
        {isOwner && (
          <span
            className={`h-6 px-1.5 rounded-md text-[11px] font-bold uppercase tracking-[0.06em] leading-6 shrink-0 ${showVideoInTile ? 'bg-black/55 text-white' : 'bg-surface-2 text-fg-3'}`}
          >
            Host
          </span>
        )}
      </div>

      {(muted || deafened) && (
        <div className="absolute top-2 right-2 flex gap-1">
          {muted && (
            <span
              role="img"
              aria-label="Muted"
              className="w-7 h-7 rounded-full bg-mention text-white flex items-center justify-center"
            >
              <MicOff className="w-3.5 h-3.5" />
            </span>
          )}
          {deafened && (
            <span
              role="img"
              aria-label="Deafened"
              className="w-7 h-7 rounded-full bg-mention text-white flex items-center justify-center"
            >
              <HeadphoneOff className="w-3.5 h-3.5" />
            </span>
          )}
        </div>
      )}

      {canKick && onKick && (
        <button
          type="button"
          onClick={onKick}
          aria-label={`Remove ${displayName} from the call`}
          title="Remove from call"
          className="absolute top-2 left-2 h-7 pl-1.5 pr-2 rounded-full bg-black/55 hover:bg-mention text-white text-xs font-semibold flex items-center gap-1 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition"
        >
          <X className="w-3.5 h-3.5" /> Remove
        </button>
      )}
    </div>
  );
}

/* ===== Control Button ===== */
function ControlButton({
  state,
  onClick,
  icon,
  title,
  disabled,
}: {
  state: 'idle' | 'on' | 'off';
  onClick: () => void;
  icon: React.ReactNode;
  title: string;
  disabled?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      aria-label={title}
      aria-pressed={state !== 'idle'}
      title={title}
      className={`w-11 h-11 rounded-full flex items-center justify-center cursor-pointer transition active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed ${
        state === 'off'
          ? 'bg-[var(--mention-tint)] text-mention'
          : state === 'on'
            ? 'bg-fg text-bg'
            : 'bg-surface-2 text-fg hover:bg-raised'
      }`}
    >
      {icon}
    </button>
  );
}
