export type ReaderStatus = {
  phase: "checking" | "starting" | "ready" | "waiting" | "failed" | "idle";
  message: string;
  until?: number;
};

export function retrySeconds(value: string | null, now = Date.now()) {
  if (!value?.trim()) return 0;
  const n = /^\d+$/.test(value.trim()) ? Number(value) : (Date.parse(value) - now) / 1000;
  return Number.isFinite(n) ? Math.max(0, Math.ceil(n)) : 0;
}

type Probe = { awake: boolean; status?: number; retryAfter?: number; error?: string; permanent?: boolean };
const delays = [15, 30, 60];

export function createReaderGate(
  probe: () => Promise<Probe>,
  show: (status: ReaderStatus) => void,
  signal: AbortSignal,
  sleep = (seconds: number) => new Promise<void>((resolve, reject) => {
    const cancel = () => { clearTimeout(timer); reject(new Error("대기가 취소되었습니다.")); };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", cancel);
      resolve();
    }, seconds * 1000);
    signal.addEventListener("abort", cancel, { once: true });
  }),
) {
  let active: Promise<void> | undefined;
  let readyUntil = 0;
  let blockedUntil = 0;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  const publish = (state: ReaderStatus) => { if (!signal.aborted) show(state); };
  signal.addEventListener("abort", () => clearTimeout(expiry), { once: true });
  function markReady() {
    signal.throwIfAborted();
    readyUntil = Date.now() + 180000;
    clearTimeout(expiry);
    publish({ phase: "ready", message: "판독 서버 준비 완료" });
    expiry = setTimeout(() => {
      readyUntil = 0;
      publish({ phase: "idle", message: "절전 가능 · 다음 업로드 전에 다시 확인합니다." });
    }, 180000);
  }
  function fail(message: string): never {
    publish({ phase: "failed", message, until: blockedUntil || undefined });
    throw new Error(message);
  }
  async function pause(attempt: number, limited: boolean, after = 0) {
    clearTimeout(expiry);
    readyUntil = 0;
    blockedUntil = after > 0 ? Date.now() + after * 1000 : 0;
    if (attempt >= delays.length || after > 120) {
      fail(limited ? "요청 제한(429)이 계속됩니다. 잠시 후 연결을 다시 확인해 주세요."
        : "서버 준비를 확인하지 못했습니다. 잠시 후 다시 확인해 주세요.");
    }
    const seconds = Math.max(delays[attempt], after);
    const why = limited ? "요청 제한(429)" : "서버 준비 대기";
    publish({ phase: "waiting", message: why + " · 자동 재시도 " + (attempt + 1) + "/3",
      until: Date.now() + seconds * 1000 });
    await sleep(seconds);
    signal.throwIfAborted();
    blockedUntil = 0;
  }
  async function check() {
    signal.throwIfAborted();
    if (Date.now() < blockedUntil) fail("서버가 지정한 대기 시간이 지난 뒤 다시 확인해 주세요.");
    for (let attempt = 0; ; attempt++) {
      publish({ phase: "checking", message: "판독 서버 연결 확인 중" });
      const timer = setTimeout(() => publish({ phase: "starting", message: "응답 대기 중 · 절전 상태에서 깨어나는 데 시간이 걸릴 수 있습니다." }), 3000);
      let result: Probe;
      try { result = await probe(); }
      catch { result = { awake: false }; }
      finally { clearTimeout(timer); }
      signal.throwIfAborted();
      if (result.awake) { markReady(); return; }
      if (result.permanent) fail(result.error || "판독 서버 설정과 로그인 상태를 확인해 주세요.");
      await pause(attempt, result.status === 429, result.retryAfter);
    }
  }
  function ready(force = false) {
    if (signal.aborted) return Promise.reject(signal.reason);
    if (active) return active;
    if (!force && readyUntil > Date.now()) return Promise.resolve();
    readyUntil = 0;
    clearTimeout(expiry);
    active = check().finally(() => { active = undefined; });
    return active;
  }
  async function submit(send: () => Promise<Response>) {
    for (let attempt = 0; ; attempt++) {
      await ready();
      signal.throwIfAborted();
      const response = await send();
      // Only an explicit rejection before the scan write is safe to repeat.
      if (response.status !== 429 || response.headers.get("x-omr-retry") !== "read") {
        if (response.ok && !signal.aborted) markReady();
        return response;
      }
      signal.throwIfAborted();
      await pause(attempt, true, retrySeconds(response.headers.get("retry-after")));
    }
  }
  return { ready, submit };
}
