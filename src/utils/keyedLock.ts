const tails = new Map<string, Promise<void>>();

/** Runs `run` once every earlier `run` under the same key has finished, resolved or rejected. */
export function withKeyedLock<T>(key: string, run: () => Promise<T>): Promise<T> {
  const result = (tails.get(key) ?? Promise.resolve()).then(run);
  const tail = result.then(
    () => undefined,
    () => undefined,
  );
  tails.set(key, tail);
  void tail.then(() => {
    if (tails.get(key) === tail) tails.delete(key);
  });
  return result;
}
