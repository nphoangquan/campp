/**
 * Deleting a message waits a few seconds behind an Undo toast. If the tab closes or you sign out
 * meanwhile, the delete is sent right then: what you saw disappear must not come back.
 */
const waiting = new Map<string, { timer: ReturnType<typeof setTimeout>; send: () => void }>();

export function queueDelete(id: string, send: () => void, ms: number): void {
  const run = () => {
    waiting.delete(id);
    send();
  };
  waiting.set(id, { timer: setTimeout(run, ms), send: run });
}

export function cancelDelete(id: string): void {
  clearTimeout(waiting.get(id)?.timer);
  waiting.delete(id);
}

export function flushDeletes(): void {
  for (const { timer, send } of [...waiting.values()]) {
    clearTimeout(timer);
    send();
  }
}

window.addEventListener('pagehide', flushDeletes);
