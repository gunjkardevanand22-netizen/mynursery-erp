export interface SeedPacketStockState {
  availableWeightGrams: number;
  packetWeightGrams: number;
  seedsPerPacket: number;
}

export interface SeedPacketPurchaseTotals {
  totalWeightGrams: number;
  totalSeeds: number;
  seedsPerGram: number;
  totalCost: number;
}

function roundWeight(value: number): number {
  return Number(value.toFixed(8));
}

export function calculateSeedPacketPurchase(
  packetCount: number,
  packetWeightGrams: number,
  seedsPerPacket: number,
  pricePerPacket: number
): SeedPacketPurchaseTotals {
  if (!Number.isSafeInteger(packetCount) || packetCount <= 0) {
    throw new Error('Packet count must be a positive whole number.');
  }
  if (!Number.isFinite(packetWeightGrams) || packetWeightGrams <= 0) {
    throw new Error('Packet weight must be greater than zero.');
  }
  if (!Number.isSafeInteger(seedsPerPacket) || seedsPerPacket <= 0) {
    throw new Error('Seeds per packet must be a positive whole number.');
  }
  if (!Number.isFinite(pricePerPacket) || pricePerPacket < 0) {
    throw new Error('Packet price must be zero or greater.');
  }

  return {
    totalWeightGrams: roundWeight(packetCount * packetWeightGrams),
    totalSeeds: packetCount * seedsPerPacket,
    seedsPerGram: seedsPerPacket / packetWeightGrams,
    totalCost: Number((packetCount * pricePerPacket).toFixed(2)),
  };
}

export function consumeSeedPackets(
  stock: SeedPacketStockState,
  seedsToConsume: number
): { weightConsumedGrams: number; remainingWeightGrams: number } {
  if (!Number.isSafeInteger(seedsToConsume) || seedsToConsume <= 0) {
    throw new Error('Seeds to consume must be a positive whole number.');
  }
  if (!Number.isFinite(stock.availableWeightGrams) || stock.availableWeightGrams < 0
    || !Number.isFinite(stock.packetWeightGrams) || stock.packetWeightGrams <= 0
    || !Number.isSafeInteger(stock.seedsPerPacket) || stock.seedsPerPacket <= 0) {
    throw new Error('Seed packet stock configuration is invalid.');
  }

  const seedsPerGram = stock.seedsPerPacket / stock.packetWeightGrams;
  const availableSeeds = stock.availableWeightGrams * seedsPerGram;
  if (seedsToConsume > availableSeeds + 0.000001) {
    throw new Error(`Insufficient seed stock. Available: ${Math.floor(availableSeeds)} seeds.`);
  }

  const weightConsumedGrams = roundWeight(seedsToConsume / seedsPerGram);
  if (weightConsumedGrams <= 0 || weightConsumedGrams > stock.availableWeightGrams + 0.00000001) {
    throw new Error('Seed consumption is below the supported stock precision.');
  }

  return {
    weightConsumedGrams,
    remainingWeightGrams: roundWeight(Math.max(0, stock.availableWeightGrams - weightConsumedGrams)),
  };
}

export function summarizeSeedPacketStock(
  availableWeightGrams: number,
  packetWeightGrams: number,
  seedsPerPacket: number,
  purchasedPackets: number
): {
  availablePackets: number;
  openPacketWeightGrams: number;
  totalAvailableWeightGrams: number;
  totalAvailableSeeds: number;
  seedsConsumed: number;
  remainingSeeds: number;
} {
  if (!Number.isFinite(availableWeightGrams) || availableWeightGrams < 0
    || !Number.isFinite(packetWeightGrams) || packetWeightGrams <= 0
    || !Number.isSafeInteger(seedsPerPacket) || seedsPerPacket <= 0
    || !Number.isSafeInteger(purchasedPackets) || purchasedPackets < 0) {
    throw new Error('Seed packet stock summary inputs are invalid.');
  }

  const totalAvailableWeightGrams = roundWeight(availableWeightGrams);
  const availablePackets = Math.floor((totalAvailableWeightGrams + 0.00000001) / packetWeightGrams);
  const openPacketWeightGrams = roundWeight(Math.max(
    0,
    totalAvailableWeightGrams - availablePackets * packetWeightGrams
  ));
  const remainingSeeds = Math.max(
    0,
    Math.round((totalAvailableWeightGrams / packetWeightGrams) * seedsPerPacket)
  );
  const totalPurchasedSeeds = purchasedPackets * seedsPerPacket;

  return {
    availablePackets,
    openPacketWeightGrams,
    totalAvailableWeightGrams,
    totalAvailableSeeds: remainingSeeds,
    seedsConsumed: Math.max(0, totalPurchasedSeeds - remainingSeeds),
    remainingSeeds,
  };
}
