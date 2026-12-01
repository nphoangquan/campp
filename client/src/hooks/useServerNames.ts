import { useCallback, useMemo } from 'react';
import { useServerStore } from '../stores/useServerStore';

type Named = { _id: string; displayName?: string; username?: string } | null | undefined;

/**
 * Name to show for someone in the open server: their nickname there if they set one, otherwise
 * their display name. Outside a server (DMs) the member list is empty, so display names show.
 */
export function useServerNames() {
  const members = useServerStore((s) => s.members);
  const nicknames = useMemo(
    () => new Map(members.filter((m) => m.nickname).map((m) => [m._id, m.nickname as string])),
    [members]
  );
  return useCallback(
    (u: Named) => (u ? nicknames.get(String(u._id)) || u.displayName || u.username || '' : ''),
    [nicknames]
  );
}

/** The picture to show for someone in the open server: their server picture, else their own. */
export function useServerAvatars() {
  const members = useServerStore((s) => s.members);
  const pictures = useMemo(
    () => new Map(members.filter((m) => m.serverAvatar).map((m) => [m._id, m.serverAvatar as string])),
    [members]
  );
  return useCallback(
    (id: string | undefined, fallback?: string) => (id ? pictures.get(String(id)) : undefined) || fallback || '',
    [pictures]
  );
}
