import { useEffect, useState } from 'react';
import { formatDistanceToNowStrict } from 'date-fns';
import { toast } from 'sonner';
import { Card } from './kit';
import { Monitor } from '../ui/icons';
import apiClient from '../../services/api/client';

interface Device {
  _id: string;
  userAgent: string;
  ip: string;
  createdAt: string;
  lastUsedAt: string;
  current: boolean;
}

/** "Chrome on Windows" from a user agent; enough to recognise your own devices. */
export function describeDevice(ua: string): string {
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /OPR\//.test(ua)
      ? 'Opera'
      : /Firefox\//.test(ua)
        ? 'Firefox'
        : /Chrome\//.test(ua)
          ? 'Chrome'
          : /Safari\//.test(ua)
            ? 'Safari'
            : 'Browser';
  const os = /Windows/.test(ua)
    ? 'Windows'
    : /Android/.test(ua)
      ? 'Android'
      : /iPhone|iPad/.test(ua)
        ? 'iOS'
        : /Mac OS X/.test(ua)
          ? 'macOS'
          : /Linux/.test(ua)
            ? 'Linux'
            : 'an unknown system';
  return ua ? `${browser} on ${os}` : 'Unknown device';
}

/** Signed-in devices: see where you're logged in and sign any of them out. */
export default function DevicesCard() {
  const [devices, setDevices] = useState<Device[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    apiClient
      .get('/auth/sessions')
      .then(({ data }) => setDevices(data.sessions))
      .catch(() => setDevices([]));
  }, []);

  const signOut = async (id: string) => {
    setBusy(id);
    try {
      await apiClient.delete(`/auth/sessions/${id}`);
      setDevices((list) => (list ?? []).filter((d) => d._id !== id));
      toast.success('That device is signed out');
    } catch {
      toast.error("Couldn't sign that device out. Try again.");
    } finally {
      setBusy(null);
    }
  };

  const signOutOthers = async () => {
    setBusy('others');
    try {
      const { data } = await apiClient.delete('/auth/sessions');
      setDevices((list) => (list ?? []).filter((d) => d.current));
      toast.success(
        data.ended ? `Signed out ${data.ended} other device${data.ended === 1 ? '' : 's'}` : 'No other devices'
      );
    } catch {
      toast.error("Couldn't sign the other devices out. Try again.");
    } finally {
      setBusy(null);
    }
  };

  const others = (devices ?? []).filter((d) => !d.current).length;

  return (
    <Card
      title="Devices"
      description="Where your account is signed in. Sign out anything you don't recognise, then change your password."
    >
      {!devices ? (
        <div className="h-14 rounded-lg bg-surface-2 animate-pulse motion-reduce:animate-none" />
      ) : (
        <>
          <ul className="-mx-2 divide-y divide-line">
            {devices.map((d) => (
              <li key={d._id} className="flex items-center gap-3 px-2 py-2.5">
                <span className="w-9 h-9 rounded-lg bg-surface-2 text-fg-3 flex items-center justify-center shrink-0">
                  <Monitor className="w-[18px] h-[18px]" />
                </span>
                <span className="flex-1 min-w-0">
                  <span className="block text-sm text-fg font-medium truncate">
                    {describeDevice(d.userAgent)}
                    {d.current && (
                      <span className="ml-2 align-middle text-[11px] font-semibold text-online uppercase tracking-[0.06em]">
                        This device
                      </span>
                    )}
                  </span>
                  <span className="block text-xs text-fg-3 truncate tabular-nums">
                    {d.current
                      ? 'Active now'
                      : `Active ${formatDistanceToNowStrict(new Date(d.lastUsedAt), { addSuffix: true })}`}
                    {d.ip ? ` · ${d.ip}` : ''}
                  </span>
                </span>
                {!d.current && (
                  <button
                    type="button"
                    onClick={() => signOut(d._id)}
                    disabled={busy === d._id}
                    className="h-8 px-3 rounded-lg bg-surface-2 text-fg-2 hover:text-fg hover:bg-raised text-[13px] font-medium cursor-pointer transition-colors disabled:opacity-60 shrink-0"
                  >
                    Sign out
                  </button>
                )}
              </li>
            ))}
          </ul>
          {others > 0 && (
            <button
              type="button"
              onClick={signOutOthers}
              disabled={busy === 'others'}
              className="mt-3 h-9 px-3.5 rounded-lg bg-[var(--mention-tint)] text-mention text-[13px] font-semibold cursor-pointer disabled:opacity-60"
            >
              Sign out all other devices
            </button>
          )}
        </>
      )}
    </Card>
  );
}
