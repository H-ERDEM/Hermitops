# Worker → operator admissions

Promotion has two bounded stages:

1. Deterministic coordinator evidence must satisfy every public standard.
2. The configured Anthropic model reviews only operational responsibility and motivation. It cannot lower a threshold or change worker history.

Worker ownership is established when a signed-in browser opens its worker WebSocket. The Clerk session token is verified by Supabase third-party auth and only the verified Clerk user id is stored with the worker. The token itself is never persisted.

## Railway variables

Alongside the existing `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` and `ANTHROPIC_API_KEY`, add:

```text
SUPABASE_SERVICE_ROLE_KEY=<Supabase secret service-role key>
```

This key is server-only. Never use a `NEXT_PUBLIC_` prefix and never add it to Vercel.

Attach a Railway persistent volume and point the coordinator database at it, otherwise contribution history resets on deploy:

```text
DB_PATH=/data/coordinator.db
```

The service now creates a missing parent directory automatically. This prevents a crash when the mount directory has not been initialized, but persistence still requires a Railway volume mounted at `/data`.

Optional public-standard overrides:

```text
OPERATOR_MIN_VERIFIED_TASKS=25
OPERATOR_MIN_CORRECT_EVENTS=10
OPERATOR_MIN_REPUTATION=0.95
OPERATOR_MIN_TENURE_DAYS=7
OPERATOR_MAX_FAILURES=0
OPERATOR_WALLET_REQUIRED=1
```

Run `supabase/migrations/20261129_operator_admissions.sql` once so each `clerk_user_id` has a single authorization row. Existing RLS policies remain unchanged; promotion uses only the Railway-held service role.

