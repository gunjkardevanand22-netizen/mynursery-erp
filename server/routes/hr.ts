import type { Express, Response } from 'express';
import { getDb, runInTransaction, type DatabaseConnection } from '../db.ts';
import { requireNurseryManager, requireTenantAuth, type AuthenticatedRequest } from '../auth.ts';
import {
  calculatePayrollBase,
  calculatePayableDays,
  calculateSalaryNet,
  isValidIsoDate,
  parseCsvRows,
  type AttendanceStatus,
  type WorkerType,
} from '../hrDomain.ts';

const ATTENDANCE_STATUSES = new Set<AttendanceStatus>(['PRESENT', 'HALF_DAY', 'LEAVE', 'ABSENT']);
const DEVICE_PROVIDERS = new Set(['ZKTECO', 'ESSL', 'CSV']);
const MAX_IMPORT_ROWS = 2000;

interface HrWorker {
  worker_type: WorkerType;
  worker_id: number;
  name: string;
  mobile: string;
  salary_basis: 'MONTHLY' | 'DAILY';
  rate_amount: number;
  hourly_rate: number;
  working_days_per_month: number;
  paid_leave_days_per_month: number;
}

function nurseryId(req: AuthenticatedRequest): number {
  const id = req.user?.nurseryId;
  if (!id) throw new Error('Nursery context is required.');
  return id;
}

function toText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function toNumber(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

function validClock(value: string): boolean {
  return value === '' || /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

async function getWorkers(db: DatabaseConnection, nursery: number): Promise<HrWorker[]> {
  return db.prepare(
    `SELECT 'STAFF' AS worker_type, u.id AS worker_id, u.name, u.mobile,
       COALESCE(sp.salary_basis, 'MONTHLY') AS salary_basis,
       COALESCE(sp.rate_amount, 0) AS rate_amount,
       COALESCE(sp.hourly_rate, 0) AS hourly_rate,
       COALESCE(sp.working_days_per_month, 26) AS working_days_per_month,
       COALESCE(sp.paid_leave_days_per_month, 0) AS paid_leave_days_per_month
     FROM users u
     LEFT JOIN salary_profiles sp
       ON sp.nursery_id = u.nursery_id AND sp.staff_user_id = u.id
     WHERE u.nursery_id = ? AND u.is_active = 1 AND u.role IN ('nursery_admin', 'nursery_user')
     UNION ALL
     SELECT 'LABOUR' AS worker_type, l.id AS worker_id, l.name, l.mobile,
       COALESCE(sp.salary_basis, 'DAILY') AS salary_basis,
       COALESCE(sp.rate_amount, l.daily_wage) AS rate_amount,
       COALESCE(sp.hourly_rate, l.hourly_rate) AS hourly_rate,
       COALESCE(sp.working_days_per_month, 26) AS working_days_per_month,
       COALESCE(sp.paid_leave_days_per_month, 0) AS paid_leave_days_per_month
     FROM labour l
     LEFT JOIN salary_profiles sp
       ON sp.nursery_id = l.nursery_id AND sp.labour_id = l.id
     WHERE l.nursery_id = ? AND l.status = 'ACTIVE'
     ORDER BY name ASC`
  ).all<HrWorker>(nursery, nursery);
}

async function getAttendanceWorkers(
  db: DatabaseConnection,
  nursery: number
): Promise<Array<Pick<HrWorker, 'worker_type' | 'worker_id' | 'name' | 'mobile'>>> {
  return db.prepare(
    `SELECT 'STAFF' AS worker_type, u.id AS worker_id, u.name, u.mobile
     FROM users u
     WHERE u.nursery_id = ? AND u.is_active = 1 AND u.role IN ('nursery_admin', 'nursery_user')
     UNION ALL
     SELECT 'LABOUR' AS worker_type, l.id AS worker_id, l.name, l.mobile
     FROM labour l
     WHERE l.nursery_id = ? AND l.status = 'ACTIVE'
     ORDER BY name ASC`
  ).all(nursery, nursery);
}

async function validateWorker(
  db: DatabaseConnection,
  nursery: number,
  workerType: WorkerType,
  workerId: number
): Promise<boolean> {
  const sql = workerType === 'STAFF'
    ? `SELECT id FROM users WHERE id = ? AND nursery_id = ? AND is_active = 1
       AND role IN ('nursery_admin', 'nursery_user')`
    : "SELECT id FROM labour WHERE id = ? AND nursery_id = ? AND status = 'ACTIVE'";
  return Boolean(await db.prepare(sql).get(workerId, nursery));
}

async function upsertAttendance(
  db: DatabaseConnection,
  data: {
    nursery: number;
    workerType: WorkerType;
    workerId: number;
    date: string;
    status: AttendanceStatus;
    checkIn: string;
    checkOut: string;
    overtime: number;
    source: 'MANUAL' | 'CSV' | 'BIOMETRIC';
    deviceId: number | null;
    externalRef: string;
    notes: string;
    actorId: number;
  }
): Promise<void> {
  const isStaff = data.workerType === 'STAFF';
  const checkIn = data.checkIn ? `${data.date} ${data.checkIn}:00` : null;
  const checkOut = data.checkOut ? `${data.date} ${data.checkOut}:00` : null;
  await db.prepare(
    `INSERT INTO attendance_logs
      (nursery_id, worker_type, staff_user_id, labour_id, attendance_date, status, check_in, check_out,
       overtime_hours, source, device_id, external_ref, notes, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       status = VALUES(status), check_in = VALUES(check_in), check_out = VALUES(check_out),
       overtime_hours = VALUES(overtime_hours), source = VALUES(source), device_id = VALUES(device_id),
       external_ref = VALUES(external_ref), notes = VALUES(notes), created_by = VALUES(created_by),
       updated_at = CURRENT_TIMESTAMP`
  ).run(
    data.nursery, data.workerType, isStaff ? data.workerId : null, isStaff ? null : data.workerId,
    data.date, data.status, checkIn, checkOut, data.overtime, data.source, data.deviceId,
    data.externalRef, data.notes, data.actorId
  );
}

function parseMonth(value: string): { start: string; end: string; days: number } | null {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) return null;
  const [year, month] = value.split('-').map(Number);
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return { start: `${value}-01`, end: `${value}-${String(days).padStart(2, '0')}`, days };
}

async function assertAttendanceWritable(
  db: DatabaseConnection,
  nursery: number,
  month: string
): Promise<void> {
  await db.prepare(
    `INSERT IGNORE INTO attendance_periods (nursery_id, period_month, status)
     VALUES (?, ?, 'OPEN')`
  ).run(nursery, month);
  const period = await db.prepare(
    `SELECT status FROM attendance_periods
     WHERE nursery_id = ? AND period_month = ? FOR UPDATE`
  ).get<{ status: string }>(nursery, month);
  if (period?.status === 'VERIFIED') {
    throw new Error('Attendance is verified for this month. Reopen it before making changes.');
  }
  const finalized = await db.prepare(
    `SELECT 1 FROM salary_records
     WHERE nursery_id = ? AND period_month = ? AND status IN ('APPROVED', 'PAID') LIMIT 1`
  ).get(nursery, month);
  if (finalized) {
    throw new Error('Attendance cannot be changed after payroll approval or payment.');
  }
}

export function registerHrRoutes(app: Express): void {
  app.get('/api/hr/workers', requireNurseryManager, async (req: AuthenticatedRequest, res) => {
    res.json({ workers: await getWorkers(getDb(), nurseryId(req)) });
  });

  app.get('/api/attendance', requireTenantAuth, async (req: AuthenticatedRequest, res) => {
    const date = toText(req.query.date);
    if (!isValidIsoDate(date)) {
      res.status(400).json({ error: 'Attendance date must be a valid ISO date.' });
      return;
    }
    const nursery = nurseryId(req);
    const [workers, logs] = await Promise.all([
      getAttendanceWorkers(getDb(), nursery),
      getDb().prepare(
        `SELECT id, worker_type, staff_user_id, labour_id, status, check_in, check_out,
          overtime_hours, source, notes
         FROM attendance_logs WHERE nursery_id = ? AND attendance_date = ?`
      ).all<{
        id: number;
        worker_type: WorkerType;
        staff_user_id: number | null;
        labour_id: number | null;
        status: AttendanceStatus;
        check_in: string | null;
        check_out: string | null;
        overtime_hours: number;
        source: string;
        notes: string;
      }>(nursery, date),
    ]);
    const byWorker = new Map(logs.map((log) => [
      `${log.worker_type}:${log.worker_type === 'STAFF' ? log.staff_user_id : log.labour_id}`,
      log,
    ]));
    res.json({
      date,
      records: workers.map((worker) => ({
        ...worker,
        attendance: byWorker.get(`${worker.worker_type}:${worker.worker_id}`) ?? null,
      })),
    });
  });

  app.get('/api/attendance/summary', requireNurseryManager, async (req: AuthenticatedRequest, res) => {
    const period = toText(req.query.month);
    const range = parseMonth(period);
    if (!range) {
      res.status(400).json({ error: 'Attendance month must use YYYY-MM format.' });
      return;
    }
    const records = await getDb().prepare(
      `SELECT a.worker_type, COALESCE(u.name, l.name) AS worker_name,
        SUM(a.status = 'PRESENT') AS present_days,
        SUM(a.status = 'HALF_DAY') AS half_days,
        SUM(a.status = 'LEAVE') AS leave_days,
        SUM(a.status = 'ABSENT') AS absent_days,
        SUM(a.status = 'PRESENT') + SUM(a.status = 'HALF_DAY') * 0.5 +
          LEAST(SUM(a.status = 'LEAVE'), COALESCE(sp.paid_leave_days_per_month, 0)) AS payable_days,
        SUM(a.overtime_hours) AS overtime_hours
       FROM attendance_logs a
       LEFT JOIN users u ON u.id = a.staff_user_id AND u.nursery_id = a.nursery_id
       LEFT JOIN labour l ON l.id = a.labour_id AND l.nursery_id = a.nursery_id
       LEFT JOIN salary_profiles sp ON sp.nursery_id = a.nursery_id
         AND ((a.worker_type = 'STAFF' AND sp.staff_user_id = a.staff_user_id)
           OR (a.worker_type = 'LABOUR' AND sp.labour_id = a.labour_id))
       WHERE a.nursery_id = ? AND a.attendance_date BETWEEN ? AND ?
       GROUP BY a.worker_type, a.staff_user_id, a.labour_id, worker_name, sp.paid_leave_days_per_month
       ORDER BY worker_name ASC`
    ).all(nurseryId(req), range.start, range.end);
    res.json({ month: period, records });
  });

  app.post('/api/attendance', requireNurseryManager, async (req: AuthenticatedRequest, res: Response) => {
    const date = toText(req.body?.date);
    const entries: unknown[] = req.body?.entries;
    if (!isValidIsoDate(date) || !Array.isArray(entries) || entries.length > 500) {
      res.status(400).json({ error: 'Provide a valid date and up to 500 attendance records.' });
      return;
    }
    const nursery = nurseryId(req);
    const actorId = req.user!.id;
    try {
      await runInTransaction(async (db) => {
        await assertAttendanceWritable(db, nursery, date.slice(0, 7));
        for (const raw of entries) {
          const entry = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
          const workerType = toText(entry.worker_type).toUpperCase() as WorkerType;
          const workerId = toNumber(entry.worker_id);
          const status = toText(entry.status).toUpperCase() as AttendanceStatus;
          const checkIn = toText(entry.check_in);
          const checkOut = toText(entry.check_out);
          const overtime = toNumber(entry.overtime_hours ?? 0);
          if (
            !['STAFF', 'LABOUR'].includes(workerType) || !Number.isInteger(workerId) || workerId <= 0 ||
            !ATTENDANCE_STATUSES.has(status) || !validClock(checkIn) || !validClock(checkOut) ||
            !Number.isFinite(overtime) || overtime < 0 || overtime > 24 ||
            (checkIn && checkOut && checkOut < checkIn)
          ) throw new Error('Each attendance record must have a valid worker, status, time, and overtime value.');
          if (!await validateWorker(db, nursery, workerType, workerId)) {
            throw new Error('A selected staff member or labourer is not active in this nursery.');
          }
          await upsertAttendance(db, {
            nursery, workerType, workerId, date, status,
            checkIn: status === 'PRESENT' || status === 'HALF_DAY' ? checkIn : '',
            checkOut: status === 'PRESENT' || status === 'HALF_DAY' ? checkOut : '',
            overtime: status === 'PRESENT' || status === 'HALF_DAY' ? overtime : 0,
            source: 'MANUAL', deviceId: null, externalRef: '',
            notes: toText(entry.notes).slice(0, 2000), actorId,
          });
        }
      });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Attendance could not be saved.' });
      return;
    }
    res.json({ ok: true, saved: entries.length });
  });

  app.get('/api/attendance/period', requireNurseryManager, async (req: AuthenticatedRequest, res) => {
    const month = toText(req.query.month);
    if (!parseMonth(month)) {
      res.status(400).json({ error: 'Attendance month must use YYYY-MM format.' });
      return;
    }
    const period = await getDb().prepare(
      `SELECT status, verified_at FROM attendance_periods
       WHERE nursery_id = ? AND period_month = ?`
    ).get<{ status: 'OPEN' | 'VERIFIED'; verified_at: string | null }>(nurseryId(req), month);
    res.json({ month, status: period?.status ?? 'OPEN', verified_at: period?.verified_at ?? null });
  });

  app.post('/api/attendance/period/:month/verify', requireNurseryManager, async (req: AuthenticatedRequest, res) => {
    const month = toText(req.params.month);
    if (!parseMonth(month)) {
      res.status(400).json({ error: 'Attendance month must use YYYY-MM format.' });
      return;
    }
    await runInTransaction(async (db) => {
      await db.prepare(
        `INSERT IGNORE INTO attendance_periods (nursery_id, period_month, status)
         VALUES (?, ?, 'OPEN')`
      ).run(nurseryId(req), month);
      await db.prepare(
        `SELECT id FROM attendance_periods
         WHERE nursery_id = ? AND period_month = ? FOR UPDATE`
      ).get(nurseryId(req), month);
      await db.prepare(
        `UPDATE attendance_periods
         SET status = 'VERIFIED', verified_by = ?, verified_at = CURRENT_TIMESTAMP,
           updated_at = CURRENT_TIMESTAMP
         WHERE nursery_id = ? AND period_month = ?`
      ).run(req.user!.id, nurseryId(req), month);
    });
    res.json({ month, status: 'VERIFIED' });
  });

  app.post('/api/attendance/period/:month/reopen', requireNurseryManager, async (req: AuthenticatedRequest, res) => {
    const month = toText(req.params.month);
    if (!parseMonth(month)) {
      res.status(400).json({ error: 'Attendance month must use YYYY-MM format.' });
      return;
    }
    const nursery = nurseryId(req);
    try {
      await runInTransaction(async (db) => {
        const period = await db.prepare(
          `SELECT status FROM attendance_periods
           WHERE nursery_id = ? AND period_month = ? FOR UPDATE`
        ).get<{ status: string }>(nursery, month);
        if (!period) throw new Error('Attendance period was not found.');
        const finalized = await db.prepare(
          `SELECT 1 FROM salary_records
           WHERE nursery_id = ? AND period_month = ? AND status IN ('APPROVED', 'PAID') LIMIT 1`
        ).get(nursery, month);
        if (finalized) throw new Error('Attendance cannot be reopened after payroll approval or payment.');
        await db.prepare(
          `UPDATE attendance_periods
           SET status = 'OPEN', verified_by = NULL, verified_at = NULL, updated_at = CURRENT_TIMESTAMP
           WHERE nursery_id = ? AND period_month = ?`
        ).run(nursery, month);
      });
    } catch (error) {
      res.status(409).json({ error: error instanceof Error ? error.message : 'Attendance period could not be reopened.' });
      return;
    }
    res.json({ month, status: 'OPEN' });
  });

  app.put('/api/payroll/profiles', requireNurseryManager, async (req: AuthenticatedRequest, res: Response) => {
    const workerType = toText(req.body?.worker_type).toUpperCase() as WorkerType;
    const workerId = toNumber(req.body?.worker_id);
    const rateAmount = toNumber(req.body?.rate_amount);
    const hourlyRate = toNumber(req.body?.hourly_rate ?? 0);
    const workingDays = toNumber(req.body?.working_days_per_month ?? 26);
    const paidLeaveDays = toNumber(req.body?.paid_leave_days_per_month ?? 0);
    const changeReason = toText(req.body?.change_reason).slice(0, 255);
    if (
      !['STAFF', 'LABOUR'].includes(workerType) || !Number.isInteger(workerId) || workerId <= 0 ||
      !Number.isFinite(rateAmount) || rateAmount < 0 || !Number.isFinite(hourlyRate) || hourlyRate < 0 ||
      !Number.isInteger(workingDays) || workingDays < 1 || workingDays > 31 ||
      !Number.isInteger(paidLeaveDays) || paidLeaveDays < 0 || paidLeaveDays > 31
    ) {
      res.status(400).json({ error: 'Enter valid salary, hourly rate, working-day, and paid-leave values.' });
      return;
    }
    const nursery = nurseryId(req);
    const isStaff = workerType === 'STAFF';
    const salaryBasis = isStaff ? 'MONTHLY' : 'DAILY';
    const saved = await runInTransaction(async (db) => {
      if (!await validateWorker(db, nursery, workerType, workerId)) {
        return false;
      }
      const current = await db.prepare(
        `SELECT salary_basis, rate_amount, hourly_rate, working_days_per_month,
          paid_leave_days_per_month
         FROM salary_profiles WHERE nursery_id = ? AND worker_type = ?
           AND ${isStaff ? 'staff_user_id' : 'labour_id'} = ? FOR UPDATE`
      ).get<{
        salary_basis: string;
        rate_amount: number;
        hourly_rate: number;
        working_days_per_month: number;
        paid_leave_days_per_month: number;
      }>(nursery, workerType, workerId);
      if (current &&
        current.salary_basis === salaryBasis &&
        Number(current.rate_amount) === rateAmount &&
        Number(current.hourly_rate) === hourlyRate &&
        Number(current.working_days_per_month) === workingDays &&
        Number(current.paid_leave_days_per_month) === paidLeaveDays) return true;

      await db.prepare(
        `INSERT INTO salary_profiles
          (nursery_id, worker_type, staff_user_id, labour_id, salary_basis, rate_amount, hourly_rate,
           working_days_per_month, paid_leave_days_per_month)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE salary_basis = VALUES(salary_basis),
           rate_amount = VALUES(rate_amount), hourly_rate = VALUES(hourly_rate),
           working_days_per_month = VALUES(working_days_per_month),
           paid_leave_days_per_month = VALUES(paid_leave_days_per_month),
           updated_at = CURRENT_TIMESTAMP`
      ).run(
        nursery, workerType, isStaff ? workerId : null, isStaff ? null : workerId,
        salaryBasis, rateAmount, hourlyRate, workingDays, paidLeaveDays
      );
      await db.prepare(
        `INSERT INTO salary_profile_history
          (nursery_id, worker_type, staff_user_id, labour_id, salary_basis, rate_amount,
           hourly_rate, working_days_per_month, paid_leave_days_per_month, change_reason, changed_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        nursery, workerType, isStaff ? workerId : null, isStaff ? null : workerId,
        salaryBasis, rateAmount, hourlyRate, workingDays, paidLeaveDays,
        changeReason || (current ? 'Salary profile updated' : 'Salary profile created'), req.user!.id
      );
      return true;
    });
    if (!saved) {
      res.status(404).json({ error: 'Worker was not found in this nursery.' });
      return;
    }
    res.json({ ok: true });
  });

  app.get('/api/payroll/profiles/:workerType/:workerId/history', requireNurseryManager, async (req, res) => {
    const workerType = toText(req.params.workerType).toUpperCase() as WorkerType;
    const workerId = toNumber(req.params.workerId);
    if (!['STAFF', 'LABOUR'].includes(workerType) || !Number.isInteger(workerId) || workerId <= 0) {
      res.status(400).json({ error: 'Provide a valid nursery worker.' });
      return;
    }
    const workerColumn = workerType === 'STAFF' ? 'staff_user_id' : 'labour_id';
    const history = await getDb().prepare(
      `SELECT salary_basis, rate_amount, hourly_rate, working_days_per_month,
        paid_leave_days_per_month, change_reason, changed_at
       FROM salary_profile_history
       WHERE nursery_id = ? AND worker_type = ? AND ${workerColumn} = ?
       ORDER BY changed_at DESC, id DESC`
    ).all(nurseryId(req), workerType, workerId);
    res.json({ history });
  });

  app.get('/api/payroll', requireNurseryManager, async (req: AuthenticatedRequest, res) => {
    const period = toText(req.query.month);
    if (!parseMonth(period)) {
      res.status(400).json({ error: 'Payroll month must use YYYY-MM format.' });
      return;
    }
    const rows = await getDb().prepare(
      `SELECT sr.*, COALESCE(u.name, l.name) AS worker_name,
        COALESCE(SUM(sp.amount), 0) AS paid_amount
       FROM salary_records sr
       LEFT JOIN users u ON u.id = sr.staff_user_id AND u.nursery_id = sr.nursery_id
       LEFT JOIN labour l ON l.id = sr.labour_id AND l.nursery_id = sr.nursery_id
       LEFT JOIN salary_payments sp ON sp.salary_record_id = sr.id AND sp.nursery_id = sr.nursery_id
       WHERE sr.nursery_id = ? AND sr.period_month = ?
       GROUP BY sr.id ORDER BY worker_name ASC`
    ).all(nurseryId(req), period);
    res.json({ month: period, records: rows });
  });

  app.post('/api/payroll/generate', requireNurseryManager, async (req: AuthenticatedRequest, res: Response) => {
    const period = toText(req.body?.month);
    const range = parseMonth(period);
    if (!range) {
      res.status(400).json({ error: 'Payroll month must use YYYY-MM format.' });
      return;
    }
    const nursery = nurseryId(req);
    const result = await runInTransaction(async (txDb) => {
      const attendancePeriod = await txDb.prepare(
        `SELECT status FROM attendance_periods
         WHERE nursery_id = ? AND period_month = ? FOR UPDATE`
      ).get<{ status: string }>(nursery, period);
      if (attendancePeriod?.status !== 'VERIFIED') {
        return { generated: 0, error: 'Verify attendance for this month before generating payroll.' };
      }

      const [workers, summaries] = await Promise.all([
        getWorkers(txDb, nursery),
        txDb.prepare(
          `SELECT worker_type, staff_user_id, labour_id,
            SUM(status = 'PRESENT') AS present_days,
            SUM(status = 'HALF_DAY') AS half_days,
            SUM(status = 'LEAVE') AS leave_days,
            SUM(status = 'ABSENT') AS absent_days,
            SUM(overtime_hours) AS overtime_hours
           FROM attendance_logs
           WHERE nursery_id = ? AND attendance_date BETWEEN ? AND ?
           GROUP BY worker_type, staff_user_id, labour_id`
        ).all<{
          worker_type: WorkerType;
          staff_user_id: number | null;
          labour_id: number | null;
          present_days: number;
          half_days: number;
          leave_days: number;
          absent_days: number;
          overtime_hours: number;
        }>(nursery, range.start, range.end),
      ]);
      const summaryMap = new Map(summaries.map((row) => [
        `${row.worker_type}:${row.worker_type === 'STAFF' ? row.staff_user_id : row.labour_id}`,
        row,
      ]));
      let generated = 0;
      for (const worker of workers) {
        const summary = summaryMap.get(`${worker.worker_type}:${worker.worker_id}`);
        const presentDays = Number(summary?.present_days ?? 0);
        const halfDays = Number(summary?.half_days ?? 0);
        const leaveDays = Number(summary?.leave_days ?? 0);
        const absentDays = Number(summary?.absent_days ?? 0);
        const workingDays = Number(worker.working_days_per_month);
        const paidLeaveDays = Number(worker.paid_leave_days_per_month);
        const payableDays = calculatePayableDays(
          presentDays, halfDays, leaveDays, paidLeaveDays, workingDays
        );
        const overtimeHours = Number(summary?.overtime_hours ?? 0);
        await txDb.prepare(
          `INSERT INTO attendance_summary
            (nursery_id, worker_type, staff_user_id, labour_id, period_month,
             present_days, half_days, leave_days, absent_days, payable_days, overtime_hours)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE present_days = VALUES(present_days), half_days = VALUES(half_days),
             leave_days = VALUES(leave_days), absent_days = VALUES(absent_days),
             payable_days = VALUES(payable_days), overtime_hours = VALUES(overtime_hours),
             updated_at = CURRENT_TIMESTAMP`
        ).run(
          nursery, worker.worker_type,
          worker.worker_type === 'STAFF' ? worker.worker_id : null,
          worker.worker_type === 'LABOUR' ? worker.worker_id : null,
          period, presentDays, halfDays, leaveDays, absentDays, payableDays, overtimeHours
        );
        const current = await txDb.prepare(
          `SELECT id, status FROM salary_records
           WHERE nursery_id = ? AND worker_type = ? AND period_month = ?
             AND ${worker.worker_type === 'STAFF' ? 'staff_user_id' : 'labour_id'} = ? FOR UPDATE`
        ).get<{ id: number; status: string }>(nursery, worker.worker_type, period, worker.worker_id);
        if (current && current.status !== 'DRAFT') continue;
        if (!current && worker.rate_amount <= 0) continue;
        const baseAmount = calculatePayrollBase(
          worker.worker_type,
          Number(worker.rate_amount),
          workingDays,
          payableDays
        );
        const overtimeAmount = Math.round(overtimeHours * Number(worker.hourly_rate) * 100) / 100;
        if (current) {
          await txDb.prepare(
            `UPDATE salary_records
             SET base_amount = ?, payable_days = ?, absent_days = ?, overtime_hours = ?, overtime_amount = ?,
               salary_basis_snapshot = ?, rate_amount_snapshot = ?, hourly_rate_snapshot = ?,
               working_days_snapshot = ?, paid_leave_days_snapshot = ?, snapshot_available = 1,
               gross_amount = base_amount + ? + bonus_amount,
               net_amount = GREATEST(0, base_amount + ? + bonus_amount - deduction_amount - advance_amount),
               updated_at = CURRENT_TIMESTAMP WHERE id = ? AND nursery_id = ?`
          ).run(
            baseAmount, payableDays, absentDays, overtimeHours, overtimeAmount,
            worker.salary_basis, worker.rate_amount, worker.hourly_rate, workingDays, paidLeaveDays,
            overtimeAmount, overtimeAmount, current.id, nursery
          );
        } else {
          const totals = calculateSalaryNet(baseAmount, overtimeAmount, 0, 0, 0);
          await txDb.prepare(
            `INSERT INTO salary_records
              (nursery_id, worker_type, staff_user_id, labour_id, period_month,
               base_amount, payable_days, absent_days, overtime_hours, overtime_amount,
               gross_amount, net_amount, salary_basis_snapshot, rate_amount_snapshot,
               hourly_rate_snapshot, working_days_snapshot, paid_leave_days_snapshot,
               snapshot_available, created_by)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
          ).run(
            nursery, worker.worker_type,
            worker.worker_type === 'STAFF' ? worker.worker_id : null,
            worker.worker_type === 'LABOUR' ? worker.worker_id : null,
            period, baseAmount, payableDays, absentDays, overtimeHours, overtimeAmount,
            totals.grossAmount, totals.netAmount, worker.salary_basis, worker.rate_amount,
            worker.hourly_rate, workingDays, paidLeaveDays, req.user!.id
          );
        }
        generated += 1;
      }
      return { generated, error: null };
    });
    if (result.error) {
      res.status(409).json({ error: result.error });
      return;
    }
    res.json({ month: period, generated: result.generated });
  });

  app.put('/api/payroll/:id', requireNurseryManager, async (req: AuthenticatedRequest, res: Response) => {
    const id = toNumber(req.params.id);
    const bonus = toNumber(req.body?.bonus_amount ?? 0);
    const deduction = toNumber(req.body?.deduction_amount ?? 0);
    const advance = toNumber(req.body?.advance_amount ?? 0);
    if (
      !Number.isInteger(id) || id <= 0 || !Number.isFinite(bonus) || bonus < 0 ||
      !Number.isFinite(deduction) || deduction < 0 || !Number.isFinite(advance) || advance < 0
    ) {
      res.status(400).json({ error: 'Bonus, deductions, and advances must be non-negative amounts.' });
      return;
    }
    const nursery = nurseryId(req);
    const result = await runInTransaction(async (db) => {
      const current = await db.prepare(
        'SELECT period_month FROM salary_records WHERE id = ? AND nursery_id = ?'
      ).get<{ period_month: string }>(id, nursery);
      if (!current) return { error: 'Payroll record was not found.', status: 404 as const };
      const period = await db.prepare(
        `SELECT status FROM attendance_periods
         WHERE nursery_id = ? AND period_month = ? FOR UPDATE`
      ).get<{ status: string }>(nursery, current.period_month);
      if (period?.status !== 'VERIFIED') {
        return { error: 'Verify attendance before adjusting payroll.', status: 409 as const };
      }
      const row = await db.prepare(
        `SELECT base_amount, overtime_amount, status
         FROM salary_records WHERE id = ? AND nursery_id = ? FOR UPDATE`
      ).get<{ base_amount: number; overtime_amount: number; status: string }>(id, nursery);
      if (!row || row.status !== 'DRAFT') {
        return { error: 'Only draft payroll records can be adjusted.', status: 409 as const };
      }
      const totals = calculateSalaryNet(Number(row.base_amount), Number(row.overtime_amount), bonus, deduction, advance);
      await db.prepare(
        `UPDATE salary_records
         SET bonus_amount = ?, deduction_amount = ?, advance_amount = ?, gross_amount = ?, net_amount = ?,
           updated_at = CURRENT_TIMESTAMP WHERE id = ? AND nursery_id = ? AND status = 'DRAFT'`
      ).run(bonus, deduction, advance, totals.grossAmount, totals.netAmount, id, nursery);
      return { ...totals, error: null, status: 200 as const };
    });
    if (result.error !== null) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ ok: true, grossAmount: result.grossAmount, netAmount: result.netAmount });
  });

  app.post('/api/payroll/:id/approve', requireNurseryManager, async (req: AuthenticatedRequest, res: Response) => {
    const id = toNumber(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Payroll record ID is invalid.' });
      return;
    }
    const nursery = nurseryId(req);
    const result = await runInTransaction(async (db) => {
      const current = await db.prepare(
        'SELECT period_month FROM salary_records WHERE id = ? AND nursery_id = ?'
      ).get<{ period_month: string }>(id, nursery);
      if (!current) return { error: 'Payroll record is missing or is no longer a draft.' };
      const period = await db.prepare(
        `SELECT status FROM attendance_periods
         WHERE nursery_id = ? AND period_month = ? FOR UPDATE`
      ).get<{ status: string }>(nursery, current.period_month);
      if (period?.status !== 'VERIFIED') {
        return { error: 'Verify attendance before approving payroll.' };
      }
      const record = await db.prepare(
        `SELECT status FROM salary_records WHERE id = ? AND nursery_id = ? FOR UPDATE`
      ).get<{ status: string }>(id, nursery);
      if (!record || record.status !== 'DRAFT') {
        return { error: 'Payroll record is missing or is no longer a draft.' };
      }
      await db.prepare(
        `UPDATE salary_records SET status = 'APPROVED', updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND nursery_id = ? AND status = 'DRAFT'`
      ).run(id, nursery);
      return { error: null };
    });
    if (result.error) {
      res.status(409).json({ error: result.error });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/payroll/:id/payments', requireNurseryManager, async (req: AuthenticatedRequest, res: Response) => {
    const id = toNumber(req.params.id);
    const amount = toNumber(req.body?.amount);
    const paymentDate = toText(req.body?.payment_date);
    const paymentMode = toText(req.body?.payment_mode) || 'Cash';
    const idempotencyKey = toText(req.body?.idempotency_key);
    if (!Number.isInteger(id) || id <= 0 || !Number.isFinite(amount) || amount <= 0 ||
      !isValidIsoDate(paymentDate) || paymentMode.length > 32 ||
      !/^[A-Za-z0-9._:-]{8,128}$/.test(idempotencyKey)) {
      res.status(400).json({ error: 'Enter a valid payment amount, date, payment method, and idempotency key.' });
      return;
    }
    try {
      const result = await runInTransaction(async (db) => {
        const record = await db.prepare(
          `SELECT id, net_amount, status FROM salary_records
           WHERE id = ? AND nursery_id = ? FOR UPDATE`
        ).get<{ id: number; net_amount: number; status: string }>(id, nurseryId(req));
        if (!record || !['APPROVED', 'PAID'].includes(record.status)) {
          return { error: 'Approve this payroll record before recording a payment.' as const };
        }
        const existing = await db.prepare(
          `SELECT id, salary_record_id, payment_date, amount, payment_mode
           FROM salary_payments WHERE nursery_id = ? AND idempotency_key = ? FOR UPDATE`
        ).get<{
          id: number;
          salary_record_id: number;
          payment_date: string;
          amount: number;
          payment_mode: string;
        }>(nurseryId(req), idempotencyKey);
        if (existing && (
          Number(existing.salary_record_id) !== id ||
          Number(existing.amount) !== amount ||
          existing.payment_date !== paymentDate ||
          existing.payment_mode !== paymentMode
        )) {
          return { error: 'This idempotency key was already used for a different payment.' as const };
        }
        const total = await db.prepare(
          'SELECT COALESCE(SUM(amount), 0) AS paid FROM salary_payments WHERE salary_record_id = ? AND nursery_id = ?'
        ).get<{ paid: number }>(id, nurseryId(req));
        const outstanding = Math.max(0, Number(record.net_amount) - Number(total?.paid ?? 0));
        if (existing) return { outstanding, duplicate: true, payment_id: Number(existing.id), error: null };
        if (amount > outstanding) {
          return { error: 'Payment cannot exceed the remaining salary balance.' as const };
        }
        await db.prepare(
          `INSERT INTO salary_payments
            (nursery_id, salary_record_id, payment_date, amount, payment_mode, idempotency_key,
             reference_no, notes, created_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          nurseryId(req), id, paymentDate, amount, paymentMode, idempotencyKey,
          toText(req.body?.reference_no).slice(0, 128),
          toText(req.body?.notes).slice(0, 512), req.user!.id
        );
        if (amount >= outstanding) {
          await db.prepare(
            `UPDATE salary_records SET status = 'PAID', updated_at = CURRENT_TIMESTAMP
             WHERE id = ? AND nursery_id = ?`
          ).run(id, nurseryId(req));
        }
        return {
          outstanding: Math.round((outstanding - amount) * 100) / 100,
          duplicate: false,
          payment_id: 0,
          error: null,
        };
      });
      if (result.error) {
        res.status(409).json({ error: result.error });
        return;
      }
      res.status(result.duplicate ? 200 : 201).json({
        ok: true,
        outstanding: result.outstanding,
        duplicate: result.duplicate,
        payment_id: result.payment_id,
      });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Salary payment failed.' });
    }
  });

  app.get('/api/biometric/devices', requireTenantAuth, async (req: AuthenticatedRequest, res) => {
    const db = getDb();
    const nursery = nurseryId(req);
    const devices = await db.prepare(
      'SELECT id, device_name, provider, device_identifier, location, status, created_at FROM biometric_devices WHERE nursery_id = ? ORDER BY device_name ASC'
    ).all(nursery);
    const mappings = await db.prepare(
      `SELECT m.id, m.device_id, m.external_worker_id, m.worker_type,
        m.staff_user_id, m.labour_id, COALESCE(u.name, l.name) AS worker_name
       FROM biometric_device_mappings m
       LEFT JOIN users u ON u.id = m.staff_user_id AND u.nursery_id = m.nursery_id
       LEFT JOIN labour l ON l.id = m.labour_id AND l.nursery_id = m.nursery_id
       WHERE m.nursery_id = ? ORDER BY m.device_id, m.external_worker_id`
    ).all(nursery);
    const imports = await db.prepare(
      `SELECT id, source_filename, rows_total, imported_rows, skipped_rows, status, created_at
       FROM attendance_imports WHERE nursery_id = ? ORDER BY id DESC LIMIT 20`
    ).all(nursery);
    res.json({ devices, mappings, imports });
  });

  app.post('/api/biometric/devices', requireNurseryManager, async (req: AuthenticatedRequest, res: Response) => {
    const deviceName = toText(req.body?.device_name);
    const provider = toText(req.body?.provider).toUpperCase();
    const identifier = toText(req.body?.device_identifier);
    if (!deviceName || deviceName.length > 128 || !DEVICE_PROVIDERS.has(provider) ||
      !identifier || identifier.length > 128) {
      res.status(400).json({ error: 'Provide a device name, supported provider, and unique device identifier.' });
      return;
    }
    try {
      const result = await getDb().prepare(
        `INSERT INTO biometric_devices
          (nursery_id, device_name, provider, device_identifier, location, created_by)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(nurseryId(req), deviceName, provider, identifier, toText(req.body?.location).slice(0, 255), req.user!.id);
      res.status(201).json({ id: result.lastInsertRowid });
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'ER_DUP_ENTRY') {
        res.status(409).json({ error: 'That device identifier is already registered in this nursery.' });
        return;
      }
      throw error;
    }
  });

  app.post('/api/biometric/devices/:id/mappings', requireNurseryManager, async (req: AuthenticatedRequest, res: Response) => {
    const deviceId = toNumber(req.params.id);
    const externalWorkerId = toText(req.body?.external_worker_id);
    const workerType = toText(req.body?.worker_type).toUpperCase() as WorkerType;
    const workerId = toNumber(req.body?.worker_id);
    if (!Number.isInteger(deviceId) || deviceId <= 0 || !externalWorkerId || externalWorkerId.length > 128 ||
      !['STAFF', 'LABOUR'].includes(workerType) || !Number.isInteger(workerId) || workerId <= 0) {
      res.status(400).json({ error: 'Provide a device user ID and a valid nursery worker.' });
      return;
    }
    const nursery = nurseryId(req);
    const db = getDb();
    const device = await db.prepare(
      "SELECT id FROM biometric_devices WHERE id = ? AND nursery_id = ? AND status = 'ACTIVE'"
    ).get(deviceId, nursery);
    if (!device || !await validateWorker(db, nursery, workerType, workerId)) {
      res.status(404).json({ error: 'Device or worker was not found in this nursery.' });
      return;
    }
    try {
      const result = await db.prepare(
        `INSERT INTO biometric_device_mappings
          (nursery_id, device_id, external_worker_id, worker_type, staff_user_id, labour_id, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(
        nursery, deviceId, externalWorkerId, workerType,
        workerType === 'STAFF' ? workerId : null,
        workerType === 'LABOUR' ? workerId : null,
        req.user!.id
      );
      res.status(201).json({ id: result.lastInsertRowid });
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'ER_DUP_ENTRY') {
        res.status(409).json({ error: 'That external worker ID is already mapped to this device.' });
        return;
      }
      throw error;
    }
  });

  app.post('/api/biometric/import', requireNurseryManager, async (req: AuthenticatedRequest, res: Response) => {
    const csv = typeof req.body?.csv === 'string' ? req.body.csv : '';
    const filename = toText(req.body?.filename).slice(0, 255);
    const rawDeviceId = req.body?.device_id;
    const deviceId = rawDeviceId === '' || rawDeviceId == null ? null : toNumber(rawDeviceId);
    if (!csv || csv.length > 2 * 1024 * 1024 || (deviceId !== null && (!Number.isInteger(deviceId) || deviceId <= 0))) {
      res.status(400).json({ error: 'Upload a CSV file smaller than 2 MB and select a valid device.' });
      return;
    }
    let rows: string[][];
    try {
      rows = parseCsvRows(csv);
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'CSV could not be parsed.' });
      return;
    }
    if (rows.length < 2 || rows.length - 1 > MAX_IMPORT_ROWS) {
      res.status(400).json({ error: `CSV must contain between 1 and ${MAX_IMPORT_ROWS} attendance rows.` });
      return;
    }
    const headers = rows[0].map((header) => header.trim().toLowerCase());
    const hasWorkerReference = headers.includes('worker_id') ||
      headers.includes('device_user_id') || headers.includes('external_worker_id');
    if (!hasWorkerReference || !headers.includes('attendance_date') || !headers.includes('status')) {
      res.status(400).json({ error: 'CSV needs attendance_date, status, and worker_id or a mapped device_user_id.' });
      return;
    }
    if (!headers.includes('worker_id') && deviceId === null) {
      res.status(400).json({ error: 'Select a mapped device when the CSV uses device_user_id instead of worker_id.' });
      return;
    }
    const valuesAt = (row: string[], name: string) => row[headers.indexOf(name)] ?? '';
    const nursery = nurseryId(req);
    const actorId = req.user!.id;
    const errors: string[] = [];
    let importedRows = 0;
    let importId = 0;

    if (deviceId !== null) {
      const device = await getDb().prepare(
        "SELECT id FROM biometric_devices WHERE id = ? AND nursery_id = ? AND status = 'ACTIVE'"
      ).get(deviceId, nursery);
      if (!device) {
        res.status(404).json({ error: 'Selected biometric device is not active in this nursery.' });
        return;
      }
    }
    const activeWorkerKeys = new Set(
      (await getWorkers(getDb(), nursery)).map((worker) => `${worker.worker_type}:${worker.worker_id}`)
    );
    const deviceWorkerMappings = deviceId === null
      ? new Map<string, { worker_type: WorkerType; worker_id: number }>()
      : new Map((await getDb().prepare(
          `SELECT external_worker_id, worker_type, staff_user_id, labour_id
           FROM biometric_device_mappings WHERE nursery_id = ? AND device_id = ?`
        ).all<{
          external_worker_id: string;
          worker_type: WorkerType;
          staff_user_id: number | null;
          labour_id: number | null;
        }>(nursery, deviceId)).map((mapping) => [
          mapping.external_worker_id,
          {
            worker_type: mapping.worker_type,
            worker_id: Number(mapping.worker_type === 'STAFF' ? mapping.staff_user_id : mapping.labour_id),
          },
        ]));

    await runInTransaction(async (db) => {
      const importResult = await db.prepare(
        `INSERT INTO attendance_imports
          (nursery_id, device_id, source_filename, rows_total, imported_by)
         VALUES (?, ?, ?, ?, ?)`
      ).run(nursery, deviceId, filename, rows.length - 1, actorId);
      importId = Number(importResult.lastInsertRowid);
      const seen = new Set<string>();
      for (let index = 1; index < rows.length; index += 1) {
        const row = rows[index];
        let workerType = toText(valuesAt(row, 'worker_type')).toUpperCase() as WorkerType;
        let workerId = Number(valuesAt(row, 'worker_id'));
        const date = toText(valuesAt(row, 'attendance_date'));
        const status = toText(valuesAt(row, 'status')).toUpperCase() as AttendanceStatus;
        const checkIn = toText(valuesAt(row, 'check_in'));
        const checkOut = toText(valuesAt(row, 'check_out'));
        const overtime = valuesAt(row, 'overtime_hours') ? Number(valuesAt(row, 'overtime_hours')) : 0;
        const deviceWorkerId = toText(valuesAt(row, 'device_user_id') || valuesAt(row, 'external_worker_id'));
        const externalRef = toText(valuesAt(row, 'external_ref') || deviceWorkerId).slice(0, 128);
        const rowError = (reason: string) => {
          if (errors.length < 100) errors.push(`Row ${index + 1}: ${reason}`);
        };
        if (deviceWorkerId && deviceId !== null) {
          const mapping = deviceWorkerMappings.get(deviceWorkerId);
          if (mapping) {
            workerType = mapping.worker_type;
            workerId = mapping.worker_id;
          } else if (!Number.isInteger(workerId) || workerId <= 0) {
            rowError('Device user ID has no worker mapping.');
            continue;
          }
        }
        if (!['STAFF', 'LABOUR'].includes(workerType) || !Number.isInteger(workerId) || workerId <= 0) {
          rowError('Invalid worker_type or worker_id.');
          continue;
        }
        if (!isValidIsoDate(date) || !ATTENDANCE_STATUSES.has(status)) {
          rowError('Invalid attendance_date or status.');
          continue;
        }
        if (!validClock(checkIn) || !validClock(checkOut) ||
          (checkIn && checkOut && checkOut < checkIn) ||
          !Number.isFinite(overtime) || overtime < 0 || overtime > 24) {
          rowError('Invalid check-in/out time or overtime value.');
          continue;
        }
        const uniqueKey = `${workerType}:${workerId}:${date}`;
        if (seen.has(uniqueKey)) {
          rowError('Duplicate worker attendance for the same date.');
          continue;
        }
        seen.add(uniqueKey);
        if (!activeWorkerKeys.has(`${workerType}:${workerId}`)) {
          rowError('Worker is not active in this nursery.');
          continue;
        }
        try {
          await assertAttendanceWritable(db, nursery, date.slice(0, 7));
        } catch (error) {
          if (error instanceof Error && (
            error.message === 'Attendance is verified for this month. Reopen it before making changes.' ||
            error.message === 'Attendance cannot be changed after payroll approval or payment.'
          )) {
            rowError(error.message);
            continue;
          }
          throw error;
        }
        await upsertAttendance(db, {
          nursery, workerType, workerId, date, status, checkIn, checkOut, overtime,
          source: deviceId === null ? 'CSV' : 'BIOMETRIC', deviceId, externalRef,
          notes: '', actorId,
        });
        importedRows += 1;
      }
      const skippedRows = rows.length - 1 - importedRows;
      const status = skippedRows ? 'PARTIAL' : 'COMPLETED';
      await db.prepare(
        `UPDATE attendance_imports SET imported_rows = ?, skipped_rows = ?, status = ?
         WHERE id = ? AND nursery_id = ?`
      ).run(importedRows, skippedRows, status, importId, nursery);
      await db.prepare(
        `INSERT INTO attendance_sync_logs
          (nursery_id, device_id, import_id, direction, status, processed_count, error_summary)
         VALUES (?, ?, ?, 'IMPORT', ?, ?, ?)`
      ).run(
        nursery, deviceId, importId, status === 'PARTIAL' ? 'PARTIAL' : 'SUCCESS',
        importedRows, errors.join('\n').slice(0, 6000)
      );
    }).catch((error: unknown) => {
      throw error;
    });

    res.status(201).json({
      import_id: importId,
      rows_total: rows.length - 1,
      imported_rows: importedRows,
      skipped_rows: rows.length - 1 - importedRows,
      errors,
    });
  });
}
