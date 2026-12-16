import { buildPushPayload } from "@block65/webcrypto-web-push";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Database } from "@/integrations/supabase/types";
import type { SharedState } from "./shared-state-access";
import { derivePushEvents, isAllowedPushEndpoint, type PushKind } from "./push-events";

type Subscription = Database["public"]["Tables"]["push_subscriptions"]["Row"];
type SigningKey = Database["public"]["Tables"]["push_vapid_keys"]["Row"];
const SUBJECT = "https://koinonia-hub-sjc.lovable.app";

export async function assertPushAccountActive(userId: string) {
  const [roles, removed] = await Promise.all([
    supabaseAdmin.from("user_roles").select("role").eq("user_id", userId),
    supabaseAdmin.from("member_removals").select("id").eq("user_id", userId).limit(1),
  ]);
  if (roles.error || removed.error || !roles.data?.length || removed.data?.length) {
    throw new Error("Conta sem acesso às notificações");
  }
}

const base64url = (data: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(data))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export async function getSigningKey(create = false): Promise<SigningKey | null> {
  const read = () => supabaseAdmin.from("push_vapid_keys").select("*").eq("id", "singleton").maybeSingle();
  const { data, error } = await read();
  if (error) throw new Error("A configuração de notificações ainda não está disponível no servidor");
  if (data || !create) return data;
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  if (!jwk.d) throw new Error("Não foi possível configurar as notificações");
  const publicKey = base64url(await crypto.subtle.exportKey("raw", pair.publicKey));
  // First writer wins; concurrent requests do not rotate an existing key.
  const insert = await supabaseAdmin.from("push_vapid_keys").upsert(
    { id: "singleton", public_key: publicKey, private_key: jwk.d },
    { onConflict: "id", ignoreDuplicates: true },
  );
  if (insert.error) throw new Error("Não foi possível configurar as notificações");
  const saved = await read();
  if (saved.error || !saved.data) throw new Error("A configuração de notificações não está disponível");
  return saved.data;
}

export async function sendPush(row: Subscription, key: SigningKey, kind: PushKind) {
  if (!isAllowedPushEndpoint(row.endpoint)) return false;
  try {
    const payload = await buildPushPayload(
      { data: { kind }, options: { ttl: kind === "test" ? 60 : 3600, urgency: "normal" } },
      { endpoint: row.endpoint, expirationTime: null, keys: { p256dh: row.p256dh, auth: row.auth_key } },
      { subject: SUBJECT, publicKey: key.public_key, privateKey: key.private_key },
    );
    const response = await fetch(row.endpoint, { ...payload, redirect: "error", signal: AbortSignal.timeout(4500) });
    if (response.status === 404 || response.status === 410) {
      await supabaseAdmin.from("push_subscriptions").delete()
        .eq("endpoint", row.endpoint).eq("user_id", row.user_id).eq("updated_at", row.updated_at);
    }
    return response.ok;
  } catch {
    // Never log subscription endpoints or keys.
    return false;
  }
}

/** Best effort, invoked only after an authorized shared-state save succeeds. */
export async function dispatchChurchPush(before: SharedState, after: SharedState, actorId: string) {
  try {
    // Compare persisted records only. No outbound requests if there are no relevant changes.
    if (!["schedules", "notices", "mediaRequests", "mediaMessages", "events"].some(
      field => JSON.stringify(before[field]) !== JSON.stringify(after[field]),
    )) return;
    const key = await getSigningKey();
    if (!key) return;
    const [devices, roleRows, removals] = await Promise.all([
      supabaseAdmin.from("push_subscriptions").select("*").limit(1000),
      supabaseAdmin.from("user_roles").select("user_id,role").limit(1000),
      supabaseAdmin.from("member_removals").select("user_id").limit(1000),
    ]);
    if (devices.error || roleRows.error || removals.error || !devices.data?.length) return;
    const removed = new Set(removals.data.map(r => r.user_id));
    const roles = new Map<string, Set<"admin" | "moderator" | "member">>();
    for (const row of roleRows.data) {
      if (removed.has(row.user_id)) continue;
      const set = roles.get(row.user_id) ?? new Set<"admin" | "moderator" | "member">();
      set.add(row.role);
      roles.set(row.user_id, set);
    }
    const targets = derivePushEvents(before, after, actorId, roles);
    const eligible = devices.data.filter(d => targets.has(d.user_id));
    // Bound concurrency and never fail the underlying data save because of push delivery.
    for (let i = 0; i < eligible.length; i += 20) {
      await Promise.allSettled(eligible.slice(i, i + 20).map(d => sendPush(d, key, targets.get(d.user_id)!)));
    }
  } catch {
    // Existing data operations must still work before the additive migration is applied.
    console.warn("Web Push unavailable; shared state was saved");
  }
}
