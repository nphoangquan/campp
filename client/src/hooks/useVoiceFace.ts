import { useCallback } from 'react';
import { useServerStore } from '../stores/useServerStore';
import type { VoiceUser } from '../stores/useVoiceStore';
import { useServerAvatars, useServerNames } from './useServerNames';

/**
 * Name and picture for someone in a voice channel of `serverId`. With that server open they come
 * from its member list; in another server or in DMs, from what came with the call.
 */
export function useVoiceFace() {
  const openServer = useServerStore((s) => s.currentServer?._id);
  const members = useServerStore((s) => s.members);
  const nameOf = useServerNames();
  const avatarOf = useServerAvatars();
  return useCallback(
    (u: VoiceUser, serverId: string | null | undefined) => {
      const m = serverId === openServer ? members.find((x) => x._id === u.userId) : undefined;
      return {
        displayName: nameOf(m) || u.displayName || 'Someone',
        avatar: (m ? avatarOf(m._id, m.avatar) : u.avatar) || '',
      };
    },
    [openServer, members, nameOf, avatarOf]
  );
}
