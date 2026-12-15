import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Toaster } from "@/components/ui/sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { KeyRound, CheckCircle2 } from "lucide-react";
import logoIgreja from "@/assets/logo-igreja.png";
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

  // A conta só carrega dados depois de o backend confirmar o acesso.
  useEffect(() => {
    let active = true;
    let sequence = 0;
    const check = async () => {
      const current = ++sequence;
      setReady(false);
      try {
        const { data, error } = await supabase.auth.getSession();
        if (error) throw error;
        let blocked = false;
        if (data.session) {
          const gate = await supabase.rpc("password_change_pending" as never);
          if (gate.error || (gate.data !== true && gate.data !== false)) throw new Error("Falha na verificação.");
          blocked = gate.data === true;
          if (blocked) {
            // A confirmação usa somente o registro de auditoria do Auth e uma sessão nova.
            const confirmed = await supabase.rpc("confirm_first_password" as never);
            if (confirmed.error) throw confirmed.error;
            blocked = confirmed.data !== true;
          }
          if (!blocked && active && current === sequence) await loadSession();
        } else if (active && current === sequence) {
          await loadSession();
        }
        if (!active || current !== sequence) return;
        setPending(blocked);
        setGateError(false);
      } catch {
        if (!active || current !== sequence) return;
        setGateError(true);
        setPending(false);
      } finally {
        if (active && current === sequence) setReady(true);
      }
    };
    void check();
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_IN" || event === "SIGNED_OUT") {
        window.setTimeout(() => { if (active) void check(); }, 0);
      }
    });
    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!ready || pending || gateError || !me) return;
    const refresh = window.setInterval(() => {
      refreshSharedState().catch(() => {});
    }, 10000);
    return () => window.clearInterval(refresh);
  }, [ready, pending, gateError, me?.id]);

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

  if (gateError) return <div className="p-8 space-y-4">Não foi possível verificar seu acesso. <Button onClick={() => window.location.reload()}>Tentar novamente</Button><Button variant="outline" onClick={async () => { await supabase.auth.signOut(); window.location.reload(); }}>Sair</Button></div>;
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
  const [currentPassword, setCurrentPassword] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");

  const exit = async () => {
    setBusy(true);
    const result = await supabase.auth.signOut({ scope: "global" });
    if (result.error) {
      setError("Não foi possível encerrar a sessão. Tente novamente.");
      setBusy(false);
      return;
    }
    window.location.reload();
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError("");
    if (password.length < 12) {
      setError("Escolha uma senha com pelo menos 12 caracteres.");
      return;
    }
    if (password !== confirmation) {
      setError("As senhas não coincidem.");
      return;
    }
    if (password === currentPassword) {
      setError("A nova senha deve ser diferente da senha atual.");
      return;
    }
    setBusy(true);
    try {
      const result = await supabase.auth.updateUser({
        current_password: currentPassword,
        password,
      });
      if (result.error) {
        const code = result.error.code;
        setError(code === "same_password" ? "Escolha uma senha diferente da atual."
          : code === "weak_password" ? "Escolha uma senha mais forte."
          : code === "invalid_credentials" ? "A senha atual está incorreta."
          : "Não foi possível alterar a senha. Confira a senha atual e tente novamente.");
        return;
      }
      setCurrentPassword("");
      setPassword("");
      setConfirmation("");
      setSaved(true);
    } catch {
      setError("Não foi possível confirmar a troca. Tente entrar novamente ou procure a administração.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="min-h-screen flex items-center justify-center bg-gradient-to-br from-primary via-primary/95 to-primary/80 p-4">
      <div className="w-full max-w-md">
        <div className="text-center mb-8 text-primary-foreground">
          <img src={logoIgreja} alt="Logo da Igreja" className="mx-auto mb-4 h-20 w-20 rounded-xl object-contain shadow-lg" />
          <h1 className="font-display text-3xl">Hub Koinonia</h1>
          <p className="text-sm text-primary-foreground/70 mt-1 uppercase tracking-widest">SJC</p>
        </div>
        <Card className="shadow-2xl border-0">
          <CardContent className="p-6 space-y-5">
            <div className="text-center space-y-2">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-primary/10">
                {saved ? <CheckCircle2 className="h-6 w-6 text-primary" /> : <KeyRound className="h-6 w-6 text-primary" />}
              </div>
              <h2 className="text-xl font-semibold">{saved ? "Senha alterada!" : "Seu primeiro acesso"}</h2>
              <p className="text-sm text-muted-foreground">
                {saved ? "Por segurança, entre novamente com sua nova senha para liberar o acesso." : "Crie uma senha pessoal para proteger sua conta e continuar no Koinonia Hub."}
              </p>
            </div>
            {saved ? (
              <Button className="w-full" disabled={busy} onClick={exit}>{busy ? "Encerrando sessão..." : "Entrar com nova senha"}</Button>
            ) : (
              <form onSubmit={submit} className="space-y-4">
                <div>
                  <Label htmlFor="first-current">Senha atual (migração)</Label>
                  <Input id="first-current" type="password" autoComplete="current-password" required value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} disabled={busy} />
                </div>
                <div>
                  <Label htmlFor="first-new">Nova senha (mínimo 12 caracteres)</Label>
                  <Input id="first-new" type="password" autoComplete="new-password" minLength={12} required value={password} onChange={(e) => setPassword(e.target.value)} disabled={busy} />
                </div>
                <div>
                  <Label htmlFor="first-confirm">Confirme a nova senha</Label>
                  <Input id="first-confirm" type="password" autoComplete="new-password" minLength={12} required value={confirmation} onChange={(e) => setConfirmation(e.target.value)} disabled={busy} />
                </div>
                <Button className="w-full" type="submit" disabled={busy}>{busy ? "Salvando..." : "Salvar nova senha"}</Button>
                <Button className="w-full" variant="ghost" type="button" onClick={exit} disabled={busy}>Sair</Button>
              </form>
            )}
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          </CardContent>
        </Card>
      </div>
    </main>
  );
}
