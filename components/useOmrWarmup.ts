"use client";

import { useEffect, useRef, useState } from "react";
import { createReaderGate, retrySeconds, type ReaderStatus } from "@/lib/omr-reader-gate";

export function useOmrWarmup(enabled = true) {
  const ref = useRef<ReturnType<typeof createReaderGate> | null>(null);
  const [status, setStatus] = useState<ReaderStatus>({ phase: "checking", message: "판독 서버 연결 확인 중" });
  const [now, setNow] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const gate = createReaderGate(async () => {
      const response = await fetch("/api/admin/omr/warmup", {
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(82000)]), cache: "no-store",
      });
      if (!response.ok) return { awake: false, status: response.status,
        permanent: response.status === 401 || response.status === 403,
        retryAfter: retrySeconds(response.headers.get("retry-after")) };
      const data = await response.json();
      return { ...data, awake: data.awake === true };
    }, (next) => { setStatus(next); setNow(Date.now()); }, controller.signal);
    ref.current = gate;
    void gate.ready().catch(() => {});
    return () => { controller.abort(); ref.current = null; };
  }, [enabled]);
  useEffect(() => {
    if (!status.until || status.until <= Date.now()) return;
    const until = status.until;
    const timer = setInterval(() => {
      setNow(Date.now());
      if (Date.now() >= until) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [status.until]);
  function gate() {
    if (!ref.current) throw new Error("스캔 화면을 다시 열어 주세요.");
    return ref.current;
  }
  return {
    status,
    seconds: status.until ? Math.max(0, Math.ceil((status.until - now) / 1000)) : 0,
    ready: () => gate().ready(),
    retry: () => { void gate().ready(true).catch(() => {}); },
    submit: (send: () => Promise<Response>) => gate().submit(send),
  };
}
