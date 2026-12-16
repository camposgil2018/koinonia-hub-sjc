/* Push-only worker: never cache pages, authenticated requests, tokens or church data. */
self.addEventListener("install", event => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));

const messages = {
  schedule: { body: "Há uma atualização nas suas escalas.", tab: "schedules" },
  notice: { body: "Há um novo aviso ou uma atualização. Confira no Hub.", tab: "notices" },
  media: { body: "Há uma atualização nos pedidos de mídia.", tab: "media" },
  agenda: { body: "Há uma atualização na agenda.", tab: "agenda" },
  multiple: { body: "Há novas atualizações. Confira no Hub.", tab: "dashboard" },
  test: { body: "As notificações deste dispositivo estão funcionando!", tab: "settings" }
};

self.addEventListener("push", event => {
  // Only render predefined, privacy-preserving text and known navigation targets.
  let kind = "multiple";
  try {
    const data = event.data?.json();
    if (data && Object.hasOwn(messages, data.kind)) kind = data.kind;
  } catch { /* fallback to a generic, visible notification */ }
  const { body, tab } = messages[kind];
  event.waitUntil(self.registration.showNotification("Koinonia Hub", {
    body,
    icon: "/koinonia-icon-192.png",
    tag: "koinonia-" + kind,
    data: { tab }
  }));
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  const tab = event.notification.data?.tab;
  const safeTabs = ["dashboard", "schedules", "notices", "media", "agenda", "settings"];
  const url = new URL("/", self.location.origin);
  url.searchParams.set("push", safeTabs.includes(tab) ? tab : "dashboard");
  event.waitUntil((async () => {
    const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const existing = clients.find(client => new URL(client.url).origin === url.origin);
    if (existing) {
      // Preserve edits in open screens: navigate within the existing app via message.
      existing.postMessage({ type: "koinonia-push-click", tab: url.searchParams.get("push") });
      await existing.focus();
      return;
    }
    await self.clients.openWindow(url.href);
  })());
});
