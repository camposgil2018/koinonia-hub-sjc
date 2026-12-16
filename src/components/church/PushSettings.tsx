import { useEffect, useState } from "react";
import { Bell, BellOff, Smartphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { currentPushStatus, disableWebPush, enableWebPush, preparePush, pushAvailability, testWebPush } from "@/lib/web-push-browser";

export function PushSettings({ userId }: { userId: string }) {
  const [availability, setAvailability] = useState<ReturnType<typeof pushAvailability> | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [ready, setReady] = useState(false);
  const [loading, setLoading] = useState(false);
  const [serverError, setServerError] = useState(false);

  function refresh() {
    setReady(false);
    setServerError(false);
    void Promise.all([preparePush(), currentPushStatus()]).then(([, status]) => {
      setEnabled(status); setReady(true);
    }).catch(() => { setServerError(true); });
  }

  useEffect(() => {
    const status = pushAvailability();
    setAvailability(status);
    if (status === "supported") refresh();
  }, [userId]);

  const run = async (action: "enable" | "disable" | "test") => {
    setLoading(true);
    try {
      if (action === "enable") {
        await enableWebPush();
        setEnabled(true);
        toast.success("Notificações ativadas neste dispositivo");
      } else if (action === "disable") {
        await disableWebPush();
        setEnabled(false);
        toast.success("Notificações desativadas neste dispositivo");
      } else {
        await testWebPush();
        toast.success("Teste enviado. Confira as notificações do aparelho.");
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível concluir a operação");
    } finally { setLoading(false); }
  };

  return (
    <div className="rounded-2xl border border-border bg-card p-5 shadow-sm space-y-4">
      <div className="flex gap-3 items-start">
        <Bell className="h-5 w-5 text-primary mt-1 shrink-0" />
        <div>
          <h2 className="font-semibold">Notificações no celular</h2>
          <p className="text-sm text-muted-foreground mt-1">
            Receba atualizações das suas escalas, avisos, agenda e pedidos de mídia permitidos, mesmo com o Hub fechado.
          </p>
        </div>
      </div>
      {availability === "install-ios" ? (
        <div className="rounded-lg bg-muted p-3 text-sm flex gap-2 items-start">
          <Smartphone className="h-4 w-4 shrink-0 mt-0.5" />
          <p>No iPhone, abra no Safari, toque em Compartilhar e depois em Adicionar à Tela de Início. Abra o Hub
            pelo novo ícone e volte a Ajustes para ativar as notificações (iOS 16.4 ou superior).</p>
        </div>
      ) : availability === "unsupported" ? (
        <p className="text-sm text-muted-foreground">Este navegador não oferece suporte. Experimente o Chrome no Android ou instale o Hub no iPhone.</p>
      ) : serverError ? (
        <div className="space-y-2">
          <p role="status" className="text-sm text-muted-foreground">O serviço de notificações está indisponível. Tente novamente mais tarde.</p>
          <Button variant="outline" onClick={refresh}>Tentar novamente</Button>
          <Button variant="outline" disabled={loading} onClick={() => void run("disable")}>Desativar neste aparelho</Button>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button disabled={!ready || loading} onClick={() => void run(enabled ? "disable" : "enable")}
            variant={enabled ? "outline" : "default"}>
            {enabled ? <BellOff className="mr-2 h-4 w-4" /> : <Bell className="mr-2 h-4 w-4" />}
            {!ready ? "Verificando…" : enabled ? "Desativar notificações" : "Ativar notificações"}
          </Button>
          {enabled && <Button variant="outline" disabled={loading} onClick={() => void run("test")}>Enviar teste</Button>}
        </div>
      )}
    </div>
  );
}
