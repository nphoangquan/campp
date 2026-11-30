import { useCallback, useState, type DragEvent } from 'react';
import { toast } from 'sonner';
import { serverApi } from '../../services/api/server.api';
import { useServerStore } from '../../stores/useServerStore';
import type { Category, Channel } from '../../types';

type Drag = { kind: 'channel'; id: string } | { kind: 'category'; id: string };
/** Where a drop would land: before/after a row, or into a category (at its end). */
export type DropHint = { id: string; place: 'before' | 'after' | 'into' } | null;

const errorText = (err: unknown) =>
  (err as { response?: { data?: { error?: string } } })?.response?.data?.error || "Couldn't save the new order.";

/**
 * Drag-and-drop ordering for the channel list (people with Manage Channels). Changes show at once
 * and are saved in the background; if the server refuses, the list is reloaded and a toast says why.
 * Move up / Move down (moveChannelBy) is the keyboard way to do the same.
 */
export function useChannelReorder(enabled: boolean) {
  const [drag, setDrag] = useState<Drag | null>(null);
  const [hint, setHint] = useState<DropHint>(null);

  const snapshot = () => {
    const { categories, uncategorizedChannels, currentServer } = useServerStore.getState();
    return {
      serverId: currentServer?._id,
      cats: categories.map((c) => ({ ...c, channels: [...(c.channels || [])] })),
      uncat: [...uncategorizedChannels],
    };
  };

  const reload = async (serverId: string) => {
    try {
      const { categories, uncategorized } = await serverApi.getChannels(serverId);
      useServerStore.getState().setChannelData(categories, uncategorized);
    } catch {
      /* the next permissionsChanged event or a reload fixes it */
    }
  };

  /** Move a channel into category `toCat` (null = no category) at `index`, then save both lists. */
  const moveChannel = useCallback(async (channelId: string, toCat: string | null, index: number) => {
    const { serverId, cats, uncat } = snapshot();
    if (!serverId) return;
    const listOf = (catId: string | null): Channel[] =>
      catId ? (cats.find((c) => c._id === catId)?.channels ?? []) : uncat;
    const fromCat = uncat.some((c) => c._id === channelId)
      ? null
      : (cats.find((c) => c.channels.some((ch) => ch._id === channelId))?._id ?? null);
    const from = listOf(fromCat);
    const at = from.findIndex((c) => c._id === channelId);
    if (at < 0) return;
    const [moved] = from.splice(at, 1);
    const to = listOf(toCat);
    const clamped = Math.max(0, Math.min(index, to.length));
    to.splice(clamped, 0, { ...moved, categoryId: toCat });
    if (fromCat === toCat && at === clamped) return;

    useServerStore.getState().setChannelData(cats as Category[], uncat);
    try {
      await serverApi.reorderChannels(
        serverId,
        toCat,
        to.map((c) => c._id)
      );
      if (fromCat !== toCat)
        await serverApi.reorderChannels(
          serverId,
          fromCat,
          from.map((c) => c._id)
        );
    } catch (err) {
      toast.error(errorText(err));
      reload(serverId);
    }
  }, []);

  const moveCategory = useCallback(async (categoryId: string, index: number) => {
    const { serverId, cats } = snapshot();
    if (!serverId) return;
    const at = cats.findIndex((c) => c._id === categoryId);
    if (at < 0) return;
    const [moved] = cats.splice(at, 1);
    const clamped = Math.max(0, Math.min(index, cats.length));
    cats.splice(clamped, 0, moved);
    if (at === clamped) return;
    useServerStore.getState().setChannelData(cats as Category[], useServerStore.getState().uncategorizedChannels);
    try {
      await serverApi.reorderCategories(
        serverId,
        cats.map((c) => c._id)
      );
    } catch (err) {
      toast.error(errorText(err));
      reload(serverId);
    }
  }, []);

  /** Keyboard alternative: shift a channel up (-1) or down (+1) within its list. */
  const moveChannelBy = useCallback(
    (channelId: string, delta: -1 | 1) => {
      const { cats, uncat } = snapshot();
      const cat = cats.find((c) => c.channels.some((ch) => ch._id === channelId));
      const list = cat ? cat.channels : uncat;
      const at = list.findIndex((c) => c._id === channelId);
      if (at < 0) return;
      moveChannel(channelId, cat?._id ?? null, at + delta);
    },
    [moveChannel]
  );

  const half = (e: DragEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return e.clientY < r.top + r.height / 2 ? 'before' : 'after';
  };

  /** Props for a channel row. */
  const channelDnd = (channel: Channel, categoryId: string | null) =>
    !enabled
      ? {}
      : {
          draggable: true,
          onDragStart: (e: DragEvent<HTMLElement>) => {
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', channel.name);
            setDrag({ kind: 'channel', id: channel._id });
          },
          onDragEnd: () => {
            setDrag(null);
            setHint(null);
          },
          onDragOver: (e: DragEvent<HTMLElement>) => {
            if (drag?.kind !== 'channel' || drag.id === channel._id) return;
            e.preventDefault();
            const place = half(e);
            if (hint?.id !== channel._id || hint.place !== place) setHint({ id: channel._id, place });
          },
          onDrop: (e: DragEvent<HTMLElement>) => {
            if (drag?.kind !== 'channel' || drag.id === channel._id) return;
            e.preventDefault();
            const { cats, uncat } = snapshot();
            const list = (categoryId ? cats.find((c) => c._id === categoryId)?.channels : uncat) ?? [];
            const without = list.filter((c) => c._id !== drag.id);
            const target = without.findIndex((c) => c._id === channel._id);
            moveChannel(drag.id, categoryId, half(e) === 'before' ? target : target + 1);
            setDrag(null);
            setHint(null);
          },
        };

  /** Props for a category header: drop a channel into it, or reorder categories. */
  const categoryDnd = (category: Category) =>
    !enabled
      ? {}
      : {
          draggable: true,
          onDragStart: (e: DragEvent<HTMLElement>) => {
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', category.name);
            setDrag({ kind: 'category', id: category._id });
          },
          onDragEnd: () => {
            setDrag(null);
            setHint(null);
          },
          onDragOver: (e: DragEvent<HTMLElement>) => {
            if (!drag || (drag.kind === 'category' && drag.id === category._id)) return;
            e.preventDefault();
            const place = drag.kind === 'channel' ? 'into' : half(e);
            if (hint?.id !== category._id || hint.place !== place) setHint({ id: category._id, place });
          },
          onDrop: (e: DragEvent<HTMLElement>) => {
            if (!drag) return;
            e.preventDefault();
            if (drag.kind === 'channel') {
              moveChannel(drag.id, category._id, Number.MAX_SAFE_INTEGER);
            } else if (drag.id !== category._id) {
              const { cats } = snapshot();
              const without = cats.filter((c) => c._id !== drag.id);
              const target = without.findIndex((c) => c._id === category._id);
              moveCategory(drag.id, half(e) === 'before' ? target : target + 1);
            }
            setDrag(null);
            setHint(null);
          },
        };

  /** Ring / line classes that show where the drop lands. */
  const hintClass = (id: string) =>
    hint?.id !== id
      ? ''
      : hint.place === 'before'
        ? 'shadow-[inset_0_2px_0_var(--link)]'
        : hint.place === 'after'
          ? 'shadow-[inset_0_-2px_0_var(--link)]'
          : 'bg-[color-mix(in_srgb,var(--link)_12%,transparent)] rounded-lg';

  return { channelDnd, categoryDnd, hintClass, moveChannelBy, dragging: drag };
}
