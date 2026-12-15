export type SharedState = Record<string, unknown>;

type SharedRecord = Record<string, unknown>;

const isRecord = (value: unknown): value is SharedRecord =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const records = (value: unknown): SharedRecord[] =>
  Array.isArray(value) ? value.filter(isRecord) : [];

const invalidUpdate: () => never = () => {
  throw new Error("Invalid member state update");
};

const requiredText = (value: unknown, maxLength: number) => {
  if (typeof value !== "string" || !value.trim() || value.length > maxLength) invalidUpdate();
  return value;
};

const optionalText = (value: unknown, maxLength: number) => {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string" || value.length > maxLength) invalidUpdate();
  return value;
};

const validDate = (value: unknown) => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) invalidUpdate();
  return value;
};

const recordId = (value: SharedRecord) => (typeof value.id === "string" ? value.id : "");

const memberCanSeeMediaRequest = (request: SharedRecord, userId: string) =>
  request.requesterId === userId || request.assigneeId === userId;

/** Session-specific users and credentials never belong in the shared JSON row. */
export function prepareSharedState(raw: SharedState): SharedState {
  return Object.fromEntries(
    Object.entries(raw).filter(([key]) => key !== "users" && key !== "currentUserId"),
  );
}

/** Return only the shared information a regular member is allowed to read. */
export function filterSharedStateForMember(raw: SharedState, userId: string): SharedState {
  const state = prepareSharedState(structuredClone(raw));
  const schedules = records(state.schedules).flatMap((schedule) => {
    const assignments = records(schedule.assignments).filter(
      (assignment) => assignment.userId === userId,
    );
    return assignments.length ? [{ ...schedule, assignments }] : [];
  });
  const mediaRequests = records(state.mediaRequests).filter((request) =>
    memberCanSeeMediaRequest(request, userId),
  );
  const mediaRequestIds = new Set(mediaRequests.map(recordId).filter(Boolean));

  return {
    ...state,
    removedUserIds: [],
    schedules,
    unavailability: records(state.unavailability).filter((item) => item.userId === userId),
    notifications: records(state.notifications).filter(
      (item) =>
        item.userId === userId &&
        (item.type !== "media" ||
          (typeof item.refId === "string" && mediaRequestIds.has(item.refId))),
    ),
    mediaRequests,
    mediaMessages: records(state.mediaMessages).filter(
      (message) => typeof message.requestId === "string" && mediaRequestIds.has(message.requestId),
    ),
    prayers: records(state.prayers).filter(
      (prayer) => prayer.isPrivate !== true || prayer.authorId === userId,
    ),
    contacts: [],
    googleCalendarId: "",
    googleApiKey: "",
    syncGoogleCalendar: false,
  };
}

function mergeScheduleResponses(
  current: unknown,
  incoming: unknown,
  userId: string,
  availability: Array<{ start: string; end: string }>,
) {
  const incomingById = new Map(
    records(incoming)
      .filter((schedule) => typeof schedule.id === "string")
      .map((schedule) => [schedule.id as string, schedule]),
  );

  return records(current).map((schedule) => {
    const submitted = typeof schedule.id === "string" ? incomingById.get(schedule.id) : undefined;
    if (!submitted) return schedule;
    const submittedAssignments = records(submitted.assignments);
    const scheduleDate = typeof schedule.date === "string" ? schedule.date : null;
    const coveredByAvailability =
      scheduleDate !== null &&
      availability.some((period) => period.start <= scheduleDate && period.end >= scheduleDate);

    return {
      ...schedule,
      assignments: records(schedule.assignments).flatMap((assignment) => {
        if (assignment.userId !== userId) return [assignment];
        const response = submittedAssignments.find(
          (candidate) =>
            candidate.userId === userId &&
            candidate.ministry === assignment.ministry &&
            candidate.role === assignment.role,
        );
        if (!response) return coveredByAvailability ? [] : [assignment];
        const status = response.status;
        return status === "pending" || status === "confirmed" || status === "declined"
          ? [{ ...assignment, status }]
          : [assignment];
      }),
    };
  });
}

function ownUnavailability(incoming: unknown, userId: string) {
  if (!Array.isArray(incoming) || incoming.length > 366) invalidUpdate();
  return incoming.map((value) => {
    if (!isRecord(value) || value.userId !== userId) invalidUpdate();
    const start = validDate(value.start);
    const end = validDate(value.end);
    if (end < start) invalidUpdate();
    const reason = optionalText(value.reason, 500);
    return {
      id: requiredText(value.id, 100),
      userId,
      start,
      end,
      ...(reason ? { reason } : {}),
    };
  });
}

function ownNotifications(incoming: unknown, userId: string) {
  if (!Array.isArray(incoming) || incoming.length > 200) invalidUpdate();
  return incoming.map((value) => {
    if (!isRecord(value) || value.userId !== userId || typeof value.read !== "boolean") {
      invalidUpdate();
    }
    if (value.type !== "schedule" && value.type !== "notice" && value.type !== "media") {
      invalidUpdate();
    }
    if (value.link !== "schedules" && value.link !== "notices" && value.link !== "media") {
      invalidUpdate();
    }
    return {
      id: requiredText(value.id, 100),
      userId,
      type: value.type,
      title: requiredText(value.title, 200),
      body: requiredText(value.body, 1000),
      link: value.link,
      refId: requiredText(value.refId, 100),
      date: requiredText(value.date, 50),
      read: value.read,
    };
  });
}

function mergedPrayedBy(current: SharedRecord, incoming: SharedRecord, userId: string) {
  const currentIds = Array.isArray(current.prayedBy)
    ? current.prayedBy.filter((id): id is string => typeof id === "string")
    : [];
  const incomingIds = Array.isArray(incoming.prayedBy) ? incoming.prayedBy : [];
  const wantsToPray = incomingIds.includes(userId);
  const others = currentIds.filter((id) => id !== userId);
  return wantsToPray ? [...others, userId] : others;
}

function ownPrayer(value: SharedRecord, userId: string, existing?: SharedRecord): SharedRecord {
  if (value.authorId !== userId) invalidUpdate();
  if (value.status !== "novo" && value.status !== "orando" && value.status !== "respondido") {
    invalidUpdate();
  }
  return {
    id: requiredText(value.id, 100),
    authorId: userId,
    authorName: existing?.authorName ?? requiredText(value.authorName, 120),
    title: requiredText(value.title, 120),
    content: requiredText(value.content, 1000),
    status: value.status,
    isPrivate: value.isPrivate === true,
    date: existing?.date ?? validDate(value.date),
    prayedBy: existing ? mergedPrayedBy(existing, value, userId) : [],
  };
}

function mergePrayers(current: unknown, incoming: unknown, userId: string) {
  if (!Array.isArray(incoming) || incoming.length > 1000) invalidUpdate();
  const submitted = incoming.map((value) => {
    if (!isRecord(value) || typeof value.id !== "string") invalidUpdate();
    return value;
  });
  const incomingById = new Map(submitted.map((prayer) => [prayer.id as string, prayer]));
  const currentPrayers = records(current);
  const currentIds = new Set(currentPrayers.map((prayer) => prayer.id));

  const merged = currentPrayers.flatMap((prayer) => {
    const id = typeof prayer.id === "string" ? prayer.id : "";
    const incomingPrayer = incomingById.get(id);
    if (!incomingPrayer) return prayer.authorId === userId ? [] : [prayer];
    if (prayer.authorId === userId) {
      return [ownPrayer(incomingPrayer, userId, prayer)];
    }
    return [{ ...prayer, prayedBy: mergedPrayedBy(prayer, incomingPrayer, userId) }];
  });

  for (const prayer of submitted) {
    if (!currentIds.has(prayer.id) && prayer.authorId === userId) {
      merged.push(ownPrayer(prayer, userId));
    }
  }
  return merged;
}

function memberMediaRequest(
  value: SharedRecord,
  userId: string,
  existing?: SharedRecord,
): SharedRecord {
  if (value.requesterId !== userId) invalidUpdate();
  if (
    value.priority !== "low" &&
    value.priority !== "medium" &&
    value.priority !== "high" &&
    value.priority !== "urgent"
  ) {
    invalidUpdate();
  }

  const reference = optionalText(value.reference, 1000);
  const editable = {
    title: requiredText(value.title, 160),
    department: requiredText(value.department, 100),
    type: requiredText(value.type, 100),
    description: requiredText(value.description, 3000),
    ...(reference ? { reference } : {}),
    dueDate: validDate(value.dueDate),
    priority: value.priority,
  };

  if (existing) {
    // Status, assignment, rejection reason and authorship are leadership-owned.
    return { ...existing, ...editable };
  }

  return {
    id: requiredText(value.id, 100),
    ...editable,
    requesterId: userId,
    requesterName: requiredText(value.requesterName, 120),
    status: "pending",
    createdAt: requiredText(value.createdAt, 50),
  };
}

function mergeMediaRequests(current: unknown, incoming: unknown, userId: string) {
  if (!Array.isArray(incoming) || incoming.length > 5000) invalidUpdate();
  const submitted = incoming.map((value) => {
    if (!isRecord(value) || typeof value.id !== "string") invalidUpdate();
    return value;
  });
  const incomingById = new Map(submitted.map((request) => [request.id as string, request]));
  const currentRequests = records(current);
  const currentIds = new Set(currentRequests.map(recordId));

  const merged = currentRequests.flatMap((request) => {
    const id = recordId(request);
    const incomingRequest = incomingById.get(id);
    if (!incomingRequest) return request.requesterId === userId ? [] : [request];
    if (request.requesterId === userId) {
      return [memberMediaRequest(incomingRequest, userId, request)];
    }
    // An assignee can read and discuss a request, but cannot edit it as a member.
    return [request];
  });

  for (const request of submitted) {
    if (!currentIds.has(request.id as string) && request.requesterId === userId) {
      merged.push(memberMediaRequest(request, userId));
    }
  }
  return merged;
}

function mergeMediaMessages(
  current: unknown,
  incoming: unknown,
  userId: string,
  visibleRequestIds: Set<string>,
) {
  if (!Array.isArray(incoming) || incoming.length > 10000) invalidUpdate();
  const currentMessages = records(current);
  const currentIds = new Set(currentMessages.map(recordId));
  const created: SharedRecord[] = [];

  for (const value of incoming) {
    if (!isRecord(value) || typeof value.id !== "string") invalidUpdate();
    if (currentIds.has(value.id)) continue;
    if (
      typeof value.requestId !== "string" ||
      !visibleRequestIds.has(value.requestId) ||
      value.authorId !== userId
    ) {
      invalidUpdate();
    }
    created.push({
      id: requiredText(value.id, 100),
      requestId: value.requestId,
      authorId: userId,
      authorName: requiredText(value.authorName, 120),
      text: requiredText(value.text, 2000),
      date: requiredText(value.date, 50),
    });
  }

  return { messages: [...currentMessages, ...created], created };
}

function mediaMessageNotifications(
  created: SharedRecord[],
  requests: SharedRecord[],
  userId: string,
) {
  const requestsById = new Map(requests.map((request) => [recordId(request), request]));
  return created.flatMap((message) => {
    const request = requestsById.get(message.requestId as string);
    if (!request) return [];
    const recipientId =
      userId === request.requesterId ? request.assigneeId : request.requesterId;
    if (typeof recipientId !== "string" || recipientId === userId) return [];
    return [
      {
        id: crypto.randomUUID(),
        userId: recipientId,
        type: "media",
        title: "Nova mensagem no pedido",
        body: message.text,
        link: "media",
        refId: request.id,
        date: message.date,
        read: false,
      },
    ];
  });
}

/**
 * Merge a regular member submission into the authoritative state. Filtered
 * arrays never replace leadership-owned records: only explicitly permitted
 * own changes are applied to the latest server-side state.
 */
export function mergeMemberSharedState(
  currentRaw: SharedState,
  incomingRaw: SharedState,
  userId: string,
): SharedState {
  const current = prepareSharedState(currentRaw);
  const incoming = prepareSharedState(incomingRaw);
  const ownAvailability =
    incoming.unavailability !== undefined
      ? ownUnavailability(incoming.unavailability, userId)
      : undefined;
  const currentMediaRequests = records(current.mediaRequests);
  const visibleMediaRequestIds = new Set(
    currentMediaRequests
      .filter((request) => memberCanSeeMediaRequest(request, userId))
      .map(recordId)
      .filter(Boolean),
  );
  const mergedMediaRequests =
    incoming.mediaRequests !== undefined
      ? mergeMediaRequests(current.mediaRequests, incoming.mediaRequests, userId)
      : currentMediaRequests;
  const remainingMediaRequestIds = new Set(mergedMediaRequests.map(recordId).filter(Boolean));
  const deletedMediaRequestIds = new Set(
    currentMediaRequests
      .filter(
        (request) => request.requesterId === userId && !remainingMediaRequestIds.has(recordId(request)),
      )
      .map(recordId)
      .filter(Boolean),
  );
  const mergedMedia =
    incoming.mediaMessages !== undefined
      ? mergeMediaMessages(current.mediaMessages, incoming.mediaMessages, userId, visibleMediaRequestIds)
      : { messages: records(current.mediaMessages), created: [] as SharedRecord[] };

  const merged: SharedState = {
    ...current,
    schedules: mergeScheduleResponses(
      current.schedules,
      incoming.schedules,
      userId,
      ownAvailability ?? [],
    ),
    prayers: mergePrayers(current.prayers, incoming.prayers ?? [], userId),
    mediaRequests: mergedMediaRequests,
    mediaMessages: mergedMedia.messages.filter(
      (message) =>
        typeof message.requestId !== "string" || !deletedMediaRequestIds.has(message.requestId),
    ),
  };

  if (ownAvailability) {
    merged.unavailability = [
      ...records(current.unavailability).filter((item) => item.userId !== userId),
      ...ownAvailability,
    ];
  }

  if (incoming.notifications !== undefined) {
    const ownInput = Array.isArray(incoming.notifications)
      ? incoming.notifications.filter((value) => isRecord(value) && value.userId === userId)
      : incoming.notifications;
    const own = ownNotifications(ownInput, userId);
    const generated = mediaMessageNotifications(mergedMedia.created, currentMediaRequests, userId);
    merged.notifications = [
      ...records(current.notifications).filter((item) => item.userId !== userId),
      ...own,
      ...generated,
    ].filter(
      (notification) =>
        typeof notification.refId !== "string" || !deletedMediaRequestIds.has(notification.refId),
    );
  }

  return merged;
}
