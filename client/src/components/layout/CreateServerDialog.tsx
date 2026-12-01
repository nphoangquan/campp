import { useEffect, useMemo, useState, type ComponentType } from 'react';
import { usePicturePicker } from '../ui/PicturePicker';
import { toolsApi, type TemplateInfo } from '../../services/api/community.api';
import { TemplateOutline } from '../settings/TemplatePage';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import {
  BookOpen,
  Briefcase,
  Calendar,
  ChevronLeft,
  Clock,
  Code,
  Eye,
  Gamepad,
  GraduationCap,
  HandWaving,
  Hash,
  Heart,
  HelpCircle,
  Image,
  ImagePlus,
  Lock,
  MapPin,
  Megaphone,
  Music,
  Paintbrush,
  Poll,
  Shield,
  Shuffle,
  Sparkles,
  Trophy,
  Users,
  Volume2,
  X,
} from '../ui/icons';
import { AnyEmoji } from '../emoji/Emoji';
import { Switch } from '../settings/kit';
import {
  serverApi,
  type Blueprint,
  type BlueprintCategory,
  type BlueprintModule,
  type BlueprintRole,
} from '../../services/api/server.api';
import { useServerStore } from '../../stores/useServerStore';
import { useAuthStore } from '../../stores/useAuthStore';
import { initials } from '../../utils/identity';
import type { ServerData } from '../../types';

const ICONS: Record<string, ComponentType<{ className?: string }>> = {
  hand: HandWaving,
  megaphone: Megaphone,
  calendar: Calendar,
  speaker: Volume2,
  poll: Poll,
  image: Image,
  question: HelpCircle,
  shield: Shield,
  sparkle: Sparkles,
  users: Users,
  game: Gamepad,
  trophy: Trophy,
  book: BookOpen,
  graduation: GraduationCap,
  paint: Paintbrush,
  music: Music,
  code: Code,
  briefcase: Briefcase,
  heart: Heart,
  pin: MapPin,
};
const IconFor = ({ name, className }: { name: string; className?: string }) => {
  const C = ICONS[name] ?? Sparkles;
  return <C className={className} />;
};

/** Same merge as the server (config/blueprints.ts), so the preview is exactly what gets built. */
export function mergeBlueprint(bp: Blueprint, modules: BlueprintModule[], on: string[]) {
  const chosen = modules.filter((m) => on.includes(m.id));
  const first = chosen.filter((m) => m.id === 'welcome' || m.id === 'announcements');
  const last = chosen.filter((m) => m.id === 'staff-room');
  const middle = chosen.filter((m) => !first.includes(m) && !last.includes(m));
  const seen = new Set<string>();
  const categories: (BlueprintCategory & { fromModule?: string })[] = [];
  const add = (cats: BlueprintCategory[], fromModule?: string) => {
    for (const c of cats) {
      const channels = c.channels.filter((ch) => {
        const key = `${ch.type}:${ch.name.toLowerCase()}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      if (channels.length) categories.push({ ...c, channels, fromModule });
    }
  };
  for (const m of first) add(m.categories, m.id);
  add(bp.categories);
  for (const m of [...middle, ...last]) add(m.categories, m.id);
  const roles: BlueprintRole[] = [];
  for (const r of [...(bp.roles ?? []), ...chosen.flatMap((m) => m.roles ?? [])])
    if (!roles.some((x) => x.name.toLowerCase() === r.name.toLowerCase())) roles.push(r);
  return { categories, roles };
}

const counts = (cats: BlueprintCategory[]) => {
  const all = cats.flatMap((c) => c.channels);
  return { text: all.filter((c) => c.type === 'text').length, voice: all.filter((c) => c.type === 'voice').length };
};

function StructurePreview({
  name,
  icon,
  categories,
  roles,
  fresh,
}: {
  name: string;
  icon: string;
  categories: (BlueprintCategory & { fromModule?: string })[];
  roles: BlueprintRole[];
  fresh: string | null;
}) {
  return (
    <div className="rounded-xl bg-bg p-3 h-full flex flex-col min-h-0">
      <div className="flex items-center gap-2.5 px-1.5 pb-3">
        <span className="w-9 h-9 rounded-xl bg-surface overflow-hidden flex items-center justify-center text-[13px] font-semibold shrink-0 shadow-[var(--shadow-soft)]">
          {icon ? <img src={icon} alt="" className="w-full h-full object-cover" /> : initials(name || 'New server')}
        </span>
        <span className="min-w-0">
          <span className="block text-sm font-semibold text-fg truncate">{name || 'New server'}</span>
          <span className="block text-[11px] text-fg-3">Preview · updates as you choose</span>
        </span>
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto rounded-lg bg-surface p-2">
        {categories.map((c) => (
          <div
            key={`${c.name}-${c.fromModule ?? 'base'}`}
            className={`mb-2 rounded-lg transition-colors duration-700 ${fresh && c.fromModule === fresh ? 'bg-[color-mix(in_oklab,var(--color-unread)_16%,transparent)]' : ''}`}
          >
            <p className="flex items-center gap-1.5 px-1.5 pt-1.5 pb-1 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-fg-4">
              {c.emoji && <AnyEmoji value={c.emoji} className="w-3.5 h-3.5" />}
              <span className="truncate">{c.name}</span>
              {c.staffOnly && <Lock aria-label="Staff only" className="w-3 h-3" />}
            </p>
            {c.channels.map((ch) => (
              <div key={ch.name} className="flex items-center gap-1.5 h-7 px-2 rounded-md text-[13px] text-fg-2">
                {ch.type === 'voice' ? (
                  <Volume2 className="w-3.5 h-3.5 text-fg-4 shrink-0" />
                ) : (
                  <Hash className="w-3.5 h-3.5 text-fg-4 shrink-0" />
                )}
                <span className="truncate flex-1">{ch.name}</span>
                {ch.staffOnly && <Lock aria-label="Staff only" className="w-3 h-3 text-fg-4 shrink-0" />}
                {ch.readOnly && (
                  <span
                    title="Everyone reads, staff post"
                    className="shrink-0 inline-flex items-center gap-0.5 text-[10px] font-semibold text-fg-4"
                  >
                    <Eye className="w-3 h-3" />
                    read-only
                  </span>
                )}
                {!!ch.slowMode && (
                  <span
                    title={`Slow mode: ${ch.slowMode}s`}
                    className="shrink-0 inline-flex items-center gap-0.5 text-[10px] font-semibold text-fg-4 tabular-nums"
                  >
                    <Clock className="w-3 h-3" />
                    {ch.slowMode >= 60 ? `${ch.slowMode / 60}m` : `${ch.slowMode}s`}
                  </span>
                )}
              </div>
            ))}
          </div>
        ))}
      </div>
      <div className="pt-3 px-1 flex flex-wrap gap-1.5">
        {[
          { name: 'Admin', color: '#6a35c9' },
          { name: 'Moderator', color: '#0b6f63' },
          ...roles,
          { name: 'Member', color: '#5f646a' },
        ].map((r) => (
          <span
            key={r.name}
            className="h-6 px-2 rounded-md bg-surface text-[11px] font-semibold text-fg-2 inline-flex items-center gap-1.5"
          >
            <span aria-hidden="true" className="w-2 h-2 rounded-full" style={{ background: r.color }} />
            {r.name}
          </span>
        ))}
      </div>
    </div>
  );
}

/**
 * Create a server from a blueprint (structure + roles) plus add-on modules, with a live preview;
 * or remix one of your servers; or join with an invite.
 */
export default function CreateServerDialog({
  onClose,
  onCreated,
  onJoin,
}: {
  onClose: () => void;
  onCreated: (server: ServerData) => void;
  onJoin: (code: string) => Promise<void>;
}) {
  const me = useAuthStore((s) => s.user);
  const servers = useServerStore((s) => s.servers);
  const [data, setData] = useState<{
    templates: Blueprint[];
    modules: BlueprintModule[];
    groups: { id: string; label: string }[];
  } | null>(null);
  const [group, setGroup] = useState('');
  const [step, setStep] = useState<
    | { kind: 'pick' }
    | { kind: 'customize'; bp: Blueprint }
    | { kind: 'remix'; serverId: string }
    | { kind: 'template'; code: string; info: TemplateInfo }
  >({ kind: 'pick' });
  const [name, setName] = useState('');
  const [icon, setIcon] = useState('');
  const iconPicker = usePicturePicker('server_icon', (url) => setIcon(url));
  const [on, setOn] = useState<string[]>([]);
  const [fresh, setFresh] = useState<string | null>(null);
  const [invite, setInvite] = useState('');
  const [templateCode, setTemplateCode] = useState('');
  const openTemplate = async () => {
    const code = templateCode.trim().replace(/^.*\//, ''); // a pasted link works too
    if (!code) return;
    setBusy(true);
    try {
      const info = await toolsApi.previewTemplate(code);
      setStep({ kind: 'template', code, info });
      setName(info.name.slice(0, 100));
    } catch (err) {
      toast.error(
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error || "Couldn't find that template."
      );
    } finally {
      setBusy(false);
    }
  };
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    serverApi
      .getTemplates()
      .then((d) => setData({ templates: d.templates, modules: d.modules ?? [], groups: d.groups ?? [] }))
      .catch(() => setData({ templates: [], modules: [], groups: [] }));
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Servers you can remix: ones you own or administer (the server checks Manage Server)
  const remixable = servers.filter(
    (s) =>
      s.ownerId === me?._id ||
      s.members?.some(
        (m) => String((m as { userId: unknown }).userId) === me?._id && (m as { role?: string }).role === 'admin'
      )
  );

  const choose = (bp: Blueprint) => {
    setStep({ kind: 'customize', bp });
    setOn(bp.modules);
    setName(
      (n) => n || `${me?.displayName ?? 'My'}'s ${bp.id === 'default' ? 'server' : bp.name.toLowerCase()}`.slice(0, 100)
    );
  };

  const plan = useMemo(
    () => (step.kind === 'customize' && data ? mergeBlueprint(step.bp, data.modules, on) : null),
    [step, data, on]
  );

  const toggleModule = (id: string, value: boolean) => {
    setOn((list) => (value ? [...list, id] : list.filter((x) => x !== id)));
    if (value) {
      setFresh(id);
      setTimeout(() => setFresh((f) => (f === id ? null : f)), 1200);
    }
  };

  const create = async () => {
    if (!name.trim() || step.kind === 'pick') return;
    setBusy(true);
    try {
      const { server } = await serverApi.createServer(
        step.kind === 'customize'
          ? { name: name.trim(), templateId: step.bp.id, modules: on, icon: icon || undefined }
          : step.kind === 'template'
            ? { name: name.trim(), fromTemplate: step.code, icon: icon || undefined }
            : { name: name.trim(), remixFrom: step.serverId, icon: icon || undefined }
      );
      onCreated(server);
    } catch (err) {
      toast.error(
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error || "Couldn't create the server."
      );
      setBusy(false);
    }
  };

  const shown = (data?.templates ?? []).filter((t) => !group || t.group === group);
  const label = 'block text-[11px] font-semibold text-fg-3 uppercase tracking-[0.08em] mb-1.5';

  const nameAndIcon = (
    <div className="flex items-end gap-3">
      <button
        type="button"
        onClick={iconPicker.open}
        disabled={iconPicker.busy}
        aria-label={icon ? 'Change the server icon' : 'Add a server icon'}
        className="w-16 h-16 rounded-2xl bg-surface-2 hover:bg-raised overflow-hidden flex items-center justify-center text-fg-3 shrink-0 cursor-pointer disabled:opacity-60"
      >
        {icon ? <img src={icon} alt="" className="w-full h-full object-cover" /> : <ImagePlus className="w-6 h-6" />}
      </button>
      {iconPicker.ui}
      <div className="flex-1 min-w-0">
        <label htmlFor="srv-name" className={label}>
          Server name
        </label>
        <input
          id="srv-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={100}
          autoFocus
          className="w-full input text-sm px-3 h-10"
        />
      </div>
    </div>
  );

  return createPortal(
    <div
      className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="create-server-title"
        className={`w-full ${step.kind === 'customize' ? 'max-w-4xl' : 'max-w-2xl'} max-h-[90dvh] flex flex-col bg-surface rounded-xl shadow-[var(--shadow-pop)] overflow-hidden animate-[pop-in_160ms_ease-out] motion-reduce:animate-none`}
      >
        <div className="px-6 pt-5 pb-3 flex items-start gap-3 shrink-0">
          {step.kind !== 'pick' && (
            <button
              type="button"
              onClick={() => setStep({ kind: 'pick' })}
              aria-label="Back to blueprints"
              className="-ml-2 w-8 h-8 rounded-lg flex items-center justify-center text-fg-3 hover:text-fg hover:bg-surface-2 cursor-pointer shrink-0"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
          )}
          <div className="flex-1 min-w-0">
            <h2 id="create-server-title" className="text-[20px] font-bold tracking-[-0.01em] text-fg">
              {step.kind === 'pick'
                ? 'Start a server'
                : step.kind === 'remix'
                  ? 'Remix a server'
                  : step.kind === 'template'
                    ? step.info.name
                    : step.bp.name}
            </h2>
            <p className="text-fg-3 text-sm mt-0.5">
              {step.kind === 'pick'
                ? 'Pick a blueprint: channels, rules and roles, ready to use. Add modules on the next step.'
                : step.kind === 'remix'
                  ? 'Copies the categories, channels, roles and permissions. Members and messages stay behind.'
                  : step.kind === 'template'
                    ? 'A shared setup: its channels, roles and permissions. You start with an empty server.'
                    : step.bp.tagline}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="-mr-2 w-8 h-8 rounded-lg flex items-center justify-center text-fg-3 hover:text-fg hover:bg-surface-2 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {step.kind === 'pick' && (
          <div className="px-6 pb-6 overflow-y-auto">
            <nav
              aria-label="Blueprint groups"
              className="flex gap-1.5 overflow-x-auto pb-1 -mx-1 px-1 [scrollbar-width:none]"
            >
              {[{ id: '', label: 'All' }, ...(data?.groups ?? [])].map((g) => (
                <button
                  key={g.id}
                  type="button"
                  aria-pressed={group === g.id}
                  onClick={() => setGroup(g.id)}
                  className={`h-8 px-3 rounded-full text-[13px] font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                    group === g.id ? 'bg-fg text-bg' : 'bg-surface-2 text-fg-2 hover:text-fg'
                  }`}
                >
                  {g.label}
                </button>
              ))}
            </nav>
            {!data ? (
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className="h-28 rounded-xl bg-surface-2 animate-pulse motion-reduce:animate-none" />
                ))}
              </div>
            ) : (
              <ul className="mt-3 grid gap-2 sm:grid-cols-2">
                {shown.map((t) => {
                  const c = counts(t.categories);
                  return (
                    <li key={t.id}>
                      <button
                        type="button"
                        onClick={() => choose(t)}
                        className="group w-full h-full text-left rounded-xl bg-surface-2 hover:bg-raised p-4 flex gap-3 cursor-pointer transition-colors"
                      >
                        <span className="w-10 h-10 rounded-xl bg-surface flex items-center justify-center text-fg-2 shrink-0 group-hover:text-fg">
                          <IconFor name={t.icon} className="w-5 h-5" />
                        </span>
                        <span className="min-w-0">
                          <span className="block text-[15px] font-semibold text-fg">{t.name}</span>
                          <span className="block text-[13px] text-fg-3 mt-0.5 leading-snug">{t.tagline}</span>
                          <span className="mt-2 flex flex-wrap gap-1 text-[11px] font-semibold text-fg-3 tabular-nums">
                            <span className="h-5 px-1.5 rounded bg-surface inline-flex items-center gap-1">
                              <Hash className="w-3 h-3" />
                              {c.text}
                            </span>
                            <span className="h-5 px-1.5 rounded bg-surface inline-flex items-center gap-1">
                              <Volume2 className="w-3 h-3" />
                              {c.voice}
                            </span>
                            {!!t.roles?.length && (
                              <span className="h-5 px-1.5 rounded bg-surface inline-flex items-center">
                                +{t.roles.length} {t.roles.length === 1 ? 'role' : 'roles'}
                              </span>
                            )}
                            {!!t.modules.length && (
                              <span className="h-5 px-1.5 rounded bg-surface inline-flex items-center">
                                {t.modules.length} {t.modules.length === 1 ? 'module' : 'modules'}
                              </span>
                            )}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}

            {remixable.length > 0 && (
              <section className="mt-6">
                <h3 className="flex items-center gap-2 text-sm font-semibold text-fg">
                  <Shuffle className="w-4 h-4 text-fg-3" /> Remix one of your servers
                </h3>
                <ul className="mt-2 flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none]">
                  {remixable.map((s) => (
                    <li key={s._id} className="shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setStep({ kind: 'remix', serverId: s._id });
                          setName(`${s.name} (remix)`.slice(0, 100));
                        }}
                        className="h-11 pl-1.5 pr-3 rounded-xl bg-surface-2 hover:bg-raised inline-flex items-center gap-2 cursor-pointer transition-colors"
                      >
                        <span className="w-8 h-8 rounded-lg bg-surface overflow-hidden flex items-center justify-center text-[11px] font-semibold">
                          {s.icon ? (
                            <img src={s.icon} alt="" className="w-full h-full object-cover" />
                          ) : (
                            initials(s.name)
                          )}
                        </span>
                        <span className="text-[13px] font-semibold text-fg max-w-[160px] truncate">{s.name}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <section className="mt-6">
              <h3 className="text-sm font-semibold text-fg">Use a template code</h3>
              <form
                className="mt-2 flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  void openTemplate();
                }}
              >
                <input
                  value={templateCode}
                  onChange={(e) => setTemplateCode(e.target.value)}
                  placeholder="Code someone shared with you"
                  aria-label="Template code"
                  className="flex-1 min-w-0 input text-sm px-3 h-10"
                />
                <button
                  type="submit"
                  disabled={!templateCode.trim() || busy}
                  className="btn-secondary text-sm disabled:opacity-40"
                >
                  Preview
                </button>
              </form>
            </section>

            <div className="mt-6 flex items-center gap-3">
              <div className="flex-1 h-px bg-line" />
              <span className="text-fg-4 text-xs font-semibold uppercase tracking-[0.08em]">or join one</span>
              <div className="flex-1 h-px bg-line" />
            </div>
            <form
              className="mt-3 flex gap-2"
              onSubmit={async (e) => {
                e.preventDefault();
                if (!invite.trim()) return;
                setBusy(true);
                await onJoin(invite.trim());
                setBusy(false);
              }}
            >
              <input
                value={invite}
                onChange={(e) => setInvite(e.target.value)}
                placeholder="Invite link or code"
                aria-label="Invite link or code"
                className="flex-1 min-w-0 input text-sm px-3 h-10"
              />
              <button
                type="submit"
                disabled={!invite.trim() || busy}
                className="btn-secondary text-sm disabled:opacity-40"
              >
                Join
              </button>
            </form>
          </div>
        )}

        {step.kind === 'customize' && plan && (
          <div className="flex-1 min-h-0 grid md:grid-cols-[1fr_300px] gap-5 px-6 pb-2 overflow-y-auto md:overflow-hidden">
            <div className="md:overflow-y-auto md:pr-1 space-y-5 pb-4">
              {nameAndIcon}
              <section>
                <h3 className={label}>Modules</h3>
                <ul className="space-y-1.5">
                  {(data?.modules ?? []).map((m) => {
                    const active = on.includes(m.id);
                    const n = m.categories.reduce((k, c) => k + c.channels.length, 0);
                    return (
                      <li
                        key={m.id}
                        className={`flex items-start gap-3 rounded-xl p-3 transition-colors ${active ? 'bg-surface-2' : 'bg-surface-2/50'}`}
                      >
                        <span className="w-9 h-9 rounded-lg bg-surface flex items-center justify-center text-fg-2 shrink-0">
                          <IconFor name={m.icon} className="w-[18px] h-[18px]" />
                        </span>
                        <span className="flex-1 min-w-0">
                          <span className="block text-sm font-semibold text-fg">{m.name}</span>
                          <span className="block text-[12.5px] text-fg-3 leading-snug mt-0.5">{m.description}</span>
                          <span className="block text-[11px] text-fg-4 mt-1 tabular-nums">
                            +{n} {n === 1 ? 'channel' : 'channels'}
                            {m.roles?.length ? ` · +${m.roles.map((r) => r.name).join(', ')} role` : ''}
                          </span>
                        </span>
                        <Switch checked={active} onChange={(v) => toggleModule(m.id, v)} label={m.name} />
                      </li>
                    );
                  })}
                </ul>
              </section>
            </div>
            <div className="md:min-h-0 md:pb-4 h-[420px] md:h-auto">
              <StructurePreview name={name} icon={icon} categories={plan.categories} roles={plan.roles} fresh={fresh} />
            </div>
          </div>
        )}

        {step.kind === 'template' && (
          <div className="px-6 pb-4 space-y-4 overflow-y-auto">
            {nameAndIcon}
            <p className="text-[13px] text-fg-3">
              Shared by {step.info.creatorName ?? 'someone'}
              {step.info.description ? `: ${step.info.description}` : ''}. Used {step.info.uses} time
              {step.info.uses === 1 ? '' : 's'}.
            </p>
            <TemplateOutline preview={step.info.preview} />
          </div>
        )}

        {step.kind === 'remix' && (
          <div className="px-6 pb-4 space-y-4 overflow-y-auto">
            {nameAndIcon}
            <p className="rounded-lg bg-surface-2 px-3 py-2.5 text-[13px] text-fg-2">
              Roles are copied without Administrator; give it out again in the new server if you need to.
            </p>
          </div>
        )}

        {step.kind !== 'pick' && (
          <div className="bg-surface-2 px-6 py-4 flex items-center justify-end gap-2 shrink-0">
            {plan && (
              <span className="mr-auto text-xs text-fg-3 tabular-nums">
                {counts(plan.categories).text} text · {counts(plan.categories).voice} voice · {plan.categories.length}{' '}
                categories
              </span>
            )}
            <button type="button" onClick={() => setStep({ kind: 'pick' })} className="btn-secondary text-sm">
              Back
            </button>
            <button
              type="button"
              onClick={create}
              disabled={!name.trim() || busy || iconPicker.busy}
              className="btn-primary text-sm disabled:opacity-40"
            >
              {busy ? 'Building…' : 'Create server'}
            </button>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}
