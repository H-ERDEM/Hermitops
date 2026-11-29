"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { WorkerClient } from "./workerClient";

// Gönüllü protokolü (shared/schemas/messages.v0): hello/welcome/ping/pong/assign/result/status/bye.
// Koordinatöre WS ile bağlanır, gelen görevleri Web Worker'da (WASM) çalıştırır, sonucu geri yollar.

export const COOLDOWN_MS: Record<string, number> = { low: 5000, medium: 1000, high: 0 };

export interface VolunteerUi {
  conn: string;
  connCls: "ok" | "warn" | "err";
  state: string;
  workerId: string;
  impl: string;
  done: number;
  last: string;
}

export interface VolunteerConfig {
  cpu: "low" | "medium" | "high";
  wallet: string | null;
  workerId?: string;
  /** Her yeniden bağlantıda taze Clerk tokenı alınır; token bellekte tutulup tekrar kullanılmaz. */
  getAuthToken?: () => Promise<string | null>;
  /** Yalnızca tarayıcı localStorage anahtarı için; WebSocket'e gönderilmez. */
  accountId?: string | null;
  impl?: "wasm" | "js";
}

const initial: VolunteerUi = { conn: "—", connCls: "warn", state: "—", workerId: "—", impl: "wasm", done: 0, last: "—" };

function wsUrl(): string {
  const configured = process.env.NEXT_PUBLIC_WS_URL?.trim();
  if (configured) return configured;
  const proto = location.protocol === "https:" ? "wss" : "ws";
  // Next dev HTTP rewrite'ları WebSocket upgrade isteğini taşımaz. Yerel geliştirmede
  // sağlık kontrolü :3000 üzerinden geçse bile worker doğrudan coordinator'a bağlanmalıdır.
  if ((location.hostname === "127.0.0.1" || location.hostname === "localhost") && location.port !== "8787") {
    return `${proto}://${location.hostname}:8787/ws`;
  }
  return `${proto}://${location.host}/ws`;
}

function lsGet(k: string): string | null {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
}
function lsSet(k: string, v: string): void {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* özel pencere: kalıcılık yok */
  }
}

function deviceClass(): string {
  if (typeof navigator === "undefined") return "desktop";
  const ua = navigator.userAgent;
  if (/iPad|Tablet/i.test(ua)) return "tablet";
  if (/Mobi|Android|iPhone/i.test(ua)) return "mobile";
  return "desktop";
}

class VolunteerController {
  private ws: WebSocket | null = null;
  private client = new WorkerClient();
  private backoffMs = 1000;
  private stopped = false;
  // Bağlantı kurulunca gönüllü açıkça iş ister. Böylece arayüzdeki "iş talebi"
  // ile koordinatöre bildirilen available durumu aynı yaşam döngüsünü izler.
  private available = false;
  private lastMsgAt = 0;
  private heartbeatMs = 5000;
  private done = 0;
  private watchdog: ReturnType<typeof setInterval> | null = null;
  private connectionTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private cooldownMs: number;
  private readonly onlineHandler = () => {
    if (this.stopped || this.ws?.readyState === WebSocket.OPEN || this.ws?.readyState === WebSocket.CONNECTING) return;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.connect();
  };

  constructor(private cfg: VolunteerConfig, private set: (u: Partial<VolunteerUi>) => void) {
    this.cooldownMs = COOLDOWN_MS[cfg.cpu] ?? COOLDOWN_MS.medium;
  }

  start() {
    this.stopped = false;
    this.set({ impl: this.cfg.impl ?? "wasm" });
    this.connect();
    window.addEventListener("online", this.onlineHandler);
    this.watchdog = setInterval(() => {
      if (this.ws?.readyState === WebSocket.OPEN && Date.now() - this.lastMsgAt > 3 * this.heartbeatMs) this.ws.close();
    }, 1000);
  }

  stop() {
    this.stopped = true;
    if (this.watchdog) clearInterval(this.watchdog);
    if (this.connectionTimer) clearTimeout(this.connectionTimer);
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    window.removeEventListener("online", this.onlineHandler);
    this.send({ type: "bye", reason: "user stopped" });
    this.ws?.close(1000);
    this.client.terminate();
    this.set({ conn: "stopped", connCls: "warn", state: "—" });
  }

  private connect() {
    const endpoint = wsUrl();
    this.set({ conn: "connecting…", connCls: "warn", state: "connecting to coordinator" });
    let ws: WebSocket;
    try {
      ws = new WebSocket(endpoint);
    } catch {
      this.set({ conn: "invalid WS address", connCls: "err", state: endpoint });
      return;
    }
    this.ws = ws;
    this.connectionTimer = setTimeout(() => {
      if (ws.readyState === WebSocket.CONNECTING) {
        this.set({ conn: "connection timeout", connCls: "err", state: `${endpoint} did not respond` });
        ws.close();
      }
    }, 8000);
    ws.onopen = async () => {
      if (this.connectionTimer) clearTimeout(this.connectionTimer);
      this.lastMsgAt = Date.now();
      const hello: Record<string, unknown> = {
        type: "hello",
        consent: true,
        userAgent: navigator.userAgent.slice(0, 512),
        deviceClass: deviceClass(),
        impls: [this.cfg.impl ?? "wasm"],
      };
      const accountWorkerId = this.cfg.accountId ? lsGet(`vc.workerId.${this.cfg.accountId}`) : null;
      const id = accountWorkerId ?? this.cfg.workerId ?? lsGet("vc.workerId");
      if (id) hello.workerId = id;
      if (this.cfg.getAuthToken) {
        try {
          const authToken = await this.cfg.getAuthToken();
          if (!authToken) throw new Error("empty token");
          hello.authToken = authToken;
        } catch {
          this.set({ conn: "session refresh failed", connCls: "err", state: "Refreshing your sign-in before reconnecting" });
          ws.close(4003, "session refresh failed");
          return;
        }
      }
      if (ws.readyState !== WebSocket.OPEN || this.ws !== ws) return;
      if (this.cfg.wallet) hello.wallet = this.cfg.wallet;
      this.send(hello);
    };
    ws.onmessage = (e) => {
      try {
        this.onMessage(JSON.parse(e.data));
      } catch {
        this.set({ conn: "protocol error", connCls: "err", state: "Received invalid message from coordinator" });
      }
    };
    ws.onerror = () => {
      this.set({ conn: "could not connect", connCls: "err", state: `${endpoint} unreachable` });
    };
    ws.onclose = () => {
      if (this.connectionTimer) clearTimeout(this.connectionTimer);
      if (this.ws !== ws) return;
      this.set({
        conn: this.stopped ? "stopped" : `dropped, retrying in ${Math.round(this.backoffMs / 1000)} s`,
        connCls: "err",
        state: this.stopped ? "—" : `${endpoint} will be retried`,
      });
      if (this.stopped) return;
      const delay = Math.round(this.backoffMs * (0.8 + Math.random() * 0.4));
      if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
      this.reconnectTimer = setTimeout(() => {
        this.reconnectTimer = null;
        if (!this.stopped) this.connect();
      }, delay);
      this.backoffMs = Math.min(30000, this.backoffMs * 2);
    };
  }

  private send(msg: unknown) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  private setAvailable(available: boolean) {
    if (this.available === available) return;
    this.available = available;
    this.send({ type: "status", available });
    this.set({ state: available ? "idle, waiting for task" : "paused" });
  }

  private async onMessage(msg: Record<string, unknown>) {
    this.lastMsgAt = Date.now();
    switch (msg.type) {
      case "welcome": {
        this.backoffMs = 1000;
        this.heartbeatMs = Number(msg.heartbeatMs ?? 5000);
        if (typeof msg.workerId === "string") {
          this.cfg.workerId = msg.workerId;
          lsSet("vc.workerId", msg.workerId);
          if (this.cfg.accountId) lsSet(`vc.workerId.${this.cfg.accountId}`, msg.workerId);
        }
        this.set({ conn: "connected", connCls: "ok", workerId: String(msg.workerId ?? "—"), state: "requesting work" });
        this.setAvailable(true);
        break;
      }
      case "ping":
        this.send({ type: "pong", t: msg.t });
        break;
      case "assign":
        await this.runAssignment(msg);
        break;
    }
  }

  private async runAssignment(msg: Record<string, unknown>) {
    const module = String(msg.module);
    this.set({ state: `running: ${module} (#${msg.replicaId})` });
    const impl = this.cfg.impl ?? "wasm";
    const res = await this.client.run(module, String(msg.input), impl, Number(msg.deadlineMs ?? 120000), msg.moduleHash as string | undefined);
    const cooling = this.cooldownMs > 0;
    if (cooling) this.setAvailable(false);
    const out: Record<string, unknown> = {
      type: "result",
      replicaId: msg.replicaId,
      status: res.status,
      output: String(res.output ?? ""),
      durationMs: res.durationMs ?? 0,
      impl: res.impl ?? impl,
    };
    if (res.loadMs !== undefined) out.loadMs = res.loadMs;
    if (res.fatal) out.fatal = true;
    this.send(out);
    if (res.status === "ok") this.done++;
    this.set({
      done: this.done,
      last: `${module}: ${res.status === "ok" ? "ok" : "ERROR"}, ${(res.durationMs ?? 0).toFixed(1)} ms`,
    });
    if (cooling) setTimeout(() => this.setAvailable(true), this.cooldownMs);
    else this.set({ state: "idle, waiting for task" });
  }
}

export function useVolunteer() {
  const [ui, setUiState] = useState<VolunteerUi>(initial);
  const [running, setRunning] = useState(false);
  const ctrl = useRef<VolunteerController | null>(null);

  const patch = useCallback((u: Partial<VolunteerUi>) => setUiState((prev) => ({ ...prev, ...u })), []);

  const start = useCallback(
    (cfg: VolunteerConfig) => {
      if (ctrl.current) return;
      ctrl.current = new VolunteerController(cfg, patch);
      ctrl.current.start();
      setRunning(true);
    },
    [patch],
  );

  const stop = useCallback(() => {
    ctrl.current?.stop();
    ctrl.current = null;
    setRunning(false);
  }, []);

  useEffect(() => () => ctrl.current?.stop(), []);

  return { ui, running, start, stop };
}
