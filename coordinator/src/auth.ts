import type { IncomingMessage } from "node:http";

export interface AuthenticatedIdentity {
  clerkUserId: string;
  email: string | null;
  operator: boolean;
}

function config() {
  return {
    url: (process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").replace(/\/$/, ""),
    publicKey: process.env.SUPABASE_PUBLISHABLE_KEY
      ?? process.env.SUPABASE_PUBLIC_KEY
      ?? process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
      ?? process.env.SUPABASE_ANON_KEY
      ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
      ?? "",
  };
}

function jwtClaims(token: string): Record<string, unknown> | null {
  try {
    const part = token.split(".")[1];
    if (!part) return null;
    return JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** Clerk token'ını Supabase third-party auth üzerinden doğrular; yalnızca doğrulanmış sub döner. */
export async function authenticateToken(token: string): Promise<AuthenticatedIdentity | null> {
  const { url, publicKey } = config();
  const claims = jwtClaims(token);
  const sub = typeof claims?.sub === "string" ? claims.sub : "";
  if (!url || !publicKey || !/^user_[A-Za-z0-9]+$/.test(sub)) return null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const response = await fetch(
        `${url}/rest/v1/operators?select=role,active&clerk_user_id=eq.${encodeURIComponent(sub)}&active=eq.true`,
        {
          headers: { apikey: publicKey, authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(5_000),
        },
      );
      if (!response.ok) {
        if (response.status < 500 || attempt === 3) return null;
      } else {
        const rows = (await response.json()) as unknown;
        if (!Array.isArray(rows)) return null;
        const email = typeof claims?.email === "string"
          ? claims.email
          : typeof claims?.primary_email_address === "string" ? claims.primary_email_address : null;
        return { clerkUserId: sub, email, operator: rows.length > 0 };
      }
    } catch {
      if (attempt === 3) return null;
    }
    await new Promise((resolve) => setTimeout(resolve, 250 * attempt));
  }
  return null;
}

export async function authenticateRequest(req: IncomingMessage): Promise<AuthenticatedIdentity | null> {
  const auth = req.headers.authorization;
  if (typeof auth !== "string") return null;
  const match = auth.match(/^Bearer\s+(\S+)$/);
  return match ? authenticateToken(match[1]) : null;
}

