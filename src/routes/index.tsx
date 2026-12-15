import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Toaster } from "@/components/ui/sonner";
import { AppShell, type Tab } from "@/components/church/AppShell";
import { Dashboard } from "@/components/church/Dashboard";
import { Schedules } from "@/components/church/Schedules";
import { Agenda } from "@/components/church/Agenda";
import { Notices } from "@/components/church/Notices";
import { Bible } from "@/components/church/Bible";
import { Prayers } from "@/components/church/Prayers";
import { Media } from "@/components/church/Media";
import { People } from "@/components/church/People";
import { Members } from "@/components/church/Members";
import { Settings } from "@/components/church/Settings";
import { Auth } from "@/components/church/Auth";
import { useStore, loadSession, refreshSharedState } from "@/lib/church-store";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Hub Koinonia SJC — Gestão da Igreja" },
      {
        name: "description",
        content: "Gestão interna da igreja: escalas, agenda de eventos, avisos e dashboard.",
      },
      { property: "og:title", content: "Hub Koinonia SJC" },
      {
        property: "og:description",
        content: "Gestão interna da igreja: escalas, agenda de eventos, avisos e dashboard.",
      },
       { property: "og:type", content: "website" },
       { name: "twitter:card", content: "summary" },
    ],
    links: [
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,500;9..144,600;9..144,700&family=Inter:wght@400;500;600;700&display=swap",
      },
    ],
  }),
  component: Index,
});

function Index() {
  const [tab, setTab] = useState<Tab>("dashboard");
  const [ready, setReady] = useState(false);
  const [pending, setPending] = useState(false);
  const [gateError, setGateError] = useState(false);
  const currentUserId = useStore((s) => s.currentUserId);
  const users = useStore((s) => s.users);
  const me = users.find((u) => u.id === currentUserId);

  // sessão real do backend
  useEffect(() => {
    const check = async () => {
      setReady(false);
      const { data } = await supabase.auth.getSession();
      if (data.session) {
        const gate = await supabase.rpc("password_change_pending" as never);
        setGateError(!!gate.error);
        setPending(gate.data === true);
        if (!gate.error && gate.data === false) await loadSession();
      } else { setPending(false); setGateError(false); await loadSession(); }
      setReady(true);
    };
    void check();
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_IN" || event === "SIGNED_OUT") {
        window.setTimeout(() => { void check(); }, 0);
      }
    });
    const refresh = window.setInterval(() => {
      refreshSharedState().catch(() => {});
    }, 10000);
    return () => {
      window.clearInterval(refresh);
      data.subscription.unsubscribe();
    };
  }, []);

  // Mantém os módulos extras exclusivos dos perfis elevados.
  useEffect(() => {
    if (
      me &&
      ((me.role === "member" && (tab === "schedules" || tab === "media" || tab === "people" || tab === "members")) ||
        (me.role !== "admin" && (tab === "members" || tab === "people")) ||
        (me.role !== "admin" && me.role !== "moderator" && tab === "media"))
    ) {
      setTab("dashboard");
    }
  }, [me, tab]);

  if (!ready) {
    return <div className="min-h-screen bg-background" />;
  }

  if (gateError) return <div className="p-8">Não foi possível verificar seu acesso. <button onClick={() => window.location.reload()}>Tentar novamente</button></div>;
  if (pending) return <FirstPassword />;
  if (!me) {
    return (
      <>
        <Auth />
        <Toaster position="top-right" richColors />
      </>
    );
  }

  return (
    <>
      <AppShell tab={tab} setTab={setTab}>
        {tab === "dashboard" && <Dashboard goTo={setTab} />}
        {tab === "schedules" && <Schedules />}
        {tab === "agenda" && <Agenda />}
        {tab === "notices" && <Notices />}
        {tab === "bible" && <Bible />}
        {tab === "prayers" && <Prayers />}
        {tab === "settings" && <Settings />}
        {tab === "media" && (me.role === "admin" || me.role === "moderator") && <Media />}
        {tab === "people" && me.role === "admin" && <People />}
        {tab === "members" && me.role === "admin" && <Members />}
      </AppShell>
      <Toaster position="top-right" richColors />
    </>
  );
}

function FirstPassword() {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  return <main className="min-h-screen flex items-center justify-center p-4"><form className="w-full max-w-md space-y-4" onSubmit={async e => {
    e.preventDefault();
    if (password !== confirm || password.length < 12 || new TextEncoder().encode(password).length > 72) { setMessage("Use uma senha nova de pelo menos 12 caracteres e confirme corretamente."); return; }
    setBusy(true);
    try {
      const result = await supabase.auth.updateUser({password});
      if (result.error) { setMessage(result.error.message); return; }
      const done = await supabase.rpc("complete_password_change" as never, {new_password:password} as never);
      if (done.error || done.data !== true) { setMessage("Não foi possível liberar o acesso. Escolha uma senha diferente da temporária."); return; }
      await supabase.auth.signOut();
      window.location.reload();
    } finally { setBusy(false); }
  }}>
  <h1 className="text-2xl font-bold">Primeiro acesso</h1><p>Crie sua senha pessoal para acessar o Hub Koinonia.</p>
  <label className="block">Nova senha<input className="block w-full border rounded p-2" type="password" autoComplete="new-password" required minLength={12} value={password} onChange={e=>setPassword(e.target.value)}/></label>
  <label className="block">Confirme a senha<input className="block w-full border rounded p-2" type="password" autoComplete="new-password" required value={confirm} onChange={e=>setConfirm(e.target.value)}/></label>
  <p role="status">{message}</p><button className="bg-primary text-primary-foreground rounded p-3" disabled={busy}>Salvar nova senha</button>
  <button type="button" className="block" onClick={async()=>{await supabase.auth.signOut();window.location.reload();}}>Sair</button>
  </form></main>;
}
