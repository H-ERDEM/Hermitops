"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useUser } from "@clerk/clerk-react";
import { Check, Circle, Cpu, Loader2, LockKeyhole, ShieldCheck, Sparkles } from "lucide-react";
import { api, type AdmissionProfile } from "@/lib/api";
import { useVolunteerIdentity } from "@/components/VolunteerIdentity";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const STATUS: Record<string, { label: string; tone: "success" | "secondary" | "destructive" }> = {
  approved: { label: "Approved — operator access active", tone: "success" },
  qualified_pending_activation: { label: "Qualified — activation configuration pending", tone: "secondary" },
  qualified_pending_review: { label: "Qualified — AI review pending", tone: "secondary" },
  review_not_approved: { label: "AI review not approved — you can reapply", tone: "destructive" },
  not_eligible: { label: "Standards not met yet", tone: "destructive" },
};

export default function AccessPage() {
  const { getToken } = useVolunteerIdentity();
  const { user } = useUser();
  const [profile, setProfile] = useState<AdmissionProfile | null>(null);
  const [motivation, setMotivation] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error("Your session token could not be read. Sign in again.");
      const next = await api.operatorAdmission.me(token);
      setProfile(next);
      setMotivation(next.application?.motivation ?? "");
      setDisplayName(user?.fullName ?? "");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [getToken, user?.fullName]);

  useEffect(() => { void load(); }, [load]);

  async function apply() {
    setSubmitting(true); setError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error("Your session expired. Sign in again.");
      setProfile(await api.operatorAdmission.apply({ motivation, displayName }, token));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="mx-auto max-w-6xl space-y-8">
      <section className="grid gap-8 lg:grid-cols-[1fr_.8fr] lg:items-end">
        <div className="space-y-4">
          <span className="eyebrow"><Sparkles /> Network role transition</span>
          <h1 className="text-balance text-4xl font-semibold tracking-[-0.04em] sm:text-5xl">From verified worker to operator.</h1>
          <p className="max-w-2xl text-lg leading-8 text-muted-foreground">
            Promotion is based on public contribution standards. Objective network evidence is checked first; the LLM can only review responsibility and motivation after every hard requirement passes.
          </p>
        </div>
        <Card className="border-primary/25 bg-primary/5">
          <CardHeader><CardTitle className="flex items-center gap-2 text-lg"><LockKeyhole size={18} /> Bounded AI review</CardTitle></CardHeader>
          <CardContent className="text-sm leading-6 text-muted-foreground">The model cannot lower thresholds or invent contribution history. Every decision and the metrics used for it are recorded.</CardContent>
        </Card>
      </section>

      {loading ? (
        <div className="flex min-h-64 items-center justify-center gap-3 text-muted-foreground"><Loader2 className="animate-spin text-primary" /> Reading network evidence…</div>
      ) : error && !profile ? (
        <Card className="border-destructive/30"><CardContent className="space-y-4 py-8"><p className="text-destructive">{error}</p><Button variant="outline" onClick={() => void load()}>Retry connection</Button></CardContent></Card>
      ) : profile ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {profile.criteria.map((criterion) => (
              <Card key={criterion.key} className={criterion.passed ? "border-primary/25" : ""}>
                <CardContent className="flex items-start gap-3 p-5">
                  <span className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${criterion.passed ? "bg-primary text-primary-foreground" : "border text-muted-foreground"}`}>
                    {criterion.passed ? <Check size={14} /> : <Circle size={12} />}
                  </span>
                  <div><p className="text-sm font-semibold">{criterion.label}</p><p className="mt-1 text-sm text-muted-foreground">{formatValue(criterion.current, criterion.key)} / {formatValue(criterion.required, criterion.key)}</p></div>
                </CardContent>
              </Card>
            ))}
          </div>

          <div className="grid gap-6 lg:grid-cols-[.8fr_1.2fr]">
            <Card>
              <CardHeader><CardTitle className="flex items-center gap-2"><Cpu size={18} /> Evidence summary</CardTitle><CardDescription>Combined across workers cryptographically bound to your Clerk session.</CardDescription></CardHeader>
              <CardContent className="space-y-3 text-sm">
                <Evidence label="Owned worker identities" value={String(profile.metrics.workers)} />
                <Evidence label="Reputation" value={`${(profile.metrics.reputation * 100).toFixed(2)}%`} />
                <Evidence label="Verified tasks" value={String(profile.metrics.verifiedTasks)} />
                <Evidence label="Positive checks" value={String(profile.metrics.correctEvents)} />
                <Evidence label="Failed checks" value={String(profile.metrics.failures)} />
                {profile.metrics.workers === 0 && <p className="rounded-lg border border-amber-500/25 bg-amber-500/10 p-3 text-amber-500">Start the worker once after this deployment so your account ownership can be verified.</p>}
              </CardContent>
            </Card>

            <Card className="overflow-hidden">
              <CardHeader className="border-b bg-muted/20">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div><CardTitle>Operator application</CardTitle><CardDescription className="mt-1">Submit when all objective standards are green.</CardDescription></div>
                  {profile.alreadyOperator ? <Badge variant="success">active operator</Badge> : profile.application ? <Badge variant={STATUS[profile.application.status]?.tone ?? "secondary"}>{STATUS[profile.application.status]?.label ?? profile.application.status}</Badge> : null}
                </div>
              </CardHeader>
              <CardContent className="space-y-5 pt-6">
                {profile.alreadyOperator || profile.application?.status === "approved" ? (
                  <div className="space-y-4"><div className="flex items-center gap-3 rounded-xl bg-primary/10 p-4"><ShieldCheck className="text-primary" /><div><p className="font-semibold">Operator access is active</p><p className="text-sm text-muted-foreground">You can now create, fund and monitor distributed jobs.</p></div></div><Link href="/operator"><Button className="w-full">Open operator console</Button></Link></div>
                ) : (
                  <>
                    <div className="space-y-2"><Label htmlFor="display-name">Display name</Label><Input id="display-name" value={displayName} onChange={(e) => setDisplayName(e.target.value)} maxLength={100} /></div>
                    <div className="space-y-2"><Label htmlFor="motivation">Why do you want to operate the network?</Label><textarea id="motivation" value={motivation} onChange={(e) => setMotivation(e.target.value)} maxLength={1200} rows={6} placeholder="Describe how you will handle jobs, budgets, verification and security…" className="flex w-full rounded-xl border bg-background px-3 py-2 text-sm outline-none ring-offset-background placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring" /><p className="text-xs text-muted-foreground">Minimum 40 characters. Do not include secrets or private keys.</p></div>
                    {profile.application?.review && <div className="rounded-xl border bg-muted/25 p-4 text-sm"><p className="font-medium">Latest review</p><p className="mt-1 text-muted-foreground">{String(profile.application.review.reason ?? "Review recorded.")}</p></div>}
                    {error && <p className="text-sm text-destructive">{error}</p>}
                    <Button onClick={apply} disabled={!profile.eligible || motivation.trim().length < 40 || submitting} className="w-full">{submitting ? <><Loader2 className="animate-spin" /> Reviewing application…</> : "Submit for operator review"}</Button>
                    {!profile.eligible && <p className="text-center text-xs text-muted-foreground">Application unlocks automatically when every public standard is met.</p>}
                  </>
                )}
              </CardContent>
            </Card>
          </div>
        </>
      ) : null}
    </div>
  );
}

function formatValue(value: number | boolean, key: string): string {
  if (typeof value === "boolean") return value ? "yes" : "no";
  if (key === "reputation") return `${(value * 100).toFixed(1)}%`;
  if (key === "tenureDays") return value.toFixed(1);
  return String(Math.round(value));
}

function Evidence({ label, value }: { label: string; value: string }) {
  return <div className="flex items-center justify-between gap-4 border-b pb-3 last:border-0 last:pb-0"><span className="text-muted-foreground">{label}</span><span className="font-semibold">{value}</span></div>;
}

