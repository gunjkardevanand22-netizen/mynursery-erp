import type { DatabaseConnection } from './db.ts';

export function canConvertDimensions(fromDimension: string, toDimension: string): boolean {
  return fromDimension === toDimension ||
    (fromDimension === 'COUNT' && toDimension === 'PACKAGING') ||
    (fromDimension === 'PACKAGING' && toDimension === 'COUNT');
}

export async function getUnitFactor(
  db: DatabaseConnection,
  nurseryId: number,
  fromCode: string,
  toCode: string
): Promise<number> {
  const from = fromCode.trim();
  const to = toCode.trim();
  if (!from || !to) throw new Error('Both source and target units are required.');
  if (from.toLowerCase() === to.toLowerCase()) return 1;

  const direct = await db.prepare(
    `SELECT conversion.factor
     FROM unit_conversions conversion
     JOIN units source ON source.id = conversion.from_unit_id AND source.nursery_id = conversion.nursery_id
     JOIN units target ON target.id = conversion.to_unit_id AND target.nursery_id = conversion.nursery_id
     WHERE conversion.nursery_id = ? AND source.is_active = 1 AND target.is_active = 1
       AND (source.dimension = target.dimension OR
         (source.dimension = 'COUNT' AND target.dimension = 'PACKAGING') OR
         (source.dimension = 'PACKAGING' AND target.dimension = 'COUNT'))
       AND LOWER(source.code) = LOWER(?) AND LOWER(target.code) = LOWER(?)`
  ).get<{ factor: number }>(nurseryId, from, to);
  if (direct && Number(direct.factor) > 0) return Number(direct.factor);

  const reverse = await db.prepare(
    `SELECT conversion.factor
     FROM unit_conversions conversion
     JOIN units source ON source.id = conversion.from_unit_id AND source.nursery_id = conversion.nursery_id
     JOIN units target ON target.id = conversion.to_unit_id AND target.nursery_id = conversion.nursery_id
     WHERE conversion.nursery_id = ? AND source.is_active = 1 AND target.is_active = 1
       AND (source.dimension = target.dimension OR
         (source.dimension = 'COUNT' AND target.dimension = 'PACKAGING') OR
         (source.dimension = 'PACKAGING' AND target.dimension = 'COUNT'))
       AND LOWER(source.code) = LOWER(?) AND LOWER(target.code) = LOWER(?)`
  ).get<{ factor: number }>(nurseryId, to, from);
  if (reverse && Number(reverse.factor) > 0) return 1 / Number(reverse.factor);

  throw new Error(`No unit conversion is configured from ${from} to ${to}.`);
}

export function convertUnitQuantity(quantity: number, factor: number): number {
  if (!Number.isFinite(quantity) || quantity < 0 || !Number.isFinite(factor) || factor <= 0) {
    throw new Error('Unit conversion requires a non-negative quantity and positive finite factor.');
  }
  return Number((quantity * factor).toFixed(4));
}
