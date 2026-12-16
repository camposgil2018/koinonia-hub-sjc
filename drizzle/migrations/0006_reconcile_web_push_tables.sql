-- Reconciliação aditiva e idempotente das estruturas privadas de Web Push.
CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  endpoint text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  p256dh text NOT NULL,
  auth_key text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  last_test_at timestamptz,
  CONSTRAINT push_subscriptions_endpoint_length CHECK (length(endpoint) <= 2048),
  CONSTRAINT push_subscriptions_p256dh_length CHECK (length(p256dh) = 87),
  CONSTRAINT push_subscriptions_auth_key_length CHECK (length(auth_key) = 22)
);

CREATE TABLE IF NOT EXISTS public.push_vapid_keys (
  id text PRIMARY KEY,
  public_key text NOT NULL,
  private_key text NOT NULL,
  CONSTRAINT push_vapid_keys_singleton CHECK (id = 'singleton')
);

CREATE INDEX IF NOT EXISTS push_subscriptions_user_id_idx
  ON public.push_subscriptions (user_id);

ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.push_vapid_keys ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.push_subscriptions, public.push_vapid_keys
  FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.push_subscriptions TO service_role;
GRANT SELECT, INSERT ON TABLE public.push_vapid_keys TO service_role;