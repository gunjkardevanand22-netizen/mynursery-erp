export interface UnitConversionRule {
  from_code: string;
  to_code: string;
  from_abbreviation: string;
  to_abbreviation: string;
  factor: number;
  from_is_active: number;
  to_is_active: number;
}

export interface UnitOption {
  code: string;
  label: string;
  factor: number;
}

export function getUnitFactor(
  rules: UnitConversionRule[],
  fromUnit: string,
  toUnit: string
): number | null {
  if (!fromUnit || !toUnit) return null;
  if (fromUnit.toLowerCase() === toUnit.toLowerCase()) return 1;
  const direct = rules.find((rule) =>
    rule.from_is_active === 1 && rule.to_is_active === 1 &&
    rule.from_code.toLowerCase() === fromUnit.toLowerCase() &&
    rule.to_code.toLowerCase() === toUnit.toLowerCase()
  );
  if (direct && Number(direct.factor) > 0) return Number(direct.factor);
  const reverse = rules.find((rule) =>
    rule.from_is_active === 1 && rule.to_is_active === 1 &&
    rule.from_code.toLowerCase() === toUnit.toLowerCase() &&
    rule.to_code.toLowerCase() === fromUnit.toLowerCase()
  );
  if (reverse && Number(reverse.factor) > 0) return 1 / Number(reverse.factor);
  return null;
}

export function getUnitOptions(rules: UnitConversionRule[], baseUnit: string): UnitOption[] {
  const options = new Map<string, UnitOption>();
  if (baseUnit) options.set(baseUnit.toLowerCase(), { code: baseUnit, label: baseUnit, factor: 1 });
  for (const rule of rules) {
    if (rule.from_is_active !== 1 || rule.to_is_active !== 1 || Number(rule.factor) <= 0) continue;
    if (rule.to_code.toLowerCase() === baseUnit.toLowerCase()) {
      options.set(rule.from_code.toLowerCase(), {
        code: rule.from_code,
        label: rule.from_abbreviation || rule.from_code,
        factor: Number(rule.factor),
      });
    } else if (rule.from_code.toLowerCase() === baseUnit.toLowerCase()) {
      options.set(rule.to_code.toLowerCase(), {
        code: rule.to_code,
        label: rule.to_abbreviation || rule.to_code,
        factor: 1 / Number(rule.factor),
      });
    }
  }
  return Array.from(options.values());
}
