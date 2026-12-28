import type { Express, Response } from 'express';
import { getDb, runInTransaction, todayISO, type DatabaseConnection } from '../db.ts';
import { requireNurseryManager, requireTenantAuth, type AuthenticatedRequest } from '../auth.ts';
import { hasNurseryManagementAccess } from '../nurseryMemberships.ts';
import { imageHasValidSignature, isIsoDate, nextDueDate, type TaskRecurrence } from '../taskDomain.ts';

type TaskStatus = 'PENDING' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED';

const TASK_TYPES = new Set(['WATERING', 'SOWING', 'TRANSPLANTING', 'SPRAYING', 'PACKING', 'DISPATCH', 'CUSTOM']);
const TASK_PRIORITIES = new Set(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']);
const TASK_STATUSES = new Set<TaskStatus>(['PENDING', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED']);
const TASK_RECURRENCES = new Set<TaskRecurrence>(['NONE', 'DAILY', 'WEEKLY', 'MONTHLY']);
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

function tenantId(req: AuthenticatedRequest): number {
  const id = req.user?.nurseryId;
  if (!id) throw new Error('Nursery context is required.');
  return id;
}

function toStr(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function toNum(value: unknown): number {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

async function getAccessibleTask(req: AuthenticatedRequest, id: number) {
  const task = await getDb().prepare(
    `SELECT t.*, u.name AS assigned_user_name, l.name AS assigned_labour_name
     FROM tasks t
     LEFT JOIN users u ON u.id = t.assigned_to_user_id AND u.nursery_id = t.nursery_id
     LEFT JOIN labour l ON l.id = t.assigned_to_labour_id AND l.nursery_id = t.nursery_id
     WHERE t.id = ? AND t.nursery_id = ?`
  ).get<{
    id: number;
    nursery_id: number;
    created_by: number;
    assigned_to_user_id: number | null;
    status: TaskStatus;
    recurrence_rule: TaskRecurrence;
    recurrence_end_date: string | null;
    due_date: string;
    [key: string]: unknown;
  }>(id, tenantId(req));
  if (!task) return null;
  const user = req.user!;
  if (
    !hasNurseryManagementAccess(user.role) &&
    task.created_by !== user.id &&
    task.assigned_to_user_id !== user.id
  ) {
    return null;
  }
  return task;
}

async function addActivity(
  db: DatabaseConnection,
  nurseryId: number,
  taskId: number,
  actorId: number,
  eventType: string,
  details: string
): Promise<void> {
  await db.prepare(
    `INSERT INTO task_activity (nursery_id, task_id, actor_user_id, event_type, details)
     VALUES (?, ?, ?, ?, ?)`
  ).run(nurseryId, taskId, actorId, eventType, details.slice(0, 2048));
}

export function registerTaskRoutes(app: Express): void {
  app.get('/api/tasks', requireTenantAuth, async (req: AuthenticatedRequest, res) => {
    const nursery = tenantId(req);
    const user = req.user!;
    const view = toStr(req.query.view);
    const from = toStr(req.query.from);
    const to = toStr(req.query.to);
    let sql = `SELECT t.id, t.title, t.task_type, t.custom_type, t.status, t.priority, t.due_date,
      t.assigned_to_user_id, t.assigned_to_labour_id, t.recurrence_rule, t.recurrence_end_date, t.notes, t.created_by, t.created_at,
      u.name AS assigned_user_name, l.name AS assigned_labour_name,
      (SELECT COUNT(*) FROM task_attachments a WHERE a.task_id = t.id AND a.nursery_id = t.nursery_id) AS attachment_count
      FROM tasks t
      LEFT JOIN users u ON u.id = t.assigned_to_user_id AND u.nursery_id = t.nursery_id
      LEFT JOIN labour l ON l.id = t.assigned_to_labour_id AND l.nursery_id = t.nursery_id
      WHERE t.nursery_id = ?`;
    const params: Array<string | number> = [nursery];

    if (!hasNurseryManagementAccess(user.role)) {
      sql += ' AND (t.assigned_to_user_id = ? OR t.created_by = ?)';
      params.push(user.id, user.id);
    }
    if (view === 'my') {
      sql += ' AND t.assigned_to_user_id = ?';
      params.push(user.id);
    } else if (view === 'assigned') {
      sql += ' AND (t.assigned_to_user_id IS NOT NULL OR t.assigned_to_labour_id IS NOT NULL)';
    } else if (view === 'today') {
      sql += ' AND t.due_date = ? AND t.status NOT IN (?, ?)';
      params.push(todayISO(), 'COMPLETED', 'CANCELLED');
    } else if (view === 'completed') {
      sql += ' AND t.status = ?';
      params.push('COMPLETED');
    } else if (view === 'calendar') {
      if (from && !isIsoDate(from)) {
        res.status(400).json({ error: 'Calendar start date must be a valid ISO date.' });
        return;
      }
      if (to && !isIsoDate(to)) {
        res.status(400).json({ error: 'Calendar end date must be a valid ISO date.' });
        return;
      }
      if (from && to && from > to) {
        res.status(400).json({ error: 'Calendar start date must be on or before its end date.' });
        return;
      }
      if (from) {
        sql += ' AND t.due_date >= ?';
        params.push(from);
      }
      if (to) {
        sql += ' AND t.due_date <= ?';
        params.push(to);
      }
    }
    sql += ' ORDER BY t.due_date ASC, FIELD(t.priority, ?, ?, ?, ?) ASC, t.id DESC LIMIT 500';
    params.push('CRITICAL', 'HIGH', 'MEDIUM', 'LOW');
    res.json({ tasks: await getDb().prepare(sql).all(...params) });
  });

  app.post('/api/tasks', requireNurseryManager, async (req: AuthenticatedRequest, res: Response) => {
    const nursery = tenantId(req);
    const body = req.body ?? {};
    const title = toStr(body.title);
    const taskType = toStr(body.task_type).toUpperCase();
    const customType = toStr(body.custom_type);
    const priority = toStr(body.priority).toUpperCase();
    const dueDate = toStr(body.due_date);
    const recurrence = toStr(body.recurrence_rule || 'NONE').toUpperCase() as TaskRecurrence;
    const recurrenceEnd = toStr(body.recurrence_end_date);
    const assignedUserId = toNum(body.assigned_to_user_id) || null;
    const assignedLabourId = toNum(body.assigned_to_labour_id) || null;
    if (!title || title.length > 255 || !TASK_TYPES.has(taskType) || !TASK_PRIORITIES.has(priority)) {
      res.status(400).json({ error: 'Enter a task title, supported task type, and priority.' });
      return;
    }
    if (taskType === 'CUSTOM' && !customType) {
      res.status(400).json({ error: 'Enter a name for the custom task type.' });
      return;
    }
    if (!isIsoDate(dueDate) || (recurrenceEnd && !isIsoDate(recurrenceEnd))) {
      res.status(400).json({ error: 'Enter a valid due date and recurrence end date.' });
      return;
    }
    if (!TASK_RECURRENCES.has(recurrence) || (recurrenceEnd && recurrenceEnd < dueDate)) {
      res.status(400).json({ error: 'Choose a valid recurrence and end date.' });
      return;
    }
    if ((assignedUserId && assignedLabourId) || (!assignedUserId && !assignedLabourId)) {
      res.status(400).json({ error: 'Assign the task to one staff member or one labourer.' });
      return;
    }
    const db = getDb();
    if (assignedUserId) {
      const assignee = await db.prepare(
        `SELECT id FROM users WHERE id = ? AND nursery_id = ? AND is_active = 1
         AND role IN ('nursery_admin', 'nursery_user')`
      ).get(assignedUserId, nursery);
      if (!assignee) {
        res.status(400).json({ error: 'Selected staff member is not active in this nursery.' });
        return;
      }
    }
    if (assignedLabourId) {
      const assignee = await db.prepare(
        "SELECT id FROM labour WHERE id = ? AND nursery_id = ? AND status = 'ACTIVE'"
      ).get(assignedLabourId, nursery);
      if (!assignee) {
        res.status(400).json({ error: 'Selected labourer is not active in this nursery.' });
        return;
      }
    }
    const created = await runInTransaction(async (txDb) => {
      const result = await txDb.prepare(
        `INSERT INTO tasks
         (nursery_id, title, task_type, custom_type, notes, assigned_to_user_id, assigned_to_labour_id,
          priority, status, due_date, recurrence_rule, recurrence_end_date, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?, ?, ?)`
      ).run(
        nursery, title, taskType, customType, toStr(body.notes), assignedUserId, assignedLabourId,
        priority, dueDate, recurrence, recurrenceEnd || null, req.user!.id
      );
      const id = Number(result.lastInsertRowid);
      await txDb.prepare(
        `INSERT INTO task_activity (nursery_id, task_id, actor_user_id, event_type, details)
         VALUES (?, ?, ?, 'CREATED', ?)`
      ).run(nursery, id, req.user!.id, `Created ${taskType === 'CUSTOM' ? customType : taskType} task: ${title}`);
      return id;
    });
    res.status(201).json({ id: created });
  });

  app.put('/api/tasks/:id', requireNurseryManager, async (req: AuthenticatedRequest, res: Response) => {
    const nursery = tenantId(req);
    const id = toNum(req.params.id);
    const body = req.body ?? {};
    const title = toStr(body.title);
    const taskType = toStr(body.task_type).toUpperCase();
    const customType = toStr(body.custom_type);
    const priority = toStr(body.priority).toUpperCase();
    const dueDate = toStr(body.due_date);
    const recurrence = toStr(body.recurrence_rule || 'NONE').toUpperCase() as TaskRecurrence;
    const recurrenceEnd = toStr(body.recurrence_end_date);
    const assignedUserId = toNum(body.assigned_to_user_id) || null;
    const assignedLabourId = toNum(body.assigned_to_labour_id) || null;
    if (!id || !title || title.length > 255 || !TASK_TYPES.has(taskType) || !TASK_PRIORITIES.has(priority)) {
      res.status(400).json({ error: 'Enter a task title, supported task type, and priority.' });
      return;
    }
    if (taskType === 'CUSTOM' && !customType) {
      res.status(400).json({ error: 'Enter a name for the custom task type.' });
      return;
    }
    if (!isIsoDate(dueDate) || (recurrenceEnd && !isIsoDate(recurrenceEnd))) {
      res.status(400).json({ error: 'Enter a valid due date and recurrence end date.' });
      return;
    }
    if (!TASK_RECURRENCES.has(recurrence) || (recurrenceEnd && recurrenceEnd < dueDate)) {
      res.status(400).json({ error: 'Choose a valid recurrence and end date.' });
      return;
    }
    if ((assignedUserId && assignedLabourId) || (!assignedUserId && !assignedLabourId)) {
      res.status(400).json({ error: 'Assign the task to one staff member or one labourer.' });
      return;
    }
    const db = getDb();
    if (assignedUserId) {
      const assignee = await db.prepare(
        `SELECT id FROM users WHERE id = ? AND nursery_id = ? AND is_active = 1
         AND role IN ('nursery_admin', 'nursery_user')`
      ).get(assignedUserId, nursery);
      if (!assignee) {
        res.status(400).json({ error: 'Selected staff member is not active in this nursery.' });
        return;
      }
    }
    if (assignedLabourId) {
      const assignee = await db.prepare(
        "SELECT id FROM labour WHERE id = ? AND nursery_id = ? AND status = 'ACTIVE'"
      ).get(assignedLabourId, nursery);
      if (!assignee) {
        res.status(400).json({ error: 'Selected labourer is not active in this nursery.' });
        return;
      }
    }
    try {
      await runInTransaction(async (txDb) => {
        const existing = await txDb.prepare(
          'SELECT status FROM tasks WHERE id = ? AND nursery_id = ? FOR UPDATE'
        ).get<{ status: TaskStatus }>(id, nursery);
        if (!existing) throw new Error('Task not found.');
        if (existing.status === 'COMPLETED' || existing.status === 'CANCELLED') {
          throw new Error('Completed or cancelled tasks cannot be edited.');
        }
        await txDb.prepare(
          `UPDATE tasks SET title = ?, task_type = ?, custom_type = ?, notes = ?,
           assigned_to_user_id = ?, assigned_to_labour_id = ?, priority = ?, due_date = ?,
           recurrence_rule = ?, recurrence_end_date = ?, updated_at = CURRENT_TIMESTAMP
           WHERE id = ? AND nursery_id = ?`
        ).run(
          title, taskType, customType, toStr(body.notes), assignedUserId, assignedLabourId,
          priority, dueDate, recurrence, recurrenceEnd || null, id, nursery
        );
        await addActivity(txDb, nursery, id, req.user!.id, 'UPDATED', 'Task details updated.');
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Task could not be updated.';
      res.status(message === 'Task not found.' ? 404 : message.startsWith('Completed or cancelled') ? 409 : 400)
        .json({ error: message });
      return;
    }
    res.json({ ok: true });
  });

  app.patch('/api/tasks/:id/status', requireTenantAuth, async (req: AuthenticatedRequest, res: Response) => {
    const nursery = tenantId(req);
    const id = toNum(req.params.id);
    const status = toStr(req.body?.status).toUpperCase() as TaskStatus;
    if (!id || !TASK_STATUSES.has(status)) {
      res.status(400).json({ error: 'Choose a valid task status.' });
      return;
    }
    try {
      const result = await runInTransaction(async (txDb) => {
        const task = await txDb.prepare(
          `SELECT id, title, task_type, custom_type, created_by, assigned_to_user_id, assigned_to_labour_id,
           status, due_date, recurrence_rule, recurrence_end_date, notes, priority
           FROM tasks WHERE id = ? AND nursery_id = ? FOR UPDATE`
        ).get<{
          id: number; title: string; task_type: string; custom_type: string; created_by: number;
          assigned_to_user_id: number | null; assigned_to_labour_id: number | null; status: TaskStatus;
          due_date: string; recurrence_rule: TaskRecurrence; recurrence_end_date: string | null;
          notes: string; priority: string;
        }>(id, nursery);
        if (!task) throw new Error('Task not found.');
        const user = req.user!;
        if (
          !hasNurseryManagementAccess(user.role) &&
          task.created_by !== user.id &&
          task.assigned_to_user_id !== user.id
        ) {
          throw new Error('You are not allowed to update this task.');
        }
        if (task.status === 'COMPLETED' || task.status === 'CANCELLED') {
          throw new Error('Completed or cancelled tasks cannot be changed.');
        }
        if (task.status === status) return { nextTaskId: null };
        await txDb.prepare(
          `UPDATE tasks SET status = ?, completed_at = ?, updated_at = CURRENT_TIMESTAMP
           WHERE id = ? AND nursery_id = ?`
        ).run(status, status === 'COMPLETED' ? new Date().toISOString().slice(0, 19).replace('T', ' ') : null, id, nursery);
        await txDb.prepare(
          `INSERT INTO task_activity (nursery_id, task_id, actor_user_id, event_type, details)
           VALUES (?, ?, ?, 'STATUS_CHANGED', ?)`
        ).run(nursery, id, user.id, `${task.status} → ${status}`);

        let nextTaskId: number | null = null;
        if (status === 'COMPLETED' && task.recurrence_rule !== 'NONE') {
          const nextDate = nextDueDate(task.due_date, task.recurrence_rule);
          if (!task.recurrence_end_date || nextDate <= task.recurrence_end_date) {
            const inserted = await txDb.prepare(
              `INSERT INTO tasks
               (nursery_id, title, task_type, custom_type, notes, assigned_to_user_id, assigned_to_labour_id,
                priority, status, due_date, recurrence_rule, recurrence_end_date, parent_task_id, created_by)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?, ?, ?, ?)`
            ).run(
              nursery, task.title, task.task_type, task.custom_type, task.notes,
              task.assigned_to_user_id, task.assigned_to_labour_id, task.priority, nextDate,
              task.recurrence_rule, task.recurrence_end_date, task.id, task.created_by
            );
            nextTaskId = Number(inserted.lastInsertRowid);
            await txDb.prepare(
              `INSERT INTO task_activity (nursery_id, task_id, actor_user_id, event_type, details)
               VALUES (?, ?, ?, 'CREATED', ?)`
            ).run(nursery, nextTaskId, user.id, `Recurring task created from task ${task.id}.`);
          }
        }
        return { nextTaskId };
      });
      res.json({ ok: true, next_task_id: result.nextTaskId });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Task status could not be updated.' });
    }
  });

  app.get('/api/tasks/:id', requireTenantAuth, async (req: AuthenticatedRequest, res) => {
    const task = await getAccessibleTask(req, toNum(req.params.id));
    if (!task) {
      res.status(404).json({ error: 'Task not found.' });
      return;
    }
    const nursery = tenantId(req);
    const id = Number(task.id);
    const [comments, activity, attachments] = await Promise.all([
      getDb().prepare(
        `SELECT c.id, c.comment, c.created_at, u.name AS author_name
         FROM task_comments c JOIN users u ON u.id = c.user_id AND u.nursery_id = c.nursery_id
         WHERE c.task_id = ? AND c.nursery_id = ? ORDER BY c.id DESC LIMIT 100`
      ).all(id, nursery),
      getDb().prepare(
        `SELECT a.id, a.event_type, a.details, a.created_at, u.name AS actor_name
         FROM task_activity a JOIN users u ON u.id = a.actor_user_id AND u.nursery_id = a.nursery_id
         WHERE a.task_id = ? AND a.nursery_id = ? ORDER BY a.id DESC LIMIT 100`
      ).all(id, nursery),
      getDb().prepare(
        `SELECT id, file_name, mime_type, file_size, uploaded_by, created_at
         FROM task_attachments WHERE task_id = ? AND nursery_id = ? ORDER BY id DESC`
      ).all(id, nursery),
    ]);
    res.json({ task, comments, activity, attachments });
  });

  app.post('/api/tasks/:id/comments', requireTenantAuth, async (req: AuthenticatedRequest, res: Response) => {
    const task = await getAccessibleTask(req, toNum(req.params.id));
    const comment = toStr(req.body?.comment);
    if (!task) {
      res.status(404).json({ error: 'Task not found.' });
      return;
    }
    if (!comment || comment.length > 2000) {
      res.status(400).json({ error: 'Enter a comment of up to 2,000 characters.' });
      return;
    }
    const nursery = tenantId(req);
    await runInTransaction(async (txDb) => {
      await txDb.prepare(
        'INSERT INTO task_comments (nursery_id, task_id, user_id, comment) VALUES (?, ?, ?, ?)'
      ).run(nursery, Number(task.id), req.user!.id, comment);
      await txDb.prepare(
        `INSERT INTO task_activity (nursery_id, task_id, actor_user_id, event_type, details)
         VALUES (?, ?, ?, 'COMMENTED', ?)`
      ).run(nursery, Number(task.id), req.user!.id, 'Added a task comment.');
    });
    res.status(201).json({ ok: true });
  });

  app.post('/api/tasks/:id/attachments', requireTenantAuth, async (req: AuthenticatedRequest, res: Response) => {
    const task = await getAccessibleTask(req, toNum(req.params.id));
    if (!task) {
      res.status(404).json({ error: 'Task not found.' });
      return;
    }
    const fileName = toStr(req.body?.file_name).replace(/[^a-zA-Z0-9._ -]/g, '_').slice(0, 255);
    const mimeType = toStr(req.body?.mime_type).toLowerCase();
    const encoded = toStr(req.body?.data_base64).replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '');
    if (!fileName || !IMAGE_TYPES.has(mimeType) || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
      res.status(400).json({ error: 'Upload a JPEG, PNG, or WebP image.' });
      return;
    }
    const bytes = Buffer.from(encoded, 'base64');
    if (!bytes.length || bytes.length > MAX_IMAGE_BYTES) {
      res.status(400).json({ error: 'Each task image must be smaller than 2 MB.' });
      return;
    }
    if (!imageHasValidSignature(mimeType, bytes)) {
      res.status(400).json({ error: 'Image content does not match the selected image type.' });
      return;
    }
    const result = await runInTransaction(async (txDb) => {
      const inserted = await txDb.prepare(
        `INSERT INTO task_attachments (nursery_id, task_id, file_name, mime_type, file_size, image_data, uploaded_by)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(tenantId(req), Number(task.id), fileName, mimeType, bytes.length, bytes, req.user!.id);
      await txDb.prepare(
        `INSERT INTO task_activity (nursery_id, task_id, actor_user_id, event_type, details)
         VALUES (?, ?, ?, 'ATTACHMENT_ADDED', ?)`
      ).run(tenantId(req), Number(task.id), req.user!.id, `Added image ${fileName}.`);
      return Number(inserted.lastInsertRowid);
    });
    res.status(201).json({ id: result, file_name: fileName });
  });

  app.get('/api/tasks/:id/attachments/:attachmentId', requireTenantAuth, async (req: AuthenticatedRequest, res: Response) => {
    const task = await getAccessibleTask(req, toNum(req.params.id));
    if (!task) {
      res.status(404).json({ error: 'Task not found.' });
      return;
    }
    const attachment = await getDb().prepare(
      `SELECT file_name, mime_type, image_data FROM task_attachments
       WHERE id = ? AND task_id = ? AND nursery_id = ?`
    ).get<{ file_name: string; mime_type: string; image_data: Buffer }>(
      toNum(req.params.attachmentId), Number(task.id), tenantId(req)
    );
    if (!attachment) {
      res.status(404).json({ error: 'Task image not found.' });
      return;
    }
    res.setHeader('Content-Type', attachment.mime_type);
    res.setHeader('Content-Disposition', `inline; filename="${attachment.file_name}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(attachment.image_data);
  });
}
