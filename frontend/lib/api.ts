// Coordinator HTTP API için tipli sarmalayıcılar.
// Üretimde (statik export, coordinator sunar) ve dev'de (next rewrites vekili) API same-origin'dir;
// bu yüzden taban yol boştur ("/..."). Gerekirse NEXT_PUBLIC_COORDINATOR_URL ile override edilebilir.
const BASE = (process.env.NEXT_PUBLIC_COORDINATOR_URL ?? "").replace(/\/$/, "");

/** Coordinator üzerindeki mutlak/aynı-origin URL. Ödeme katmanı da bu adresi kullanır. */
export function coordinatorUrl(path: string): string {
  const normalized = path.startsWith("/") ? path : `/${path}`;
  return `${BASE}${normalized}`;
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const target = coordinatorUrl(path);
  const method = (init?.method ?? "GET").toUpperCase();
  let res: Response | null = null;
  let networkError: unknown;
  const attempts = method === "GET" ? 3 : 1;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      res = await fetch(target, {
        ...init,
        headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
      });
      break;
    } catch (error) {
      networkError = error;
      if (attempt < attempts) await new Promise((resolve) => setTimeout(resolve, 350 * attempt));
    }
  }
  if (!res) {
    const base = BASE || (typeof location !== "undefined" ? location.origin : "coordinator");
    throw new ApiError(`Coordinator is unreachable at ${base}. The Railway backend may be offline or redeploying.`, 0, networkError);
  }
  const text = await res.text();
  const body = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const msg = (body && typeof body === "object" && "error" in body && (body as { error?: string }).error) || `status ${res.status}`;
    throw new ApiError(msg, res.status, body);
  }
  return body as T;
}

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly body: unknown) {
    super(message);
    this.name = "ApiError";
  }
}

// ---- Tipler (coordinator yanıtlarının kullanılan alt kümesi) ----
export interface Quote {
  cap: number;
  capAtomic: number;
  perTaskAtomic?: number;
}
export interface AgentInfo {
  llm: boolean;
  buyerAvailable: boolean;
  local: boolean;
}
export interface DemoInfo {
  payment: unknown;
  buyer: string | null;
  buyerAvailable: boolean;
  volunteerUrls: string[];
}
export interface Plan {
  planId: string;
  prompt: string;
  maxUsdc: number;
  maxAtomic: number;
  dag: { version: number; jobId?: string; tasks: unknown[] };
  quote: Quote;
  withinBudget: boolean;
  explanation: string;
  planner: "llm" | "rules";
  options: { scheduler: string; verifier: string };
  jobId?: string | null;
}
export interface Payout {
  kind: "worker" | "refund";
  payee: string;
  recipient: string | null;
  units: number | null;
  amountAtomic: number;
  status: string;
  transaction: string | null;
}
export interface Job {
  jobId: string;
  status: "RUNNING" | "COMPLETED" | "FAILED" | string;
  scheduler: string;
  verifier: string;
  source: string;
  submittedAt: number;
  completedAt: number | null;
  spotchecks: number;
  payment: {
    capAtomic: number;
    transaction: string | null;
    payer: string | null;
    realizedAtomic: number | null;
    refundDueAtomic: number | null;
    refundTransaction: string | null;
    payouts?: Payout[];
  } | null;
  tasks: { id: string; module: string; state: string }[];
}
export interface Replica {
  replicaId: number;
  task: string | null;
  spot: boolean;
  workerId: string | null;
  state: string;
  paid: boolean;
}
export interface ExampleSummary {
  name: string;
  jobId: string | null;
  tasks: number;
}

export interface Worker {
  id: string;
  busy: boolean;
  available: boolean;
  reputation: number;
  trusted: boolean;
  flagged: boolean;
  caught: number;
  deviceClass: string;
  wallet: string | null;
  speedEma?: number | null;
  lastSeen?: number;
  doing: { spot: boolean; jobId: string | null; task?: string | null; module?: string | null } | null;
}

export interface AdmissionProfile {
  alreadyOperator: boolean;
  eligible: boolean;
  standards: {
    minVerifiedTasks: number;
    minCorrectEvents: number;
    minReputation: number;
    minTenureDays: number;
    maxFailures: number;
    walletRequired: boolean;
  };
  metrics: {
    workers: number;
    verifiedTasks: number;
    correctEvents: number;
    failures: number;
    reputation: number;
    alpha: number;
    beta: number;
    tenureDays: number;
    walletConnected: boolean;
  };
  criteria: {
    key: string;
    label: string;
    current: number | boolean;
    required: number | boolean;
    passed: boolean;
  }[];
  application: null | {
    id: string;
    status: "not_eligible" | "qualified_pending_review" | "review_not_approved" | "qualified_pending_activation" | "approved" | string;
    motivation: string;
    review: Record<string, unknown> | null;
    createdAt: number;
    reviewedAt: number | null;
  };
}

// Sunucu alıcısı (/demo/buy) ve Phantom akışının ortak adım biçimi.
export interface BuyStep {
  t: number;
  kind: string;
  detail: Record<string, unknown>;
}
export interface ServerBuyResult {
  ok: boolean;
  status: number;
  steps: BuyStep[];
  jobId?: string;
  transaction?: string;
  payer?: string;
  error?: string;
  uncertain?: boolean;
}

export const api = {
  health: () => req<{ ok: boolean }>("/health"),
  cbom: () => req<{ components?: unknown[]; metadata?: unknown }>("/cbom"),
  examples: () => req<ExampleSummary[]>("/examples"),
  example: (name: string) => req<unknown>(`/examples/${name}`),
  quote: (dag: unknown, query = "") => req<{ quote: Quote; payment: unknown }>(`/quote${query}`, { method: "POST", body: JSON.stringify(dag) }),
  job: (id: string) => req<Job>(`/jobs/${id}`),
  replicas: (id: string) => req<Replica[]>(`/jobs/${id}/replicas`),
  modules: () => req<{ bundleHash: string; modules: unknown[] }>("/modules"),
  workers: () => req<Worker[]>("/workers"),
  demoInfo: () => req<DemoInfo>("/demo/info"),
  demoBuy: (dag: unknown, query = "") => req<ServerBuyResult>(`/demo/buy${query}`, { method: "POST", body: JSON.stringify(dag) }),
  operatorAdmission: {
    me: (token: string) => req<AdmissionProfile>("/operator-applications/me", { headers: { authorization: `Bearer ${token}` } }),
    apply: (body: { motivation: string; displayName?: string }, token: string) =>
      req<AdmissionProfile>("/operator-applications/me", {
        method: "POST",
        headers: { authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
      }),
  },

  agent: {
    info: () => req<AgentInfo>("/agent/info"),
    // token: canlıda ajan ucu operatör girişiyle açılır (Clerk oturum token'ı; local'de boş bırakılır).
    plan: (body: { prompt: string; maxUsdc: number; scheduler?: string; verifier?: string }, token?: string | null) =>
      req<Plan>("/agent/plan", { method: "POST", body: JSON.stringify(body), headers: token ? { authorization: `Bearer ${token}` } : undefined }),
    get: (planId: string, token?: string | null) =>
      req<Plan>(`/agent/plans/${planId}`, token ? { headers: { authorization: `Bearer ${token}` } } : undefined),
    approve: (planId: string) =>
      req<{ ok?: boolean; jobId?: string; paid?: boolean; transaction?: string; payer?: string }>(
        "/agent/approve",
        { method: "POST", body: JSON.stringify({ planId }) },
      ),
  },
};
