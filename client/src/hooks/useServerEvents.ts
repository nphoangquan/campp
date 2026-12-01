import { useCallback, useEffect, useState } from 'react';
import { eventApi, eventEnd, type ServerEvent } from '../services/api/event.api';
import { getSocket } from '../services/socket/socketService';

/** A server's events, kept fresh by the `eventsChanged` socket event and a tick when one starts or ends. */
export function useServerEvents(serverId: string | undefined) {
  const [events, setEvents] = useState<ServerEvent[] | null>(null);
  const [, setTick] = useState(0);

  const reload = useCallback(() => {
    if (!serverId) return;
    eventApi
      .list(serverId)
      .then(({ events }) => setEvents(events))
      .catch(() => setEvents((e) => e ?? []));
  }, [serverId]);

  useEffect(() => {
    setEvents(null);
    reload();
    const socket = getSocket();
    const onChange = (p: { serverId: string }) => p.serverId === serverId && reload();
    socket?.on('eventsChanged', onChange);
    return () => {
      socket?.off('eventsChanged', onChange);
    };
  }, [serverId, reload]);

  // Re-render when the next event starts or ends, so "live" flips on time
  useEffect(() => {
    if (!events?.length) return;
    const now = Date.now();
    const next = Math.min(
      ...events.flatMap((e) => [new Date(e.startsAt).getTime(), eventEnd(e)]).filter((t) => t > now),
      now + 60_000
    );
    const t = setTimeout(() => setTick((n) => n + 1), Math.max(1000, next - now + 50));
    return () => clearTimeout(t);
  });

  return { events, reload };
}
