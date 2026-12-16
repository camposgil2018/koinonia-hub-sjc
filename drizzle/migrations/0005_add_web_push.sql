-- Additive only. Existing accounts, roles and shared church data are unchanged.
-- Private web push registration and signing keys: Data API access is server-only.
CREATE TABLE IF NOT EXISTS public.push_vapid_keys (
  id text PRIMARY KEY CHECK (id = 'singleton'),
  public_key text NOT NULL,
  private_key text NOT NULL
);
--> statement-breakpoint
ALTER TABLE public.push_vapid_keys ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON TABLE public.push_vapid_keys FROM PUBLIC, anon, authenticated, service_role;
--> statement-breakpoint
GRANT SELECT, INSERT ON TABLE public.push_vapid_keys TO service_role;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  endpoint text PRIMARY KEY CHECK (length(endpoint) <= 2048),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  p256dh text NOT NULL CHECK (length(p256dh) = 87),
  auth_key text NOT NULL CHECK (length(auth_key) = 22),
  updated_at timestamptz NOT NULL DEFAULT now(),
  last_test_at timestamptz
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS push_subscriptions_user_id_idx ON public.push_subscriptions(user_id);
--> statement-breakpoint
ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON TABLE public.push_subscriptions FROM PUBLIC, anon, authenticated, service_role;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.push_subscriptions TO service_role;
