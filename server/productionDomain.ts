export interface ProductionProgressCounts {
  germinated: number;
  healthy: number;
  weak: number;
  dead: number;
  damaged: number;
  rejected: number;
}

export function calculateProductionProgress(totalSeedsUsed: number, counts: ProductionProgressCounts): {
  notGerminated: number;
  germinationRate: number;
} {
  const values = [totalSeedsUsed, ...Object.values(counts)];
  if (values.some((value) => !Number.isFinite(value) || value < 0)) {
    throw new Error('Production counts must be valid non-negative numbers.');
  }
  if (totalSeedsUsed > 0 && counts.germinated > totalSeedsUsed + 0.0001) {
    throw new Error('Germinated quantity cannot exceed the total seeds used.');
  }
  const classifiedPlants = counts.healthy + counts.weak + counts.dead + counts.damaged + counts.rejected;
  if (classifiedPlants > counts.germinated + 0.0001) {
    throw new Error('Healthy, weak, dead, damaged, and rejected quantities cannot exceed germinated quantity.');
  }

  const notGerminated = Math.max(0, totalSeedsUsed - counts.germinated);
  const germinationRate = totalSeedsUsed > 0
    ? Number(((counts.germinated / totalSeedsUsed) * 100).toFixed(2))
    : 0;
  return { notGerminated, germinationRate };
}

export function assertSaleableQuantityWithinHealthyStock(requested: number, healthyAvailable: number): void {
  if (!Number.isFinite(requested) || requested <= 0) {
    throw new Error('Final saleable ready plant quantity must be positive.');
  }
  if (requested > healthyAvailable + 0.0001) {
    throw new Error(`Saleable quantity cannot exceed the ${healthyAvailable} healthy plants recorded for this batch.`);
  }
}
