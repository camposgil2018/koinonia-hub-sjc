import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { Json } from "@/integrations/supabase/types";
import {
  filterSharedStateForMember,
  mergeMemberSharedState,
  prepareSharedState,
  type SharedState,
} from "./shared-state-access";

async function getLeadershipAccess(userId: string) {
  // Check the authoritative role table on the server instead of relying on
  // the has_role RPC, which can misclassify leaders if it is stale/unavailable.
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await supabaseAdmin
    .from("user_roles")
    .select("role")
    .eq("user_id", userId);

  if (error) {
    console.error("Leadership role lookup failed");
    throw new Error("Não foi possível verificar as permissões da conta");
  }

  const roles = new Set((data ?? []).map((item) => item.role));
  return { isAdmin: roles.has("admin"), isModerator: roles.has("moderator") };
}

async function assertAccountActive(userId: string) {
  // A deleted user's bearer can remain cryptographically valid until expiry.
  // Check the removal registry before every privileged read or write.
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await supabaseAdmin
    .from("member_removals")
    .select("id")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) {
    console.error("Member removal status lookup failed");
    throw new Error("Não foi possível validar o acesso da conta");
  }
  if (data) throw new Error("Esta conta foi removida e não possui mais acesso");
}

const stateInput = z.object({
  state: z
    .record(z.string(), z.unknown())
    .refine((value) => JSON.stringify(value).length <= 4_000_000),
});

export const getSharedState = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAccountActive(context.userId);
    const { isAdmin, isModerator } = await getLeadershipAccess(context.userId);

    if (isAdmin || isModerator) {
      const { data, error } = await context.supabase
        .from("app_state")
        .select("state_json")
        .eq("id", "singleton")
        .maybeSingle();
      if (error) {
        console.error("Shared state read failed");
        throw new Error("Não foi possível carregar os dados compartilhados");
      }
      return data ? (prepareSharedState(data.state_json as SharedState) as Json) : null;
    }

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await supabaseAdmin
      .from("app_state")
      .select("state_json")
      .eq("id", "singleton")
      .maybeSingle();
    if (error) {
      console.error("Filtered shared state read failed");
      throw new Error("Não foi possível carregar os dados compartilhados");
    }
    return data
      ? (filterSharedStateForMember(data.state_json as SharedState, context.userId) as Json)
      : null;
  });

export const saveSharedState = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(stateInput)
  .handler(async ({ data, context }) => {
    await assertAccountActive(context.userId);
    const { isAdmin, isModerator } = await getLeadershipAccess(context.userId);
    const submitted = prepareSharedState(data.state);

    if (isAdmin || isModerator) {
      // Capture the last persisted state. A failure in push preparation must not
      // block the original authorized data write.
      const { data: previous } = await context.supabase.from("app_state")
        .select("state_json").eq("id", "singleton").maybeSingle();
      const { data: updated, error } = await context.supabase
        .from("app_state")
        .update({ state_json: submitted as never, updated_at: new Date().toISOString() })
        .eq("id", "singleton")
        .select("id")
        .single();
      if (error || !updated) {
        console.error("Leadership shared state write failed", error?.code);
        throw new Error("Não foi possível salvar os dados compartilhados");
      }
      if (previous) {
        try {
          const { dispatchChurchPush } = await import("./web-push.server");
          await dispatchChurchPush(previous.state_json as SharedState, submitted, context.userId);
        } catch { /* push failure must not fail an already-saved mutation */ }
      }
      return { ok: true };
    }

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: current, error: readError } = await supabaseAdmin
      .from("app_state")
      .select("state_json")
      .eq("id", "singleton")
      .maybeSingle();
    if (readError || !current) {
      console.error("Member shared state source read failed");
      throw new Error("Não foi possível salvar os dados compartilhados");
    }

    let merged: SharedState;
    try {
      merged = mergeMemberSharedState(current.state_json as SharedState, submitted, context.userId);
    } catch (error) {
      console.error("Member state validation failed", error instanceof Error ? error.message : "unknown");
      throw new Error("A alteração contém dados inválidos ou fora do seu acesso");
    }

    const { data: updated, error } = await supabaseAdmin
      .from("app_state")
      .update({ state_json: merged as never, updated_at: new Date().toISOString() })
      .eq("id", "singleton")
      .select("id")
      .single();
    if (error || !updated) {
      console.error("Member shared state write failed", error?.code);
      throw new Error("Não foi possível salvar os dados compartilhados");
    }
    try {
      const { dispatchChurchPush } = await import("./web-push.server");
      await dispatchChurchPush(current.state_json as SharedState, merged, context.userId);
    } catch { /* push failure must not fail an already-saved mutation */ }
    return { ok: true };
  });
