import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Compass, Search, Sparkles, Users } from '../ui/icons';
import {
  categoryLabel,
  discoveryApi,
  DISCOVERY_CATEGORIES,
  type DiscoveryCard,
} from '../../services/api/discovery.api';
import { useServerStore } from '../../stores/useServerStore';
import { getSocket } from '../../services/socket/socketService';
import { avatarStyle, initials } from '../../utils/identity';

function ServerCard({ s, onOpen }: { s: DiscoveryCard; onOpen: (id: string, joined: boolean) => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  return (
    <li className="group rounded-2xl bg-surface ring-1 ring-line overflow-hidden flex flex-col hover:ring-line-strong hover:shadow-[var(--shadow-soft)] transition-shadow">
      <div
        className="h-20 shrink-0 bg-surface-2 bg-cover bg-center"
        style={s.banner ? { backgroundImage: `url(${s.banner})` } : avatarStyle(s._id)}
        aria-hidden="true"
      />
      <div className="px-4 pb-4 -mt-7 flex flex-col flex-1">
        <span
          style={s.icon ? undefined : avatarStyle(s._id)}
          className="w-14 h-14 rounded-2xl ring-4 ring-surface overflow-hidden flex items-center justify-center text-lg font-bold shrink-0 bg-surface-2"
        >
          {s.icon ? <img src={s.icon} alt="" className="w-full h-full object-cover" /> : initials(s.name)}
        </span>
        <h3 className="mt-2 text-[15px] font-bold text-fg truncate">{s.name}</h3>
        <p className="mt-0.5 text-[13px] text-fg-3 tabular-nums flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full bg-online" aria-hidden="true" />
          {s.onlineCount} online
          <span aria-hidden="true">·</span>
          {s.memberCount} {s.memberCount === 1 ? 'member' : 'members'}
        </p>
        <p className="mt-2 text-[13px] text-fg-2 leading-relaxed line-clamp-3 flex-1">{s.description}</p>
        {!!s.reasons?.length && (
          <ul className="mt-2.5 flex flex-wrap gap-1">
            {s.reasons.map((r) => (
              <li
                key={r}
                className="h-6 px-2 rounded-md bg-surface-2 text-[11px] font-semibold text-fg-2 inline-flex items-center"
              >
                {r}
              </li>
            ))}
          </ul>
        )}
        <div className="mt-3 flex items-center gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-fg-4 truncate">
            {categoryLabel(s.category)}
            {s.tags.length ? ` · ${s.tags.slice(0, 3).join(', ')}` : ''}
          </span>
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              await onOpen(s._id, s.joined);
              setBusy(false);
            }}
            className={`ml-auto h-8 px-3.5 rounded-lg text-[13px] font-semibold cursor-pointer shrink-0 disabled:opacity-60 ${
              s.joined ? 'bg-surface-2 text-fg hover:bg-raised' : 'bg-fg text-bg hover:opacity-90'
            }`}
          >
            {busy ? 'Joining…' : s.joined ? 'Open' : 'Join'}
          </button>
        </div>
      </div>
    </li>
  );
}

/** Find servers to join: picks for you (with the reasons), then everything listed, by category or search. */
export default function DiscoverPage({ onOpenServer }: { onOpenServer: (serverId: string) => void }) {
  const addServer = useServerStore((s) => s.addServer);
  const [recommended, setRecommended] = useState<DiscoveryCard[] | null>(null);
  const [list, setList] = useState<DiscoveryCard[] | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [page, setPage] = useState(0);
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [sort, setSort] = useState<'popular' | 'new'>('popular');
  const debounce = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    discoveryApi
      .recommended()
      .then(({ servers }) => setRecommended(servers))
      .catch(() => setRecommended([]));
  }, []);

  useEffect(() => {
    let alive = true;
    setList(null);
    setPage(0);
    discoveryApi
      .browse({ q: query || undefined, category: category || undefined, sort })
      .then((r) => {
        if (!alive) return;
        setList(r.servers);
        setHasMore(r.hasMore);
      })
      .catch(() => alive && setList([]));
    return () => {
      alive = false;
    };
  }, [query, category, sort]);

  const more = async () => {
    const next = page + 1;
    try {
      const r = await discoveryApi.browse({ q: query || undefined, category: category || undefined, sort, page: next });
      setList((l) => [...(l ?? []), ...r.servers]);
      setHasMore(r.hasMore);
      setPage(next);
    } catch {
      toast.error("Couldn't load more. Try again.");
    }
  };

  const open = async (id: string, joined: boolean) => {
    if (joined) return onOpenServer(id);
    try {
      const { server } = await discoveryApi.join(id);
      addServer(server);
      getSocket()?.emit('joinServer', server._id);
      toast.success(`Welcome to ${server.name}`);
      onOpenServer(server._id);
    } catch (err) {
      toast.error(
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error || "Couldn't join. Try again."
      );
    }
  };

  const browsing = !!query || !!category;
  const grid = 'grid gap-3 grid-cols-[repeat(auto-fill,minmax(250px,1fr))]';

  return (
    <main className="flex-1 min-w-0 overflow-y-auto bg-bg">
      <div className="max-w-[1100px] mx-auto px-4 sm:px-8 py-8">
        <header className="flex flex-wrap items-end gap-4">
          <div className="min-w-0">
            <h1 className="flex items-center gap-2.5 text-[28px] font-bold tracking-[-0.02em] text-fg">
              <Compass aria-hidden="true" className="w-7 h-7 text-fg-3" />
              Discover
            </h1>
            <p className="mt-1 text-fg-3 text-[15px]">Find communities to join. Servers here chose to be listed.</p>
          </div>
          <label className="ml-auto w-full sm:w-80 flex items-center gap-2 h-11 px-3.5 rounded-xl bg-surface ring-1 ring-line focus-within:ring-line-strong cursor-text">
            <Search className="w-4 h-4 text-fg-4 shrink-0" />
            <input
              type="search"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                clearTimeout(debounce.current);
                const v = e.target.value.trim();
                debounce.current = setTimeout(() => setQuery(v), 300);
              }}
              placeholder="Search servers"
              aria-label="Search servers"
              className="flex-1 min-w-0 bg-transparent text-[15px] text-fg placeholder-fg-4 focus:outline-none focus-visible:outline-none"
            />
          </label>
        </header>

        <nav
          aria-label="Categories"
          className="mt-5 -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 [scrollbar-width:none]"
        >
          {[{ id: '', label: 'All' }, ...DISCOVERY_CATEGORIES].map((c) => (
            <button
              key={c.id}
              type="button"
              aria-pressed={category === c.id}
              onClick={() => setCategory(c.id)}
              className={`h-9 px-3.5 rounded-full text-[13px] font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                category === c.id ? 'bg-fg text-bg' : 'bg-surface text-fg-2 hover:text-fg hover:bg-surface-2'
              }`}
            >
              {c.label}
            </button>
          ))}
        </nav>

        {!browsing && (recommended === null || recommended.length > 0) && (
          <section className="mt-8">
            <h2 className="flex items-center gap-2 text-[18px] font-bold text-fg">
              <Sparkles aria-hidden="true" className="w-5 h-5 text-fg-3" /> For you
            </h2>
            <p className="text-[13px] text-fg-3 mt-0.5">From your friends, the servers you’re in, and what’s active.</p>
            {recommended === null ? (
              <div className={`mt-4 ${grid}`}>
                {[0, 1, 2].map((i) => (
                  <div key={i} className="h-64 rounded-2xl bg-surface animate-pulse motion-reduce:animate-none" />
                ))}
              </div>
            ) : (
              <ul className={`mt-4 ${grid}`}>
                {recommended.map((s) => (
                  <ServerCard key={s._id} s={s} onOpen={open} />
                ))}
              </ul>
            )}
          </section>
        )}

        <section className="mt-10">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="flex items-center gap-2 text-[18px] font-bold text-fg">
              <Users aria-hidden="true" className="w-5 h-5 text-fg-3" />
              {query ? `Results for “${query}”` : category ? categoryLabel(category) : 'All servers'}
            </h2>
            <div role="tablist" aria-label="Sort" className="ml-auto inline-flex gap-0.5 p-0.5 rounded-lg bg-surface">
              {(
                [
                  ['popular', 'Popular'],
                  ['new', 'New'],
                ] as const
              ).map(([k, l]) => (
                <button
                  key={k}
                  role="tab"
                  aria-selected={sort === k}
                  onClick={() => setSort(k)}
                  className={`h-8 px-3 rounded-md text-[13px] font-semibold cursor-pointer ${
                    sort === k ? 'bg-surface-2 text-fg' : 'text-fg-3 hover:text-fg'
                  }`}
                >
                  {l}
                </button>
              ))}
            </div>
          </div>
          {list === null ? (
            <div className={`mt-4 ${grid}`}>
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="h-64 rounded-2xl bg-surface animate-pulse motion-reduce:animate-none" />
              ))}
            </div>
          ) : list.length === 0 ? (
            <div className="mt-6 rounded-2xl bg-surface px-6 py-10 text-center">
              <p className="text-fg font-semibold">No servers here yet</p>
              <p className="mt-1 text-sm text-fg-3">
                {query
                  ? 'Try another word, or a category.'
                  : 'Server owners can list theirs in Server Settings → Overview → Discovery.'}
              </p>
            </div>
          ) : (
            <>
              <ul className={`mt-4 ${grid}`}>
                {list.map((s) => (
                  <ServerCard key={s._id} s={s} onOpen={open} />
                ))}
              </ul>
              {hasMore && (
                <div className="mt-5 text-center">
                  <button type="button" onClick={more} className="btn-secondary text-sm">
                    Show more
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </main>
  );
}
