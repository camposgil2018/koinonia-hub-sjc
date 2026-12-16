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
  const currentUserId = useStore((s) => s.currentUserId);
  const users = useStore((s) => s.users);
  const me = users.find((u) => u.id === currentUserId);

  // sessão real do backend
  useEffect(() => {
    loadSession().finally(() => setReady(true));
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_IN" || event === "SIGNED_OUT" || event === "USER_UPDATED") {
        window.setTimeout(() => { void loadSession(); }, 0);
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

  // Notification clicks can focus an open app or start a new authenticated navigation.
  useEffect(() => {
    const allowedTabs = new Set<Tab>(["dashboard", "schedules", "notices", "media", "agenda", "settings"]);
    const open = (value: unknown) => {
      if (typeof value === "string" && allowedTabs.has(value as Tab)) setTab(value as Tab);
    };
    const params = new URL(window.location.href);
    if (params.searchParams.has("push")) {
      open(params.searchParams.get("push"));
      params.searchParams.delete("push");
      window.history.replaceState(window.history.state, "", params.href);
    }
    const eventHandler = (event: MessageEvent) => {
      if (event.data?.type === "koinonia-push-click") open(event.data.tab);
    };
    if ("serviceWorker" in navigator) navigator.serviceWorker.addEventListener("message", eventHandler);
    return () => {
      if ("serviceWorker" in navigator) navigator.serviceWorker.removeEventListener("message", eventHandler);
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
