import assert from 'node:assert/strict';
import test from 'node:test';
import {
  calculateSeedPacketPurchase,
  consumeSeedPackets,
  summarizeSeedPacketStock,
} from './seedPacketsDomain.ts';

test('calculates packet weight, seeds-per-gram, and purchase cost from packet configuration', () => {
  assert.deepEqual(calculateSeedPacketPurchase(3, 50, 12_500, 200), {
    totalWeightGrams: 150,
    totalSeeds: 37_500,
    seedsPerGram: 250,
    totalCost: 600,
  });
});

test('converts sowing seed counts to grams and blocks consumption beyond available stock', () => {
  assert.deepEqual(consumeSeedPackets({
    availableWeightGrams: 50,
    packetWeightGrams: 50,
    seedsPerPacket: 12_500,
  }, 1_250), {
    weightConsumedGrams: 5,
    remainingWeightGrams: 45,
  });
  assert.throws(() => consumeSeedPackets({
    availableWeightGrams: 50,
    packetWeightGrams: 50,
    seedsPerPacket: 12_500,
  }, 12_501), /Insufficient seed stock/);
});

test('summarizes unopened packets, open weight, and consumed seed counts', () => {
  assert.deepEqual(summarizeSeedPacketStock(65, 50, 12_500, 2), {
    availablePackets: 1,
    openPacketWeightGrams: 15,
    totalAvailableWeightGrams: 65,
    totalAvailableSeeds: 16_250,
    seedsConsumed: 8_750,
    remainingSeeds: 16_250,
  });
});

test('rejects fractional packet and seed counts', () => {
  assert.throws(() => calculateSeedPacketPurchase(1.5, 50, 12_500, 200), /whole number/);
  assert.throws(() => consumeSeedPackets({
    availableWeightGrams: 50,
    packetWeightGrams: 50,
    seedsPerPacket: 12_500,
  }, 10.5), /whole number/);
});
