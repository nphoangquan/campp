import { useEffect } from 'react';
import { Eye, X } from '../ui/icons';
import { useViewAsStore } from '../../stores/useViewAsStore';
import { useServerStore } from '../../stores/useServerStore';
import { OPEN_SERVER_SETTINGS_EVENT } from './ChannelSidebar';

/** A strip on top while previewing the server as a role; leaving the server ends the preview. */
export default function ViewAsBanner() {
  const active = useViewAsStore((s) => s.active);
  const serverId = useServerStore((s) => s.currentServer?._id);
  useEffect(() => {
    if (active && serverId !== active.serverId) useViewAsStore.getState().stop();
  }, [active, serverId]);
  if (!active) return null;
  const stop = () => {
    useViewAsStore.getState().stop();
    window.dispatchEvent(
      new CustomEvent(OPEN_SERVER_SETTINGS_EVENT, { detail: { serverId: active.serverId, page: 'roles' } })
    );
  };
  return (
    <div
      role="status"
      className="fixed top-2 left-1/2 -translate-x-1/2 z-[105] pop rounded-full pl-3 pr-1 h-10 flex items-center gap-2 text-sm text-fg max-w-[94vw]"
    >
      <Eye className="w-4 h-4 text-fg-3 shrink-0" />
      <span className="truncate">
        Previewing as{' '}
        <span className="font-semibold" style={{ color: active.color }}>
          @{active.roleName}
        </span>
        <span className="text-fg-3 hidden lg:inline"> · channels and posting as this role sees them</span>
      </span>
      <button
        type="button"
        onClick={stop}
        className="h-8 px-3 rounded-full bg-fg text-bg text-[13px] font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0"
      >
        <X className="w-3.5 h-3.5" /> Stop
      </button>
    </div>
  );
}
