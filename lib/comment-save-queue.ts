// One queue per editor. Different students never block each other.
export function createSaveQueue<T>(
  write: (id: string, value: T, publish: boolean) => Promise<T>,
  notify: (id: string, value: T, state: "pending" | "saving" | "saved" | "error", error?: string) => void,
  delay = 900,
) {
  type Job = { value: T; publish: boolean };
  const queued = new Map<string, Job>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const running = new Map<string, Promise<void>>();
  const failed = new Map<string, Job>();
  function flush(id: string): Promise<void> {
    clearTimeout(timers.get(id));
    timers.delete(id);
    const active = running.get(id);
    if (active) return active;
    const run = async () => {
      while (queued.has(id)) {
        const job = queued.get(id)!;
        queued.delete(id);
        notify(id, job.value, "saving");
        try {
          const saved = await write(id, job.value, job.publish);
          if (!queued.has(id)) notify(id, saved, "saved");
        } catch (e) {
          if (!queued.has(id)) {
            failed.set(id, job);
            notify(id, job.value, "error", e instanceof Error ? e.message : "저장 실패");
          }
        }
      }
    };
    const task = Promise.resolve().then(run).finally(() => {
      running.delete(id);
      if (queued.has(id)) return flush(id);
    });
    running.set(id, task);
    return task;
  }
  function enqueue(id: string, value: T, publish = false) {
    clearTimeout(timers.get(id));
    failed.delete(id);
    queued.set(id, { value, publish });
    notify(id, value, "pending");
    if (publish) return flush(id);
    timers.set(id, setTimeout(() => void flush(id), delay));
  }
  function retry(id: string) {
    const job = failed.get(id);
    if (!job) return;
    failed.delete(id);
    queued.set(id, job);
    return flush(id);
  }
  function flushAll() {
    return Promise.all(Array.from(new Set([...queued.keys(), ...running.keys()]), flush));
  }
  return { enqueue, flush, flushAll, retry, dirty: () => !!(running.size || queued.size || failed.size) };
}
