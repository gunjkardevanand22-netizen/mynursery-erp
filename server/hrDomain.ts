export type WorkerType = 'STAFF' | 'LABOUR';
export type AttendanceStatus = 'PRESENT' | 'HALF_DAY' | 'LEAVE' | 'ABSENT';

export function calculatePayableDays(
  presentDays: number,
  halfDays: number,
  leaveDays: number,
  paidLeaveDays: number,
  workingDays: number
): number {
  const values = [presentDays, halfDays, leaveDays, paidLeaveDays, workingDays];
  if (values.some((value) => !Number.isFinite(value) || value < 0) || workingDays === 0) {
    throw new RangeError('Attendance and payroll day values must be finite and non-negative.');
  }
  return Math.min(presentDays + halfDays / 2 + Math.min(leaveDays, paidLeaveDays), workingDays);
}

export function parseCsvRows(csv: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const input = csv.replace(/^\uFEFF/, '');

  for (let index = 0; index < input.length; index += 1) {
    const character = input[index];
    if (quoted) {
      if (character === '"' && input[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else if (character === '"') {
        quoted = false;
      } else {
        cell += character;
      }
    } else if (character === '"' && cell.length === 0) {
      quoted = true;
    } else if (character === ',') {
      row.push(cell.trim());
      cell = '';
    } else if (character === '\n' || character === '\r') {
      if (character === '\r' && input[index + 1] === '\n') index += 1;
      row.push(cell.trim());
      cell = '';
      if (row.some((value) => value !== '')) rows.push(row);
      row = [];
    } else {
      cell += character;
    }
  }
  if (quoted) throw new Error('CSV contains an unclosed quoted field.');
  row.push(cell.trim());
  if (row.some((value) => value !== '')) rows.push(row);
  return rows;
}

export function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function calculatePayrollBase(
  workerType: WorkerType,
  rateAmount: number,
  workingDaysPerMonth: number,
  payableDays: number
): number {
  const amount = workerType === 'STAFF'
    ? rateAmount / workingDaysPerMonth * payableDays
    : rateAmount * payableDays;
  return Math.round((Number.isFinite(amount) ? amount : 0) * 100) / 100;
}

export function calculateSalaryNet(
  baseAmount: number,
  overtimeAmount: number,
  bonusAmount: number,
  deductionAmount: number,
  advanceAmount: number
): { grossAmount: number; netAmount: number } {
  const grossAmount = Math.round((baseAmount + overtimeAmount + bonusAmount) * 100) / 100;
  return {
    grossAmount,
    netAmount: Math.round(Math.max(0, grossAmount - deductionAmount - advanceAmount) * 100) / 100,
  };
}
