/**
 * Share one in-flight request between callers asking for the same thing at the same moment
 * (switching servers fires several effects that each want the server, its channels, roles…).
 * Nothing is cached: once the request settles, the next call goes to the network again.
 */
const inFlight = new Map<string, Promise<unknown>>();

export function dedupe<T>(key: string, run: () => Promise<T>): Promise<T> {
  const running = inFlight.get(key);
  if (running) return running as Promise<T>;
  const p = run().finally(() => inFlight.delete(key));
  inFlight.set(key, p);
  return p;
}
