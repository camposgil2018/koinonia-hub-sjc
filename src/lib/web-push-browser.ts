import { webPushKey, webPushStatus, webPushSubscribe, webPushUnsubscribe, webPushTest } from "./web-push.functions";

export function pushAvailability(): "supported" | "install-ios" | "unsupported" {
  if (typeof window === "undefined") return "unsupported";
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const standalone = window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  if (ios && !standalone) return "install-ios";
  return window.isSecureContext && "serviceWorker" in navigator && "PushManager" in window &&
    "Notification" in window ? "supported" : "unsupported";
}

const timeout = <T,>(promise: Promise<T>, ms: number) =>
  new Promise<T>((resolve, reject) => {
    const id = window.setTimeout(() => reject(new Error("Tempo limite excedido. Tente novamente.")), ms);
    promise.then(v => { window.clearTimeout(id); resolve(v); },
      e => { window.clearTimeout(id); reject(e); });
  });

async function registration() {
  await navigator.serviceWorker.register("/push-worker.js", { scope: "/" });
  return timeout(navigator.serviceWorker.ready, 10_000);
}

let preparation: Promise<{ worker: ServiceWorkerRegistration; publicKey: string }> | undefined;
export function preparePush() {
  if (pushAvailability() !== "supported") return Promise.reject(new Error("Navegador incompatível"));
  if (!preparation) {
    preparation = Promise.all([registration(), webPushKey()])
      .then(([worker, key]) => ({ worker, publicKey: key.publicKey }))
      .catch(error => { preparation = undefined; throw error; });
  }
  return preparation;
}

export async function currentPushStatus() {
  if (pushAvailability() !== "supported" || Notification.permission !== "granted") return false;
  const worker = await navigator.serviceWorker.getRegistration("/");
  const sub = await worker?.pushManager.getSubscription();
  if (!sub) return false;
  return (await webPushStatus({ data: { endpoint: sub.endpoint } })).enabled;
}

function decodeKey(value: string) {
  const raw = atob(value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - value.length % 4) % 4));
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

export async function enableWebPush() {
  // Permission request begins directly inside the user's click (required on iOS).
  if (pushAvailability() !== "supported") throw new Error("Este navegador não oferece Web Push");
  const permission = await Notification.requestPermission();
  if (permission !== "granted") throw new Error("Permita notificações nas configurações do dispositivo");
  const { worker, publicKey } = await preparePush();
  const applicationServerKey = decodeKey(publicKey);
  let sub = await worker.pushManager.getSubscription();
  const currentKey = sub?.options.applicationServerKey;
  if (sub && currentKey && !new Uint8Array(currentKey).every((b, i) => b === applicationServerKey[i])) {
    await sub.unsubscribe();
    sub = null;
  }
  sub ??= await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
  const json = sub.toJSON();
  if (!json.keys?.p256dh || !json.keys.auth) throw new Error("Não foi possível obter a inscrição do navegador");
  try {
    await webPushSubscribe({ data: { endpoint: sub.endpoint, p256dh: json.keys.p256dh, auth: json.keys.auth } });
  } catch (error) {
    // Do not leave a browser-only subscription reporting success.
    await sub.unsubscribe().catch(() => {});
    throw error;
  }
}

export async function disableWebPush() {
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;
  // Never register a worker during logout or when disabling.
  const worker = await navigator.serviceWorker.getRegistration("/");
  const sub = await worker?.pushManager.getSubscription();
  if (!sub) return;
  // The local unsubscribe revokes the provider endpoint even if the server is unreachable.
  const revoked = await sub.unsubscribe();
  try {
    await timeout(webPushUnsubscribe({ data: { endpoint: sub.endpoint } }), 2500);
  } catch (error) {
    if (!revoked) throw error;
  }
}

/** The user can always sign out, even if the push provider is unavailable. */
export async function cleanupPushOnLogout() {
  if (typeof window === "undefined") return;
  try { await timeout(disableWebPush(), 3500); } catch { /* notifications are generic; logout cannot be blocked */ }
  preparation = undefined;
}

export async function testWebPush() {
  const worker = await navigator.serviceWorker.getRegistration("/");
  const sub = await worker?.pushManager.getSubscription();
  if (!sub) throw new Error("Ative as notificações primeiro");
  return webPushTest({ data: { endpoint: sub.endpoint } });
}
