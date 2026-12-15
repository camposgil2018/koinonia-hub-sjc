import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { CheckCircle2, KeyRound, TriangleAlert } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Toaster } from "@/components/ui/sonner";
import { toast } from "sonner";
import { auth } from "@/lib/church-store";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/reset-password")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Redefinir senha — Hub Koinonia SJC" },
      { name: "description", content: "Defina uma nova senha para sua conta do Hub Koinonia SJC." },
      { property: "og:title", content: "Redefinir senha — Hub Koinonia SJC" },
      {
        property: "og:description",
        content: "Defina uma nova senha para sua conta do Hub Koinonia SJC.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: ResetPassword,
});

type RecoveryStatus = "checking" | "ready" | "invalid" | "success";

function ResetPassword() {
  const navigate = useNavigate();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState<RecoveryStatus>("checking");
  const [statusMessage, setStatusMessage] = useState("Validando o link de recuperação…");

  useEffect(() => {
    let active = true;
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    const query = new URLSearchParams(window.location.search);
    const linkError = hash.get("error") ?? query.get("error");
    const errorCode = hash.get("error_code") ?? query.get("error_code");
    const hasRecoveryHash = hash.get("type") === "recovery";
    const hasRecoveryCode = query.has("code");

    if (linkError) {
      setStatus("invalid");
      setStatusMessage(
        errorCode === "otp_expired"
          ? "Este link de recuperação expirou ou já foi usado. Solicite um novo link."
          : "Este link de recuperação não é válido. Solicite um novo link.",
      );
      return () => {
        active = false;
      };
    }

    if (!hasRecoveryHash && !hasRecoveryCode) {
      setStatus("invalid");
      setStatusMessage("Abra o link recebido por e-mail para comprovar sua identidade.");
      return () => {
        active = false;
      };
    }

    const verifyRecoverySession = async () => {
      const { data, error } = await supabase.auth.getUser();
      if (!active) return;
      if (error || !data.user) {
        setStatus("invalid");
        setStatusMessage("Não foi possível validar a recuperação. Solicite um novo link.");
        return;
      }
      setStatus("ready");
      setStatusMessage("Identidade confirmada pelo link de recuperação.");
    };

    const { data: listener } = supabase.auth.onAuthStateChange((event) => {
      if (event === "PASSWORD_RECOVERY" || (event === "SIGNED_IN" && hasRecoveryCode)) {
        void verifyRecoverySession();
      }
    });

    // Implicit recovery links carry type=recovery in the hash. PKCE links carry
    // a one-time code and are accepted only after the auth client exchanges it.
    if (hasRecoveryHash) void verifyRecoverySession();

    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, []);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (status !== "ready") {
      toast.error("Valide o link de recuperação antes de criar uma nova senha");
      return;
    }
    if (password.length < 6) {
      toast.error("A nova senha deve ter no mínimo 6 caracteres");
      return;
    }
    if (password !== confirm) {
      toast.error("As senhas não conferem");
      return;
    }

    setLoading(true);
    const result = await auth.changePassword(password);
    setLoading(false);
    if (!result.ok) {
      toast.error(result.error);
      return;
    }

    // Remove recovery credentials from the address bar and do not offer the
    // form again in the same recovery session.
    window.history.replaceState({}, "", window.location.pathname);
    setPassword("");
    setConfirm("");
    setStatus("success");
    toast.success("Senha atualizada com segurança!");
  };

  const finish = async () => {
    await auth.logout();
    await navigate({ to: "/", replace: true });
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-primary via-primary/95 to-primary/80 p-4">
      <div className="w-full max-w-sm">
        <div className="mb-6 text-center text-primary-foreground">
          <KeyRound className="mx-auto mb-3 h-8 w-8" />
          <h1 className="font-display text-2xl">Recuperação de senha</h1>
        </div>
        <Card className="border-0 shadow-2xl">
          <CardContent className="p-6">
            {status === "checking" && (
              <p role="status" className="text-center text-sm text-muted-foreground">
                {statusMessage}
              </p>
            )}

            {status === "invalid" && (
              <div className="space-y-5 text-center">
                <TriangleAlert className="mx-auto h-10 w-10 text-destructive" />
                <div className="space-y-2">
                  <h2 className="font-medium">Não foi possível redefinir</h2>
                  <p className="text-sm text-muted-foreground">{statusMessage}</p>
                </div>
                <Button asChild className="w-full">
                  <Link to="/">Solicitar um novo link</Link>
                </Button>
              </div>
            )}

            {status === "ready" && (
              <form onSubmit={submit} className="space-y-4">
                <p className="text-center text-sm text-muted-foreground">{statusMessage}</p>
                <div>
                  <Label htmlFor="new-pass">Nova senha (mín. 6)</Label>
                  <Input
                    id="new-pass"
                    type="password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    minLength={6}
                    required
                    autoComplete="new-password"
                  />
                </div>
                <div>
                  <Label htmlFor="confirm-pass">Confirmar nova senha</Label>
                  <Input
                    id="confirm-pass"
                    type="password"
                    value={confirm}
                    onChange={(event) => setConfirm(event.target.value)}
                    minLength={6}
                    required
                    autoComplete="new-password"
                  />
                </div>
                <Button type="submit" className="w-full" disabled={loading}>
                  {loading ? "Salvando..." : "Salvar nova senha"}
                </Button>
              </form>
            )}

            {status === "success" && (
              <div className="space-y-5 text-center">
                <CheckCircle2 className="mx-auto h-10 w-10 text-success" />
                <div className="space-y-2">
                  <h2 className="font-medium">Nova senha salva</h2>
                  <p className="text-sm text-muted-foreground">
                    Por segurança, entre novamente usando sua nova senha.
                  </p>
                </div>
                <Button className="w-full" onClick={() => void finish()}>
                  Ir para o login
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
      <Toaster position="top-right" richColors />
    </div>
  );
}
