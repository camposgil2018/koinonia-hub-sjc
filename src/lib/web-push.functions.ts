import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { isAllowedPushEndpoint } from "./push-events";

const endpoint = z.string().max(2048).refine(isAllowedPushEndpoint);
const endpointInput = z.object({ endpoint });
const deviceInput = endpointInput.extend({
  p256dh: z.string().regex(/^[A-Za-z0-9_-]{87}$/),
  auth: z.string().regex(/^[A-Za-z0-9_-]{22}$/),
});

export const webPushKey = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { assertPushAccountActive, getSigningKey } = await import("./web-push.server");
    await assertPushAccountActive(context.userId);
    const key = await getSigningKey(true);
    return { publicKey: key!.public_key };
  });

export const webPushStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(endpointInput)
  .handler(async ({ context, data }) => {
    const { assertPushAccountActive } = await import("./web-push.server");
    await assertPushAccountActive(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: row, error } = await supabaseAdmin.from("push_subscriptions").select("endpoint")
      .eq("endpoint", data.endpoint).eq("user_id", context.userId).maybeSingle();
    if (error) throw new Error("Não foi possível verificar a inscrição");
    return { enabled: !!row };
  });

export const webPushSubscribe = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(deviceInput)
  .handler(async ({ context, data }) => {
    const { assertPushAccountActive } = await import("./web-push.server");
    await assertPushAccountActive(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: own, error: checkError } = await supabaseAdmin.from("push_subscriptions")
      .select("endpoint").eq("user_id", context.userId).limit(11);
    if (checkError) throw new Error("Não foi possível verificar os dispositivos");
    if (own.length >= 10 && !own.some(d => d.endpoint === data.endpoint)) {
      throw new Error("Limite de dispositivos atingido. Desative as notificações em outro dispositivo.");
    }
    const { error } = await supabaseAdmin.from("push_subscriptions").upsert({
      endpoint: data.endpoint, user_id: context.userId, p256dh: data.p256dh,
      auth_key: data.auth, updated_at: new Date().toISOString(),
    }, { onConflict: "endpoint" });
    if (error) throw new Error("Não foi possível registrar este dispositivo");
    return { enabled: true };
  });

export const webPushUnsubscribe = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(endpointInput)
  .handler(async ({ context, data }) => {
    // Allow logout cleanup even if the user has lost a role.
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.from("push_subscriptions").delete()
      .eq("endpoint", data.endpoint).eq("user_id", context.userId);
    if (error) throw new Error("Não foi possível remover a inscrição");
    return { enabled: false };
  });

export const webPushTest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(endpointInput)
  .handler(async ({ context, data }) => {
    const { assertPushAccountActive, getSigningKey, sendPush } = await import("./web-push.server");
    await assertPushAccountActive(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const cutoff = new Date(Date.now() - 30_000).toISOString();
    const { data: row, error } = await supabaseAdmin.from("push_subscriptions")
      .update({ last_test_at: new Date().toISOString() })
      .eq("endpoint", data.endpoint).eq("user_id", context.userId)
      .or(`last_test_at.is.null,last_test_at.lt.${cutoff}`).select("*").maybeSingle();
    if (error || !row) throw new Error("Dispositivo não inscrito ou aguarde 30 segundos para testar novamente");
    const key = await getSigningKey();
    if (!key || !(await sendPush(row, key, "test"))) throw new Error("Não foi possível enviar o teste. Reative as notificações.");
    return { accepted: true };
  });
