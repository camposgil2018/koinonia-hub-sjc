// Derive recipients from persisted, authorized changes, never from a client-supplied
// notification or recipient list. No personal text is sent to lock screens.
import type { SharedState } from "./shared-state-access";

export type PushKind = "schedule" | "notice" | "media" | "agenda" | "multiple" | "test";
type Role = "admin" | "moderator" | "member";
type Row = Record<string, unknown>;
const rows = (value: unknown): Row[] =>
  Array.isArray(value) ? value.filter((r): r is Row => !!r && typeof r === "object" && !Array.isArray(r)) : [];
const byId = (value: unknown) => new Map(rows(value).filter(r => typeof r.id === "string").map(r => [r.id as string, r]));
const changed = (a: Row | undefined, b: Row, fields: string[]) =>
  !a || fields.some(field => JSON.stringify(a[field]) !== JSON.stringify(b[field]));

export function derivePushEvents(
  before: SharedState, after: SharedState, actorId: string, roles: Map<string, Set<Role>>,
) {
  const result = new Map<string, Set<PushKind>>();
  const elevated = (id: string) => roles.get(id)?.has("admin") || roles.get(id)?.has("moderator");
  const add = (id: unknown, kind: PushKind) => {
    if (typeof id !== "string" || id === actorId || !roles.has(id)) return;
    const kinds = result.get(id) ?? new Set<PushKind>();
    kinds.add(kind);
    result.set(id, kinds);
  };
  const broadcast = (kind: PushKind, leadership = false) => {
    for (const id of roles.keys()) if (!leadership || elevated(id)) add(id, kind);
  };

  const oldSchedules = byId(before.schedules);
  const newSchedules = byId(after.schedules);
  const assignmentSignature = (schedule: Row | undefined, id: string) =>
    rows(schedule?.assignments).filter(a => a.userId === id)
      .map(a => JSON.stringify([a.ministry, a.role])).sort().join("|");
  for (const id of new Set([...oldSchedules.keys(), ...newSchedules.keys()])) {
    const old = oldSchedules.get(id);
    const next = newSchedules.get(id);
    const assigned = new Set([...rows(old?.assignments), ...rows(next?.assignments)].map(a => a.userId));
    for (const assignedId of assigned) {
      if (typeof assignedId !== "string") continue;
      if (!old || !next || changed(old, next, ["date", "time", "title"]) ||
          assignmentSignature(old, assignedId) !== assignmentSignature(next, assignedId)) {
        add(assignedId, "schedule");
      }
    }
  }

  const oldNotices = byId(before.notices);
  for (const [id, notice] of byId(after.notices)) {
    if (changed(oldNotices.get(id), notice, ["title", "content", "category", "pinned"])) {
      broadcast("notice", notice.category === "Liderança");
    }
  }

  const oldMedia = byId(before.mediaRequests);
  const newMedia = byId(after.mediaRequests);
  for (const [id, request] of newMedia) {
    const old = oldMedia.get(id);
    if (!old) broadcast("media", true);
    else if (changed(old, request, ["title", "description", "priority", "dueDate", "status", "assigneeId", "rejectionReason"])) {
      // The media module is only enabled for administrators and team members.
      if (typeof request.requesterId === "string" && elevated(request.requesterId)) add(request.requesterId, "media");
      if (typeof request.assigneeId === "string" && elevated(request.assigneeId)) add(request.assigneeId, "media");
    }
  }
  const oldMessages = byId(before.mediaMessages);
  for (const [id, message] of byId(after.mediaMessages)) {
    if (!oldMessages.has(id) && typeof message.requestId === "string" && newMedia.has(message.requestId)) {
      broadcast("media", true);
    }
  }

  const oldEvents = byId(before.events);
  for (const [id, event] of byId(after.events)) {
    if (changed(oldEvents.get(id), event, ["title", "date", "time", "location", "description", "category"])) {
      broadcast("agenda");
    }
  }
  return new Map([...result].map(([id, kinds]) => [id, kinds.size === 1 ? [...kinds][0] : "multiple" as const]));
}

// Limit outbound network requests to recognized public Web Push providers.
// Never accept arbitrary destinations, ports, credentials or redirects.
export function isAllowedPushEndpoint(value: string) {
  try {
    const url = new URL(value);
    const host = url.hostname;
    const provider =
      host === "fcm.googleapis.com" ||
      host === "updates.push.services.mozilla.com" ||
      host === "push.services.mozilla.com" ||
      host === "web.push.apple.com" ||
      host.endsWith(".web.push.apple.com") ||
      host === "push.apple.com";
    return value.length <= 2048 && url.protocol === "https:" && !url.port &&
      !url.username && !url.password && !url.hash && provider && url.pathname.length > 1;
  } catch {
    return false;
  }
}
