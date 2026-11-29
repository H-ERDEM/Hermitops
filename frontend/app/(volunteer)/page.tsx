"use client";

import { useEffect, useState } from "react";
import { Activity, CheckCircle2, CircleDollarSign, Cpu, Gauge, Pause, Radio, ShieldCheck, Wallet } from "lucide-react";
import { api } from "@/lib/api";
import { connectPhantom } from "@/lib/phantom";
import { useVolunteer } from "@/lib/useVolunteer";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { cn, short } from "@/lib/utils";
import { useVolunteerIdentity } from "@/components/VolunteerIdentity";
import { createWorkerId } from "@/lib/workerIdentity";
import { ComputeNetwork, ConnectionRail } from "@/components/ComputeNetwork";

const WALLET_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export default function VolunteerPage() {
  const { ui, running, start, stop } = useVolunteer();
  const { clerkUserId, ready: identityReady, getToken } = useVolunteerIdentity();
  const [wallet, setWallet] = useState("");
  const [cpu, setCpu] = useState<"low" | "medium" | "high">("medium");
  const [walletMsg, setWalletMsg] = useState<string | null>(null);
  const [online, setOnline] = useState<boolean | null>(null);
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const checkHealth = () => api.health()
      .then((health) => { if (!cancelled) setOnline(health.ok); })
      .catch(() => { if (!cancelled) setOnline(false); });
    checkHealth();
    const interval = setInterval(checkHealth, 5000);
    try {
      const saved = localStorage.getItem("vc.wallet");
      if (saved) setWallet(saved);
    } catch {
      // Özel pencere gibi kalıcı depolamanın kapalı olduğu durumlarda adres bellekte kalır.
    }
    return () => { cancelled = true; clearInterval(interval); };
  }, []);

  async function connectWallet() {
    setWalletMsg("Opening Phantom…");
    try {
      const { address } = await connectPhantom();
      setWallet(address);
      try { localStorage.setItem("vc.wallet", address); } catch { /* kalıcılık isteğe bağlı */ }
      setWalletMsg(`Phantom connected: ${short(address)} (Devnet)`);
    } catch (error) {
      setWalletMsg(error instanceof Error ? error.message : String(error));
    }
  }

  async function begin() {
    const address = wallet.trim();
    if (address && !WALLET_RE.test(address)) {
      setWalletMsg("This doesn't look like a Solana address. Fix it or leave the field empty.");
      return;
    }
    setStarting(true);
    try {
      const workerId = await createWorkerId(clerkUserId);
      start({ cpu, wallet: WALLET_RE.test(address) ? address : null, workerId, getAuthToken: async () => (await getToken()) ?? null, accountId: clerkUserId, impl: "wasm" });
    } catch (error) {
      setWalletMsg(error instanceof Error ? error.message : "Could not create worker identity.");
    } finally {
      setStarting(false);
    }
  }

  const workerConnected = running && ui.connCls === "ok";
  const networkHealthy = running ? workerConnected : online === true;
  const networkLabel = workerConnected
    ? "Worker connected and requesting work"
    : running
      ? "HTTP ready; connecting worker"
      : online
        ? "Online and accepting work"
        : online === false
          ? "Currently unavailable"
          : "Checking connection";

  return (
    <div className="mx-auto max-w-6xl space-y-8">
      <section className="grid gap-10 py-4 lg:grid-cols-[1fr_.88fr] lg:items-center lg:py-8">
        <div className="space-y-5">
          <span className="eyebrow"><Activity /> Volunteer compute network</span>
          <h1 className="text-balance text-4xl font-semibold tracking-[-0.045em] sm:text-6xl">Turn your idle power<br />into a <span className="text-primary">shared outcome</span>.</h1>
          <p className="max-w-2xl text-base leading-7 text-muted-foreground sm:text-lg">
            While your browser is open it takes small, verifiable tasks. You set the resource limit;
            stop whenever you want and watch your contribution live.
          </p>
          <div className="grid max-w-xl grid-cols-3 gap-3 pt-2">
            <HeroMetric icon={ShieldCheck} label="Safe" value="Isolated" />
            <HeroMetric icon={Gauge} label="Controlled" value="You choose" />
            <HeroMetric icon={CircleDollarSign} label="Payment" value="Devnet" />
          </div>
        </div>
        <ComputeNetwork running={running} connected={workerConnected} done={ui.done} />
      </section>

      <div className="flex flex-wrap items-center justify-between gap-3 border-y py-4">
        <div className="flex items-center gap-3">
          <span className={cn("h-2.5 w-2.5 rounded-full", networkHealthy ? "pulse-soft bg-emerald-500" : running ? "bg-amber-500" : online === false ? "bg-destructive" : "bg-muted-foreground")} />
          <div>
            <p className="text-sm font-medium">Coordinator network</p>
            <p className="text-xs text-muted-foreground">{networkLabel}</p>
          </div>
        </div>
        <Badge variant={networkHealthy ? "success" : !running && online === false ? "destructive" : "secondary"}>{workerConnected ? "worker connected" : running ? "connecting" : online ? "HTTP ready" : online === false ? "offline" : "checking"}</Badge>
      </div>

      {!running ? (
        <div className="grid gap-6 lg:grid-cols-[1fr_.72fr]">
          <Card className="overflow-hidden">
            <CardHeader className="border-b bg-muted/25">
              <CardTitle className="flex items-center gap-2 text-xl"><Cpu className="text-primary" /> Contribution settings</CardTitle>
              <CardDescription>Set your resource and payment preferences before requesting work.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-6 pt-6">
              <div className="space-y-2">
                <Label className="flex items-center gap-2"><Wallet size={15} /> Payment address <span className="font-normal text-muted-foreground">(optional)</span></Label>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <Input value={wallet} onChange={(event) => setWallet(event.target.value)} placeholder="Solana Devnet address" />
                  <Button variant="outline" onClick={connectWallet} className="shrink-0">Connect Phantom</Button>
                </div>
                {walletMsg && <p className="text-sm text-muted-foreground">{walletMsg}</p>}
              </div>

              <div className="space-y-2">
                <Label>Compute limit</Label>
                <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Compute limit">
                  {(["low", "medium", "high"] as const).map((level) => {
                    const text = { low: ["Low", "5 s gap"], medium: ["Balanced", "1 s gap"], high: ["High", "no gap"] }[level];
                    return (
                      <button key={level} type="button" role="radio" aria-checked={cpu === level} onClick={() => setCpu(level)} className={cn("rounded-xl border p-3 text-left transition", cpu === level ? "border-primary bg-primary/10 ring-1 ring-primary" : "bg-background hover:border-primary/40")}>
                        <span className="block text-sm font-semibold">{text[0]}</span>
                        <span className="text-xs text-muted-foreground">{text[1]}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <Button onClick={begin} disabled={!online || !identityReady || starting} size="lg" className="w-full"><Radio /> {starting ? "Preparing worker…" : "Request work and start contributing"}</Button>
            </CardContent>
          </Card>

          <Card className="bg-foreground text-background dark:bg-card dark:text-foreground">
            <CardHeader><CardTitle>How it works</CardTitle></CardHeader>
            <CardContent className="space-y-5">
              <FlowStep index="01" title="Connect" text="Your browser opens a secure WebSocket connection to the coordinator." />
              <FlowStep index="02" title="Request work" text="You're announced as available and the next task is assigned automatically." />
              <FlowStep index="03" title="Verify and complete" text="The WASM task runs isolated; the result is verified by the coordinator." />
            </CardContent>
          </Card>
        </div>
      ) : (
        <Card className="overflow-hidden border-primary/30">
          <CardHeader className="border-b bg-primary/5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <CardTitle className="flex items-center gap-2 text-xl"><span className={cn("h-2.5 w-2.5 rounded-full", workerConnected ? "pulse-soft bg-primary" : "bg-amber-500")} /> {workerConnected ? "Worker connected" : "Connecting worker"}</CardTitle>
                <CardDescription className="mt-1">{workerConnected ? "Work requested; it will start automatically when the coordinator assigns a new task." : "Waiting for the coordinator WebSocket connection. If it can't connect, the target address is shown below."}</CardDescription>
              </div>
              <Badge variant={ui.connCls === "ok" ? "success" : ui.connCls === "err" ? "destructive" : "secondary"}>{ui.conn}</Badge>
            </div>
          </CardHeader>
          <CardContent className="space-y-6 pt-6">
            <ConnectionRail connected={workerConnected} running={running} />
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <SessionMetric icon={Radio} label="Queue status" value={ui.state} />
              <SessionMetric icon={CheckCircle2} label="Completed" value={String(ui.done)} />
              <SessionMetric icon={Cpu} label="Worker ID" value={short(ui.workerId)} />
              <SessionMetric icon={Gauge} label="Runtime" value={ui.impl.toUpperCase()} />
            </div>
            <div className="rounded-xl border bg-muted/30 p-4 text-sm"><span className="font-medium">Last task</span><span className="ml-2 text-muted-foreground">{ui.last}</span></div>
            <Button variant="outline" onClick={stop} className="w-full border-destructive/30 text-destructive hover:bg-destructive/10"><Pause /> Stop contributing</Button>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function HeroMetric({ icon: Icon, label, value }: { icon: typeof Cpu; label: string; value: string }) {
  return <div className="metric-card"><Icon className="mb-3 text-primary" size={19} /><span className="block text-xs text-muted-foreground">{label}</span><span className="text-sm font-semibold">{value}</span></div>;
}

function SessionMetric({ icon: Icon, label, value }: { icon: typeof Cpu; label: string; value: string }) {
  return <div className="metric-card min-w-0"><Icon className="mb-3 text-primary" size={18} /><div className="text-xs text-muted-foreground">{label}</div><div className="mt-1 truncate text-sm font-semibold" title={value}>{value}</div></div>;
}

function FlowStep({ index, title, text }: { index: string; title: string; text: string }) {
  return <div className="flex gap-3"><span className="font-mono text-xs text-primary">{index}</span><div><p className="text-sm font-semibold">{title}</p><p className="mt-1 text-sm leading-6 opacity-65">{text}</p></div></div>;
}
