import { useState, useEffect, useRef } from 'react';
import { User as UserIcon, Smile, Lock, ImagePlus, Bell, Shield, Volume2 } from '../ui/icons';
import {
  SettingsShell,
  NavSection,
  NavItem,
  Page,
  Card,
  Field,
  Switch,
  SettingRow,
  Swatch,
  SaveBar,
  Tile,
  labelCls,
} from '../settings/kit';
import { avatarStyle, identityColor, nameStyle } from '../../utils/identity';
import { useAuthStore } from '../../stores/useAuthStore';
import { useServerStore } from '../../stores/useServerStore';
import { useNotifications, setDesktopNotificationsEnabled } from '../../hooks/useNotifications';
import { userApi } from '../../services/api/user.api';
import { messageApi } from '../../services/api/message.api';
import { authApi } from '../../services/api/auth.api';
import { disablePush, enablePush, getPushState, type PushState } from '../../services/push';
import { toast } from 'sonner';
import BlockedCard from '../settings/BlockedCard';
import DevicesCard from '../settings/DevicesCard';
import TwoFactorCard from '../settings/TwoFactorCard';
import ReadAloudCard from '../settings/ReadAloudCard';
import type { User, FriendRequestLevel } from '../../types';

type Page = 'my-account' | 'profile' | 'notifications' | 'privacy' | 'accessibility';

interface Props {
  onClose: () => void;
}

export default function UserSettings({ onClose }: Props) {
  const user = useAuthStore((s) => s.user);
  const setUser = useAuthStore((s) => s.setUser);
  const [page, setPage] = useState<Page>('my-account');

  if (!user) return null;

  const item = (key: Page, label: string, icon: React.ReactNode) => (
    <NavItem icon={icon} label={label} active={page === key} onClick={() => setPage(key)} />
  );

  return (
    <SettingsShell
      badge={
        <Tile src={user.avatar} letter={user.displayName.charAt(0).toUpperCase()} style={avatarStyle(user._id)} round />
      }
      title={user.displayName}
      caption="User settings"
      onClose={onClose}
      nav={
        <>
          <NavSection title="Account">
            {item('my-account', 'My account', <UserIcon className="w-4 h-4" />)}
            {item('profile', 'Profile', <Smile className="w-4 h-4" />)}
          </NavSection>
          <NavSection title="App">
            {item('notifications', 'Notifications', <Bell className="w-4 h-4" />)}
            {item('privacy', 'Privacy', <Shield className="w-4 h-4" />)}
            {item('accessibility', 'Accessibility', <Volume2 className="w-4 h-4" />)}
          </NavSection>
        </>
      }
    >
      {page === 'my-account' ? (
        <MyAccountPage user={user} onUpdate={setUser} />
      ) : page === 'profile' ? (
        <ProfilePage user={user} onUpdate={setUser} />
      ) : page === 'notifications' ? (
        <NotificationsPage user={user} onUpdate={setUser} />
      ) : page === 'accessibility' ? (
        <Page title="Accessibility" description="Make Camp easier to listen to.">
          <ReadAloudCard />
        </Page>
      ) : (
        <PrivacyPage user={user} onUpdate={setUser} />
      )}
    </SettingsShell>
  );
}

function MyAccountPage({ user, onUpdate }: { user: User; onUpdate: (u: User) => void }) {
  const updateMemberProfile = useServerStore((s) => s.updateMemberProfile);
  const [username, setUsername] = useState(user.username);
  const [displayName, setDisplayName] = useState(user.displayName);
  const [avatar, setAvatar] = useState(user.avatar || '');
  const [saving, setSaving] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const avatarInputRef = useRef<HTMLInputElement>(null);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);

  useEffect(() => {
    setUsername(user.username);
    setDisplayName(user.displayName);
    setAvatar(user.avatar || '');
  }, [user]);

  const hasProfileChanges =
    username !== user.username || displayName !== user.displayName || avatar !== (user.avatar || '');

  const handleSaveProfile = async () => {
    if (!hasProfileChanges) return;
    setSaving(true);
    try {
      const payload: { username?: string; displayName?: string; avatar?: string } = {};
      if (username !== user.username) payload.username = username;
      if (displayName !== user.displayName) payload.displayName = displayName;
      if (avatar !== (user.avatar || '')) payload.avatar = avatar;
      const { user: updated } = await userApi.updateProfile(payload);
      onUpdate(updated);
      updateMemberProfile(updated._id, { avatar: updated.avatar, displayName: updated.displayName });
      toast.success('Profile updated');
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : (err as { response?: { data?: { error?: string } } })?.response?.data?.error ||
            "Couldn't save that. Try again.";
      toast.error(msg);
    } finally {
      setSaving(false);
    }
  };

  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    const files = fileList ? Array.from(fileList) : [];
    e.target.value = '';
    if (!files.length) return;
    setUploadingAvatar(true);
    try {
      const { attachments } = await messageApi.uploadFiles(files);
      const img = attachments.find((a) => a.type === 'image');
      if (img) {
        setAvatar(img.url);
      } else {
        toast.error("That file isn't an image. Pick a PNG, JPG or GIF.");
      }
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : (err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Upload failed';
      toast.error(msg);
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handleChangePassword = async () => {
    if (newPassword.length < 8) {
      toast.error('Password must be at least 8 characters');
      return;
    }
    if (newPassword !== confirmPassword) {
      toast.error('Passwords do not match');
      return;
    }
    setSavingPassword(true);
    try {
      await userApi.updatePassword({ currentPassword, newPassword });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      toast.success('Password updated');
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : (err as { response?: { data?: { error?: string } } })?.response?.data?.error ||
            "Couldn't update your password. Check the current one.";
      toast.error(msg);
    } finally {
      setSavingPassword(false);
    }
  };

  const resetProfile = () => {
    setUsername(user.username);
    setDisplayName(user.displayName);
    setAvatar(user.avatar || '');
  };

  return (
    <>
      <Page title="My account" description="Your name, handle and picture, plus how you sign in.">
        <Card title="Identity" description="How you appear to everyone in servers and DMs.">
          <div className="flex items-center gap-4 mb-5">
            <Tile
              src={avatar}
              letter={(displayName || '?').charAt(0).toUpperCase()}
              style={avatarStyle(user._id)}
              size={72}
              round
            />
            <div className="flex flex-wrap gap-2">
              <input
                ref={avatarInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={handleAvatarUpload}
              />
              <button
                onClick={() => avatarInputRef.current?.click()}
                disabled={uploadingAvatar}
                className="btn-primary text-sm h-9 py-0 inline-flex items-center gap-1.5"
              >
                <ImagePlus className="w-4 h-4" />
                {uploadingAvatar ? 'Uploading…' : 'Change avatar'}
              </button>
              {avatar && (
                <button onClick={() => setAvatar('')} className="btn-secondary text-sm h-9 py-0">
                  Remove
                </button>
              )}
            </div>
          </div>
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Display name" htmlFor="us-display">
              <input
                id="us-display"
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="input"
                placeholder="Minh Ánh"
              />
            </Field>
            <Field label="Username" htmlFor="us-username" hint="Friends add you with this.">
              <input
                id="us-username"
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="input"
                placeholder="minhanh.ng"
              />
            </Field>
          </div>
        </Card>

        <Card
          title={
            <span className="inline-flex items-center gap-2">
              <Lock className="w-4 h-4 text-fg-3" />
              Password
            </span>
          }
          description="Use at least 8 characters. You stay signed in on this device."
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleChangePassword();
            }}
            className="space-y-4"
          >
            <Field label="Current password" htmlFor="us-cur">
              <input
                id="us-cur"
                type="password"
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="input sm:max-w-[calc(50%-8px)]"
              />
            </Field>
            <div className="grid sm:grid-cols-2 gap-4">
              <Field label="New password" htmlFor="us-new">
                <input
                  id="us-new"
                  type="password"
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="input"
                />
              </Field>
              <Field
                label="Confirm new password"
                htmlFor="us-confirm"
                hint={
                  confirmPassword && newPassword !== confirmPassword ? (
                    <span className="text-mention">Doesn't match yet</span>
                  ) : undefined
                }
              >
                <input
                  id="us-confirm"
                  type="password"
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="input"
                />
              </Field>
            </div>
            <button
              type="submit"
              disabled={savingPassword || !currentPassword || !newPassword || !confirmPassword}
              className="btn-primary text-sm h-9 py-0 disabled:opacity-40"
            >
              {savingPassword ? 'Updating…' : 'Update password'}
            </button>
          </form>
        </Card>

        <TwoFactorCard />

        <DevicesCard />

        <DeleteAccountSection />
      </Page>
      <SaveBar visible={hasProfileChanges} saving={saving} onSave={handleSaveProfile} onReset={resetProfile} />
    </>
  );
}

function DeleteAccountSection() {
  const logout = useAuthStore((s) => s.logout);
  const [step, setStep] = useState<'idle' | 'confirm' | 'otp'>('idle');
  const [otpCode, setOtpCode] = useState('');
  const [loading, setLoading] = useState(false);

  const handleRequestDelete = async () => {
    setLoading(true);
    try {
      await authApi.requestDeleteAccount();
      toast.success('Verification code sent to your email');
      setStep('otp');
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Failed to send code';
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (otpCode.length !== 6) {
      toast.error('Enter all 6 digits of the code.');
      return;
    }
    setLoading(true);
    try {
      await authApi.confirmDeleteAccount(otpCode);
      toast.success('Account deleted');
      logout();
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Failed to delete account';
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <Card
      danger
      title="Delete account"
      description="Removes your account, your messages and your place in every server. This can't be undone."
    >
      {step === 'idle' && (
        <button
          onClick={() => setStep('confirm')}
          className="h-9 px-4 rounded-lg text-sm font-semibold bg-[var(--mention-tint)] text-mention hover:brightness-95 cursor-pointer transition"
        >
          Delete account
        </button>
      )}

      {step === 'confirm' && (
        <div className="rounded-lg bg-[var(--mention-tint)] p-4">
          <p className="text-fg-2 text-sm mb-3">We'll email you a 6-digit code to confirm it's really you.</p>
          <div className="flex gap-2">
            <button onClick={handleRequestDelete} disabled={loading} className="btn-danger text-sm h-9 py-0">
              {loading ? 'Sending code…' : 'Send verification code'}
            </button>
            <button
              onClick={() => setStep('idle')}
              className="h-9 px-3 rounded-lg text-sm font-medium text-fg-2 hover:text-fg hover:bg-surface cursor-pointer transition-colors"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {step === 'otp' && (
        <div className="rounded-lg bg-[var(--mention-tint)] p-4">
          <p className="text-fg-2 text-sm mb-3">Enter the 6-digit code we sent to your email.</p>
          <input
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            aria-label="Verification code"
            maxLength={6}
            value={otpCode}
            onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
            className="input max-w-[180px] text-center text-lg font-semibold tracking-[0.3em] tabular-nums mb-3 bg-surface"
            placeholder="000000"
          />
          <div className="flex gap-2">
            <button
              onClick={handleConfirmDelete}
              disabled={loading || otpCode.length !== 6}
              className="btn-danger text-sm h-9 py-0 disabled:opacity-50"
            >
              {loading ? 'Deleting…' : 'Delete my account'}
            </button>
            <button
              onClick={() => {
                setStep('idle');
                setOtpCode('');
              }}
              className="h-9 px-3 rounded-lg text-sm font-medium text-fg-2 hover:text-fg hover:bg-surface cursor-pointer transition-colors"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </Card>
  );
}

const PROFILE_BANNER_COLORS = [
  '#121314',
  '#34373b',
  '#5f646a',
  '#c6d0da',
  '#0b6f63',
  '#3fd1bf',
  '#5a6512',
  '#b9c25a',
  '#6a35c9',
  '#a98bff',
  '#a01db3',
  '#e47af0',
  '#a3245f',
  '#f07aa8',
  '#8a4b1f',
  '#e4ae39',
];

function ProfilePage({ user, onUpdate }: { user: User; onUpdate: (u: User) => void }) {
  const updateMemberProfile = useServerStore((s) => s.updateMemberProfile);
  const [activityStatus, setActivityStatus] = useState(user.activityStatus || '');
  const [banner, setBanner] = useState(user.banner || '');
  const [saving, setSaving] = useState(false);
  const [uploadingBanner, setUploadingBanner] = useState(false);
  const bannerInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setActivityStatus(user.activityStatus || '');
    setBanner(user.banner || '');
  }, [user]);

  const hasChanges = activityStatus !== (user.activityStatus || '') || banner !== (user.banner || '');

  const handleSave = async () => {
    if (!hasChanges) return;
    setSaving(true);
    try {
      const payload: { activityStatus?: string; banner?: string } = {};
      if (activityStatus !== (user.activityStatus || '')) payload.activityStatus = activityStatus;
      if (banner !== (user.banner || '')) payload.banner = banner;
      const { user: updated } = await userApi.updateProfile(payload);
      onUpdate(updated);
      updateMemberProfile(updated._id, { activityStatus: updated.activityStatus, banner: updated.banner });
      toast.success('Profile updated');
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : (err as { response?: { data?: { error?: string } } })?.response?.data?.error ||
            "Couldn't save that. Try again.";
      toast.error(msg);
    } finally {
      setSaving(false);
    }
  };

  const handleBannerUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    const files = fileList ? Array.from(fileList) : [];
    e.target.value = '';
    if (!files.length) return;
    setUploadingBanner(true);
    try {
      const { attachments } = await messageApi.uploadFiles(files);
      const img = attachments.find((a) => a.type === 'image');
      if (img) {
        setBanner(img.url);
      } else {
        toast.error("That file isn't an image. Pick a PNG, JPG or GIF.");
      }
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : (err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Upload failed';
      toast.error(msg);
    } finally {
      setUploadingBanner(false);
    }
  };

  const isImage = banner.startsWith('http') || banner.startsWith('data:');
  const previewBanner: React.CSSProperties = isImage
    ? { backgroundImage: `url(${banner})`, backgroundSize: 'cover', backgroundPosition: 'center' }
    : banner
      ? { backgroundColor: banner }
      : {
          background: `linear-gradient(135deg, color-mix(in oklab, ${identityColor(user._id)} 72%, var(--surface)), color-mix(in oklab, ${identityColor(user._id)} 46%, var(--surface)))`,
        };

  return (
    <>
      <Page title="Profile" description="What people see when they open your profile card." wide>
        <div className="grid lg:grid-cols-[minmax(0,1fr)_300px] gap-4 items-start">
          <div className="space-y-4 min-w-0">
            <Card
              title="Banner"
              description="A colour or an image across the top of your card. Leave it empty to use your name colour."
            >
              <div className="grid grid-cols-8 gap-2 w-fit mb-4">
                {PROFILE_BANNER_COLORS.map((c) => (
                  <Swatch key={c} color={c} selected={banner === c} onClick={() => setBanner(c)} />
                ))}
              </div>
              <div className="flex flex-wrap gap-2 items-center">
                <input
                  ref={bannerInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={handleBannerUpload}
                />
                <button
                  onClick={() => bannerInputRef.current?.click()}
                  disabled={uploadingBanner}
                  className="btn-secondary text-sm h-9 py-0 inline-flex items-center gap-1.5"
                >
                  <ImagePlus className="w-4 h-4" />
                  {uploadingBanner ? 'Uploading…' : 'Upload image'}
                </button>
                {banner && (
                  <button
                    onClick={() => setBanner('')}
                    className="h-9 px-3 rounded-lg text-sm font-medium text-fg-3 hover:text-mention hover:bg-surface-2 cursor-pointer transition-colors"
                  >
                    Use name colour
                  </button>
                )}
              </div>
            </Card>

            <Card title="Custom status" description="A short line under your name. Clear it any time.">
              <Field label="Status" htmlFor="us-status" counter={`${activityStatus.length}/128`}>
                <input
                  id="us-status"
                  type="text"
                  value={activityStatus}
                  onChange={(e) => setActivityStatus(e.target.value.slice(0, 128))}
                  className="input"
                  placeholder="Đang ôn thi, rep chậm nha"
                  maxLength={128}
                />
              </Field>
            </Card>
          </div>

          <div className="lg:sticky lg:top-8">
            <p className={labelCls}>Preview</p>
            <div className="bg-surface rounded-lg overflow-hidden shadow-[var(--shadow-soft)]">
              <div className="h-16" style={previewBanner} />
              <div className="px-4 -mt-8">
                <span className="inline-block rounded-full ring-4 ring-surface">
                  <Tile
                    src={user.avatar}
                    letter={user.displayName.charAt(0).toUpperCase()}
                    style={avatarStyle(user._id)}
                    size={64}
                    round
                  />
                </span>
              </div>
              <div className="px-4 pt-2 pb-4">
                <p style={nameStyle(user._id)} className="font-bold text-base leading-tight">
                  {user.displayName}
                </p>
                <p className="text-fg-3 text-[13px]">@{user.username}</p>
                {activityStatus && (
                  <p className="mt-3 text-fg-2 text-[13px] bg-surface-2 rounded-md px-3 py-2 break-words">
                    {activityStatus}
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>
      </Page>
      <SaveBar
        visible={hasChanges}
        saving={saving}
        onSave={handleSave}
        onReset={() => {
          setActivityStatus(user.activityStatus || '');
          setBanner(user.banner || '');
        }}
      />
    </>
  );
}

function PrivacyPage({ user, onUpdate }: { user: User; onUpdate: (u: User) => void }) {
  const allowDMs = user.allowDMs ?? true;
  const allowFriendRequests = user.allowFriendRequests ?? 'everyone';
  const [saving, setSaving] = useState(false);

  const handleSave = async (updates: {
    allowDMs?: boolean;
    allowFriendRequests?: 'everyone' | 'friends_of_friends' | 'none';
  }) => {
    setSaving(true);
    try {
      const { allowDMs: ad, allowFriendRequests: afr } = await userApi.updatePrivacySettings(updates);
      onUpdate({ ...user, allowDMs: ad, allowFriendRequests: afr as FriendRequestLevel });
      toast.success('Privacy settings updated');
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error ||
        "Couldn't save that. Try again.";
      toast.error(msg);
    } finally {
      setSaving(false);
    }
  };

  const OPTIONS = [
    { value: 'everyone', label: 'Everyone', desc: 'Anyone who knows your username.' },
    { value: 'friends_of_friends', label: 'Friends of friends', desc: 'Only people you share a friend with.' },
    { value: 'none', label: 'No one', desc: 'Turn off incoming requests.' },
  ] as const;

  return (
    <Page title="Privacy" description="Decide who can reach you directly.">
      <Card>
        <SettingRow
          title="Direct messages from server members"
          description="When off, only friends can start a DM with you."
          control={
            <Switch
              checked={allowDMs}
              disabled={saving}
              onChange={(v) => handleSave({ allowDMs: v })}
              label="Allow direct messages from server members"
            />
          }
        />
      </Card>

      <Card title="Friend requests" description="Who can send you a friend request.">
        <div role="radiogroup" aria-label="Who can send you friend requests" className="space-y-1">
          {OPTIONS.map((opt) => {
            const on = allowFriendRequests === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => !on && handleSave({ allowFriendRequests: opt.value })}
                disabled={saving}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-left cursor-pointer transition-colors ${on ? 'bg-surface-2' : 'hover:bg-surface-2'}`}
              >
                <span
                  className={`w-[18px] h-[18px] rounded-full shrink-0 flex items-center justify-center transition-colors ${on ? 'bg-fg' : 'bg-line-strong'}`}
                >
                  {on && <span className="w-2 h-2 rounded-full bg-bg" />}
                </span>
                <span className="min-w-0">
                  <span className={`block text-sm ${on ? 'text-fg font-semibold' : 'text-fg-2 font-medium'}`}>
                    {opt.label}
                  </span>
                  <span className="block text-[13px] text-fg-3">{opt.desc}</span>
                </span>
              </button>
            );
          })}
        </div>
      </Card>
      <BlockedCard />
    </Page>
  );
}

function NotificationsPage({ user, onUpdate }: { user: User; onUpdate: (u: User) => void }) {
  const { requestPermission, disableNotifications } = useNotifications();
  const servers = useServerStore((s) => s.servers);

  useEffect(() => {
    if (user.desktopNotifications === false) {
      setDesktopNotificationsEnabled(false);
    }
  }, [user.desktopNotifications]);
  const mutedIds = user.mutedServers ?? [];
  const mutedServers = servers.filter((s) => mutedIds.includes(s._id));
  const [savingNotif, setSavingNotif] = useState(false);
  const [savingSound, setSavingSound] = useState(false);

  const desktopEnabled = user.desktopNotifications ?? true;
  const notificationSound = user.notificationSound ?? true;
  const isActive =
    typeof window !== 'undefined' && 'Notification' in window
      ? Notification.permission === 'granted' && desktopEnabled
      : false;
  const isDenied =
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission === 'denied' : false;

  const handleToggleMute = async (serverId: string) => {
    try {
      const { mutedServers: next } = await userApi.toggleMuteServer(serverId);
      onUpdate({ ...user, mutedServers: next });
      toast.success(next.includes(serverId) ? 'Server muted' : 'Server unmuted');
    } catch {
      toast.error("Couldn't save that. Try again.");
    }
  };

  const handleEnableNotifications = async () => {
    const ok = await requestPermission();
    if (!ok) {
      toast.error('Could not enable notifications');
      return;
    }
    setSavingNotif(true);
    try {
      await userApi.updateNotificationSettings({ desktopNotifications: true });
      setDesktopNotificationsEnabled(true);
      onUpdate({ ...user, desktopNotifications: true });
      toast.success('Notifications enabled');
    } catch {
      toast.error("Couldn't save that. Try again.");
    } finally {
      setSavingNotif(false);
    }
  };

  const handleDisableNotifications = async () => {
    setSavingNotif(true);
    try {
      await userApi.updateNotificationSettings({ desktopNotifications: false });
      setDesktopNotificationsEnabled(false);
      disableNotifications();
      onUpdate({ ...user, desktopNotifications: false });
      toast.success('Notifications disabled');
    } catch {
      toast.error("Couldn't save that. Try again.");
    } finally {
      setSavingNotif(false);
    }
  };

  const handleSetNotificationSound = async (value: boolean) => {
    if (notificationSound === value) return;
    setSavingSound(true);
    try {
      await userApi.updateNotificationSettings({ notificationSound: value });
      onUpdate({ ...user, notificationSound: value });
      toast.success(value ? 'Notification sound enabled' : 'Notification sound disabled');
    } catch {
      toast.error("Couldn't save that. Try again.");
    } finally {
      setSavingSound(false);
    }
  };

  return (
    <Page title="Notifications" description="How Camp tells you about @mentions and @everyone.">
      <Card>
        <div className="divide-y divide-line">
          <SettingRow
            title="Notification sound"
            description="Play a sound for a mention while Camp is open."
            control={
              <Switch
                checked={notificationSound}
                disabled={savingSound}
                onChange={handleSetNotificationSound}
                label="Notification sound"
              />
            }
          />
          <SettingRow
            title="Desktop notifications"
            description={
              isDenied
                ? 'Your browser is blocking notifications. Allow them for this site in the browser, then come back.'
                : 'Show a system notification for mentions, even when Camp is in the background.'
            }
            control={
              <Switch
                checked={isActive}
                disabled={savingNotif || isDenied}
                onChange={(v) => (v ? handleEnableNotifications() : handleDisableNotifications())}
                label="Desktop notifications"
              />
            }
          />
          <PushRow />
        </div>
      </Card>

      <Card
        title="Muted servers"
        description="Muted servers never notify you, not even for @everyone. Mute one from its server menu."
      >
        {mutedServers.length === 0 ? (
          <p className="text-fg-3 text-sm">Nothing muted. Every server can reach you.</p>
        ) : (
          <ul className="space-y-1">
            {mutedServers.map((s) => (
              <li
                key={s._id}
                className="flex items-center justify-between gap-3 px-2 h-12 rounded-lg hover:bg-surface-2 transition-colors"
              >
                <span className="flex items-center gap-3 min-w-0">
                  <Tile
                    src={s.icon}
                    letter={s.name.charAt(0).toUpperCase()}
                    style={{ background: 'var(--surface-2)', color: 'var(--fg)' }}
                    size={32}
                  />
                  <span className="text-fg text-sm font-medium truncate">{s.name}</span>
                </span>
                <button
                  onClick={() => handleToggleMute(s._id)}
                  className="h-8 px-3 rounded-lg bg-surface-2 text-fg-2 hover:text-fg hover:bg-raised text-[13px] font-medium cursor-pointer transition-colors"
                >
                  Unmute
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </Page>
  );
}

/** Push on this device: mentions and DMs reach you with Camp closed. */
function PushRow() {
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    getPushState()
      .then(setState)
      .catch(() => setState('unavailable'));
  }, []);
  if (state === null || state === 'unsupported') return null;

  const toggle = async (on: boolean) => {
    setBusy(true);
    try {
      if (on) {
        const next = await enablePush();
        setState(next);
        if (next === 'on') toast.success('Push notifications are on for this device');
        else if (next === 'denied') toast.error('Your browser is blocking notifications for Camp.');
      } else {
        await disablePush();
        setState('off');
        toast.success('Push notifications are off for this device');
      }
    } catch {
      toast.error("Couldn't change push notifications. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <SettingRow
      title="Push notifications on this device"
      description={
        state === 'unavailable'
          ? "This Camp server hasn't set up push notifications yet."
          : state === 'denied'
            ? 'Your browser is blocking notifications. Allow them for this site in the browser, then come back.'
            : 'Get mentions and direct messages even when Camp is closed.'
      }
      control={
        <Switch
          checked={state === 'on'}
          disabled={busy || state === 'unavailable' || state === 'denied'}
          onChange={toggle}
          label="Push notifications on this device"
        />
      }
    />
  );
}
