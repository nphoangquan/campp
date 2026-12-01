import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Card } from './kit';
import { safetyApi } from '../../services/api/safety.api';
import { avatarStyle } from '../../utils/identity';

type Person = { _id: string; username: string; displayName: string; avatar?: string };

/** People you've blocked, with Unblock. Block someone from their profile. */
export default function BlockedCard() {
  const [people, setPeople] = useState<Person[] | null>(null);

  useEffect(() => {
    safetyApi
      .getBlocked()
      .then(({ blocked }) => setPeople(blocked))
      .catch(() => setPeople([]));
  }, []);

  const unblock = async (p: Person) => {
    try {
      await safetyApi.unblock(p._id);
      setPeople((list) => (list ?? []).filter((x) => x._id !== p._id));
      toast.success(`Unblocked ${p.displayName}`);
    } catch {
      toast.error("Couldn't unblock. Try again.");
    }
  };

  return (
    <Card
      title="Blocked people"
      description="They can't message you or send friend requests, and their messages are hidden for you. They aren't told."
    >
      {!people ? (
        <div className="h-12 rounded-lg bg-surface-2 animate-pulse motion-reduce:animate-none" />
      ) : people.length === 0 ? (
        <p className="text-sm text-fg-3">You haven't blocked anyone. Block someone from their profile.</p>
      ) : (
        <ul className="space-y-1">
          {people.map((p) => (
            <li
              key={p._id}
              className="flex items-center gap-3 px-2 h-12 rounded-lg hover:bg-surface-2 transition-colors"
            >
              <span
                style={avatarStyle(p._id)}
                className="w-8 h-8 rounded-full flex items-center justify-center overflow-hidden shrink-0"
              >
                {p.avatar ? (
                  <img src={p.avatar} alt="" className="w-full h-full object-cover" />
                ) : (
                  <span className="text-xs font-semibold">{p.displayName.charAt(0).toUpperCase()}</span>
                )}
              </span>
              <span className="flex-1 min-w-0">
                <span className="block text-sm text-fg font-medium truncate">{p.displayName}</span>
                <span className="block text-xs text-fg-3 truncate">@{p.username}</span>
              </span>
              <button
                type="button"
                onClick={() => unblock(p)}
                className="h-8 px-3 rounded-lg bg-surface-2 text-fg-2 hover:text-fg hover:bg-raised text-[13px] font-medium cursor-pointer transition-colors"
              >
                Unblock
              </button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
