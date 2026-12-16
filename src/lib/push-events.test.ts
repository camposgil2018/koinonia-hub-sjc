import assert from "node:assert/strict";
import test from "node:test";
import { derivePushEvents, isAllowedPushEndpoint } from "./push-events";
const roles = new Map<string, Set<"admin" | "moderator" | "member">>([
  ["admin", new Set(["admin"])], ["leader", new Set(["moderator"])],
  ["member", new Set(["member"])], ["other", new Set(["member"])],
]);
test("only assigned users receive new or changed schedules, not the actor", () => {
  const schedule = { id: "s", title: "Culto", date: "2026-12-20", time: "18:00",
    assignments: [{ userId: "member", ministry: "Louvor", role: "Vocal" }, { userId: "admin" }, { userId: "removed" }] };
  assert.deepEqual([...derivePushEvents({}, { schedules: [schedule] }, "admin", roles)], [["member", "schedule"]]);
  assert.deepEqual([...derivePushEvents({ schedules: [schedule] },
    { schedules: [{ ...schedule, time: "19:00" }] }, "admin", roles)], [["member", "schedule"]]);
});
test("confirmation status and notification read changes do not cause a new push", () => {
  const before = { schedules: [{ id: "s", assignments: [{ userId: "member", role: "Vocal", status: "pending" }] }] };
  const after = { schedules: [{ id: "s", assignments: [{ userId: "member", role: "Vocal", status: "confirmed" }] }],
    notifications: [{ id: "fake", userId: "admin", read: false }] };
  assert.equal(derivePushEvents(before, after, "member", roles).size, 0);
});
test("media notices only reach elevated accounts; private prayer edits never push", () => {
  assert.deepEqual([...derivePushEvents({}, { mediaRequests: [{ id: "m", requesterId: "member" }],
    prayers: [{ id: "p", content: "private" }] }, "member", roles)], [["admin", "media"], ["leader", "media"]]);
  assert.equal(derivePushEvents({}, { prayers: [{ id: "p", content: "private" }] }, "member", roles).size, 0);
});
test("leadership notice respects role and general notice reaches all other active users", () => {
  assert.deepEqual([...derivePushEvents({}, { notices: [{ id: "n", category: "Liderança" }] }, "admin", roles)], [["leader", "notice"]]);
  assert.deepEqual([...derivePushEvents({}, { notices: [{ id: "n", category: "Geral" }] }, "admin", roles)], [
    ["leader", "notice"], ["member", "notice"], ["other", "notice"]]);
});
test("multiple changes aggregate into at most one push per user per save", () => {
  const after = { notices: [{ id: "n", category: "Geral" }], events: [{ id: "e", title: "Evento" }] };
  assert.equal(derivePushEvents({}, after, "admin", roles).get("member"), "multiple");
  assert.equal(derivePushEvents(after, after, "admin", roles).size, 0);
});
test("outbound endpoint allowlist rejects SSRF, credentials, insecure schemes and lookalikes", () => {
  for (const url of [
    "https://fcm.googleapis.com/fcm/send/abc",
    "https://web.push.apple.com/Q",
    "https://updates.push.services.mozilla.com/wpush/v2/abc",
  ]) assert.equal(isAllowedPushEndpoint(url), true, url);
  for (const url of [
    "http://fcm.googleapis.com/fcm/send/abc",
    "https://fcm.googleapis.com.evil.test/abc",
    "https://fcm.googleapis.com@evil.test/abc",
    "https://someone@fcm.googleapis.com/abc",
    "https://fcm.googleapis.com:1234/fcm/send/abc",
    "https://127.0.0.1/abc",
    "https://169.254.169.254/abc",
    "https://evil.test/abc",
  ]) assert.equal(isAllowedPushEndpoint(url), false, url);
});
