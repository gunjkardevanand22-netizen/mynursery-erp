import crypto from 'node:crypto';
import type { NextFunction, Response } from 'express';
import { getDb, runInTransaction, runWithNurseryContext } from './db.ts';
import { requireAuth, type AuthenticatedRequest } from './auth.ts';
import {
  filterAttendanceEntriesByWinningResources,
  getAttendanceLwwResourceKeys,
  getLwwResourceKey,
  isIncomingRevisionNewer,
  isValidRevisionClock,
} from './offlineSyncDomain.ts';

interface CapturedResponse {
  status: number;
  body: unknown;
}

interface StoredReceipt {
  request_hash: string;
  response_status: number | null;
  response_body: string | null;
}

interface ResourceRevision {
  edited_at: number;
  device_id: string;
  mutation_id: string;
}

interface StoredResourceRevision extends ResourceRevision {
  resource_hash: string;
}

interface IncomingRevision {
  editedAt: number;
  deviceId: string;
  mutation_id: string;
  resourceKey: string;
  resourceHash: string;
}

function isAttendanceBatchWrite(req: AuthenticatedRequest): boolean {
  return req.method === 'POST' &&
    new URL(req.originalUrl, 'http://localhost').pathname === '/api/attendance';
}

function getIncomingRevisions(req: AuthenticatedRequest, mutationId: string): IncomingRevision[] {
  const path = getLwwResourceKey(req.method, req.originalUrl);
  const isAttendanceBatch = isAttendanceBatchWrite(req);
  const resourceKeys = path
    ? [path]
    : isAttendanceBatch
      ? getAttendanceLwwResourceKeys(req.body)
      : [];
  if (!resourceKeys.length) return [];

  const editedAtValue = req.get('X-Client-Edited-At');
  const deviceId = String(req.get('X-Client-Device-Id') || '').trim();
  if (!editedAtValue || !deviceId) {
    throw new Error('Offline edit timestamp and device identifier are required for this resource.');
  }
  const editedAt = Number(editedAtValue);
  const clock = { editedAt, deviceId, mutationId };
  if (!isValidRevisionClock(clock)) {
    throw new Error('Invalid offline edit timestamp or device identifier.');
  }
  return resourceKeys.map((resourceKey) => ({
    ...clock,
    mutation_id: mutationId,
    resourceKey,
    resourceHash: crypto.createHash('sha256').update(resourceKey).digest('hex'),
  }));
}

function isTenantWrite(req: AuthenticatedRequest): boolean {
  const path = new URL(req.originalUrl, 'http://localhost').pathname;
  return ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) &&
    path.startsWith('/api/') &&
    !/^\/api\/(auth|super-admin|license|updates|backups)(\/|$)/.test(path);
}

function requestHash(req: AuthenticatedRequest): string {
  const body = typeof req.body === 'undefined' ? null : req.body;
  return crypto
    .createHash('sha256')
    .update(JSON.stringify({ method: req.method, path: req.originalUrl, body }))
    .digest('hex');
}

export async function idempotentTenantWrite(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  if (!isTenantWrite(req)) {
    next();
    return;
  }
  const mutationId = String(req.get('Idempotency-Key') || '').trim();
  if (!mutationId) {
    res.status(400).json({ error: 'An idempotency key is required for this change.' });
    return;
  }
  if (!/^[A-Za-z0-9._:-]{8,128}$/.test(mutationId)) {
    res.status(400).json({ error: 'Invalid idempotency key.' });
    return;
  }
  const isAttendanceBatch = isAttendanceBatchWrite(req);
  let incomingRevisions: IncomingRevision[];
  try {
    incomingRevisions = getIncomingRevisions(req, mutationId);
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : 'Invalid offline edit metadata.' });
    return;
  }

  await requireAuth(req, res, () => {
    const user = req.user;
    if (!user || !['nursery_admin', 'nursery_manager', 'nursery_staff'].includes(user.role) || !user.nurseryId) {
      next();
      return;
    }

    const hash = requestHash(req);
    runWithNurseryContext(user.nurseryId, async () => {
      const originalJson = res.json.bind(res);
      const originalSend = res.send.bind(res);
      let responseCaptured = false;
      let resolveCaptured!: (value: CapturedResponse) => void;
      const capturedResponse = new Promise<CapturedResponse>((resolve) => {
        resolveCaptured = resolve;
      });

      const capture = (body: unknown): Response => {
        if (!responseCaptured) {
          responseCaptured = true;
          resolveCaptured({ status: res.statusCode, body });
        }
        return res;
      };
      const restoreResponseMethods = () => {
        res.json = originalJson as Response['json'];
        res.send = originalSend as Response['send'];
      };

      res.json = ((body: unknown) => capture(body)) as Response['json'];
      res.send = ((body?: unknown) => capture(body)) as Response['send'];

      try {
        const outcome = await runInTransaction(async (tx) => {
          const inserted = await tx.prepare(
            `INSERT IGNORE INTO offline_mutation_receipts
              (nursery_id, user_id, mutation_id, request_hash)
             VALUES (?, ?, ?, ?)`
          ).run(user.nurseryId, user.id, mutationId, hash);

          if (inserted.changes === 0) {
            const receipt = await tx.prepare(
              `SELECT request_hash, response_status, response_body
               FROM offline_mutation_receipts
               WHERE nursery_id = ? AND user_id = ? AND mutation_id = ?
               FOR UPDATE`
            ).get<StoredReceipt>(user.nurseryId, user.id, mutationId);
            if (!receipt) throw new Error('Idempotency receipt disappeared during retry.');
            if (receipt.request_hash !== hash) {
              return {
                replay: false,
                response: { status: 409, body: { error: 'Idempotency key was reused for a different request.' } },
              };
            }
            if (receipt.response_status === null || receipt.response_body === null) {
              throw new Error('Idempotency receipt is incomplete.');
            }
            return {
              replay: true,
              response: {
                status: receipt.response_status,
                body: JSON.parse(receipt.response_body) as unknown,
              },
            };
          }

          let winningRevisions: IncomingRevision[] = [];
          if (incomingRevisions.length) {
            const placeholders = incomingRevisions.map(() => '(?, ?, ?, 0, \'\', \'\')').join(', ');
            const hashes = incomingRevisions.map((revision) => revision.resourceHash);
            await tx.prepare(
              `INSERT IGNORE INTO offline_resource_revisions
                (nursery_id, resource_hash, resource_key, edited_at, device_id, mutation_id)
               VALUES ${placeholders}`
            ).run(...incomingRevisions.flatMap((revision) => [
              user.nurseryId,
              revision.resourceHash,
              revision.resourceKey,
            ]));
            const existingRows = await tx.prepare(
              `SELECT resource_hash, edited_at, device_id, mutation_id
               FROM offline_resource_revisions
               WHERE nursery_id = ? AND resource_hash IN (${hashes.map(() => '?').join(', ')})
               FOR UPDATE`
            ).all<StoredResourceRevision>(user.nurseryId, ...hashes);
            const existingByHash = new Map(existingRows.map((revision) => [revision.resource_hash, revision]));
            for (const incomingRevision of incomingRevisions) {
              const existing = existingByHash.get(incomingRevision.resourceHash);
              if (!existing || isIncomingRevisionNewer({
                editedAt: incomingRevision.editedAt,
                deviceId: incomingRevision.deviceId,
                mutationId: incomingRevision.mutation_id,
              }, {
                editedAt: Number(existing.edited_at),
                deviceId: existing.device_id,
                mutationId: existing.mutation_id,
              })) {
                winningRevisions.push(incomingRevision);
              }
            }

            if (isAttendanceBatch) {
              const winningKeys = new Set(winningRevisions.map((revision) => revision.resourceKey));
              const requestBody = req.body as { date: string; entries: unknown[] };
              const entries = filterAttendanceEntriesByWinningResources(requestBody, winningKeys);
              if (!entries.length) {
                const response = {
                  status: 200,
                  body: { ok: true, saved: 0, superseded: incomingRevisions.length },
                };
                await tx.prepare(
                  `UPDATE offline_mutation_receipts
                   SET response_status = ?, response_body = ?
                   WHERE nursery_id = ? AND user_id = ? AND mutation_id = ?`
                ).run(
                  response.status,
                  JSON.stringify(response.body),
                  user.nurseryId,
                  user.id,
                  mutationId
                );
                return { replay: false, response };
              }
              req.body = { ...requestBody, entries };
            } else if (!winningRevisions.length) {
              const response = { status: 200, body: { ok: true, superseded: true } };
              await tx.prepare(
                `UPDATE offline_mutation_receipts
                 SET response_status = ?, response_body = ?
                 WHERE nursery_id = ? AND user_id = ? AND mutation_id = ?`
              ).run(
                response.status,
                JSON.stringify(response.body),
                user.nurseryId,
                user.id,
                mutationId
              );
              return { replay: false, response };
            }
          }

          next();
          const response = await capturedResponse;
          if (response.status >= 500) {
            throw Object.assign(new Error('Roll back failed write before returning its response.'), { capturedResponse: response });
          }
          await tx.prepare(
            `UPDATE offline_mutation_receipts
             SET response_status = ?, response_body = ?
             WHERE nursery_id = ? AND user_id = ? AND mutation_id = ?`
          ).run(
            response.status,
            JSON.stringify(response.body ?? null),
            user.nurseryId,
            user.id,
            mutationId
          );
          if (response.status >= 200 && response.status < 300) {
            for (const incomingRevision of winningRevisions) {
              await tx.prepare(
                `UPDATE offline_resource_revisions
                 SET edited_at = ?, device_id = ?, mutation_id = ?
                 WHERE nursery_id = ? AND resource_hash = ?`
              ).run(
                incomingRevision.editedAt,
                incomingRevision.deviceId,
                mutationId,
                user.nurseryId,
                incomingRevision.resourceHash
              );
            }
          }
          return { replay: false, response };
        });

        restoreResponseMethods();
        res.status(outcome.response.status);
        originalJson(outcome.response.body);
      } catch (error) {
        restoreResponseMethods();
        const failedResponse = error && typeof error === 'object' && 'capturedResponse' in error
          ? (error as { capturedResponse: CapturedResponse }).capturedResponse
          : null;
        if (failedResponse) {
          res.status(failedResponse.status);
          originalJson(failedResponse.body);
          return;
        }
        next(error);
      } finally {
        restoreResponseMethods();
      }
    }).catch(next);
  });
}
