export interface RevisionClock {
  editedAt: number;
  deviceId: string;
  mutationId: string;
}

export function getAttendanceLwwResourceKeys(body: unknown): string[] {
  if (!body || typeof body !== 'object') return [];
  const request = body as { date?: unknown; entries?: unknown };
  if (
    typeof request.date !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(request.date) ||
    !Array.isArray(request.entries) ||
    request.entries.length === 0 ||
    request.entries.length > 500
  ) return [];

  const resourceKeys: string[] = [];
  for (const rawEntry of request.entries) {
    if (!rawEntry || typeof rawEntry !== 'object') return [];
    const entry = rawEntry as { worker_type?: unknown; worker_id?: unknown };
    const workerType = String(entry.worker_type ?? '').trim().toUpperCase();
    const workerId = Number(entry.worker_id);
    if (
      !['STAFF', 'LABOUR'].includes(workerType) ||
      !Number.isSafeInteger(workerId) ||
      workerId <= 0
    ) return [];
    resourceKeys.push(`/api/attendance/${request.date}/${workerType}/${workerId}`);
  }
  return [...new Set(resourceKeys)].sort();
}

export function filterAttendanceEntriesByWinningResources(
  body: unknown,
  winningResourceKeys: ReadonlySet<string>
): unknown[] {
  if (!body || typeof body !== 'object') return [];
  const request = body as { date?: unknown; entries?: unknown };
  if (typeof request.date !== 'string' || !Array.isArray(request.entries)) return [];
  return request.entries.filter((rawEntry) => {
    if (!rawEntry || typeof rawEntry !== 'object') return false;
    const entry = rawEntry as { worker_type?: unknown; worker_id?: unknown };
    const workerType = String(entry.worker_type ?? '').trim().toUpperCase();
    const workerId = Number(entry.worker_id);
    return winningResourceKeys.has(`/api/attendance/${request.date}/${workerType}/${workerId}`);
  });
}

export function getLwwResourceKey(method: string, originalUrl: string): string | null {
  if (!['PUT', 'PATCH', 'DELETE'].includes(method)) return null;
  const path = new URL(originalUrl, 'http://localhost').pathname.replace(/\/+$/, '');
  if (
    !/^\/api\/(farmers|products|suppliers|labour|tasks|seed-packets\/configurations)\/\d+$/.test(path) &&
    !/^\/api\/production\/batches\/\d+\/progress$/.test(path) &&
    path !== '/api/settings'
  ) {
    return null;
  }
  return path;
}

export function isValidRevisionClock(clock: RevisionClock, now = Date.now()): boolean {
  return Number.isSafeInteger(clock.editedAt) &&
    clock.editedAt > 0 &&
    clock.editedAt <= now + 5 * 60_000 &&
    /^[A-Za-z0-9._:-]{8,64}$/.test(clock.deviceId) &&
    /^[A-Za-z0-9._:-]{8,128}$/.test(clock.mutationId);
}

export function isIncomingRevisionNewer(incoming: RevisionClock, existing: RevisionClock): boolean {
  if (incoming.editedAt !== existing.editedAt) return incoming.editedAt > existing.editedAt;
  const deviceComparison = incoming.deviceId.localeCompare(existing.deviceId);
  return deviceComparison > 0 ||
    (deviceComparison === 0 && incoming.mutationId.localeCompare(existing.mutationId) > 0);
}
