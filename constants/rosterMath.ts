import type { Location, Personnel, PlanningConditions } from '../types.ts';

export interface TargetCalculationResult {
  totalSeasonDays: number;
  effectiveDutyDays: number;
  dailyExperiencedSlots: number;
  dailyNewSlots: number;
  dailyMixedSlots: number;
  dailyTotalSlots: number;
  totalManDaysNeeded: number;
  baseDutyDays: number;
  targetsByPersonId: Record<string, number>;
}

const isStandbyLocation = (loc: Location): boolean => {
  if (loc.id === 'reg-ankara-1-bekleme' || loc.id === 'reg-ankara-2-bekleme') return true;
  const lower = (loc.name || '').toLocaleLowerCase('tr');
  return lower.includes('ankara') && lower.includes('bekleme');
};

export const calculateTargetStats = (
  personnel: Personnel[],
  locations: Location[],
  startDate: string,
  endDate: string,
  conditions?: Partial<PlanningConditions>
): TargetCalculationResult => {
  const start = new Date(startDate + 'T00:00:00Z');
  const end = new Date(endDate + 'T00:00:00Z');
  const rawDiff = end.getTime() - start.getTime();
  const totalSeasonDays =
    !isNaN(rawDiff) && rawDiff >= 0
      ? Math.floor(rawDiff / (1000 * 60 * 60 * 24)) + 1
      : 1;

  const targetWeekday =
    typeof conditions?.dutyStartDayOfWeek === 'number' &&
    conditions.dutyStartDayOfWeek >= 0 &&
    conditions.dutyStartDayOfWeek <= 6
      ? conditions.dutyStartDayOfWeek
      : 4;
  const dayOfWeek = !isNaN(start.getTime()) ? start.getUTCDay() : targetWeekday;
  const daysUntilStartWeekday = (targetWeekday - dayOfWeek + 7) % 7;
  const effectiveDutyDays = Math.max(1, totalSeasonDays - daysUntilStartWeekday);

  // Exclude Ankara 1/2 Bekleme from external field duty calculations
  const fieldLocations = locations.filter(l => !isStandbyLocation(l));

  const dailyExperiencedSlots = fieldLocations.reduce(
    (sum, l) => sum + (Number(l.requiredExperienced) || 0),
    0
  );
  const dailyNewSlots = fieldLocations.reduce(
    (sum, l) => sum + (Number(l.requiredNew) || 0),
    0
  );
  const dailyMixedSlots = fieldLocations.reduce(
    (sum, l) => sum + (Number(l.requiredMixed) || 0),
    0
  );
  const dailyTotalSlots = dailyExperiencedSlots + dailyNewSlots + dailyMixedSlots;

  const getLocCountOnDate = (loc: Location, dateStr: string): number => {
    const overrides = loc.seasonalOverrides;
    if (overrides && overrides.length > 0 && dateStr) {
      for (let i = overrides.length - 1; i >= 0; i--) {
        const ovr = overrides[i];
        if (!ovr || !ovr.startDate || !ovr.endDate) continue;
        if (ovr.startDate <= dateStr && dateStr <= ovr.endDate) {
          const val = Number(ovr.count);
          if (!isNaN(val)) return Math.max(0, Math.round(val));
        }
      }
    }
    const mixed = Number(loc.requiredMixed) || 0;
    if (mixed > 0) return mixed;
    return (Number(loc.requiredExperienced) || 0) + (Number(loc.requiredNew) || 0);
  };

  const hasAnyOverride = fieldLocations.some(
    l => l.seasonalOverrides && l.seasonalOverrides.length > 0
  );
  let totalManDaysNeeded = dailyTotalSlots * effectiveDutyDays;
  if (hasAnyOverride && !isNaN(start.getTime()) && !isNaN(end.getTime()) && end >= start) {
    const firstDuty = new Date(start.getTime());
    firstDuty.setUTCDate(firstDuty.getUTCDate() + daysUntilStartWeekday);
    let sum = 0;
    const cursor = new Date(firstDuty.getTime());
    while (cursor <= end) {
      const dateStr = cursor.toISOString().split('T')[0];
      for (const loc of fieldLocations) {
        sum += getLocCountOnDate(loc, dateStr);
      }
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    totalManDaysNeeded = Math.max(0, sum);
  }

  const rotationDays = Math.max(3, Number(conditions?.rotationDays) || 14);
  const fmiDays = Math.max(0, Number(conditions?.fmiDays) ?? 5);
  const studentPilots = personnel.filter(p => p.role === 'Öğrenci Pilot');
  const studentCycleDays = Math.max(1, rotationDays + fmiDays);
  const studentExpectedDutyDays = Math.round(
    effectiveDutyDays * (rotationDays / studentCycleDays)
  );
  const antalyaSlots = fieldLocations
    .filter(
      l => l.id === 'reg-antalya' || l.name.toLocaleUpperCase('tr').includes('ANTALYA')
    )
    .reduce(
      (s, l) =>
        s +
        (Number(l.requiredMixed) || 0) +
        (Number(l.requiredExperienced) || 0) +
        (Number(l.requiredNew) || 0),
      0
    );
  const coveredAntalyaManDays =
    Math.min(antalyaSlots, studentPilots.length) * studentExpectedDutyDays;

  const nonStudentPersonnel = personnel.filter(p => p.role !== 'Öğrenci Pilot');

  const isManualTarget = (p: Personnel): boolean =>
    typeof p.targetDutyDays === 'number' && !isNaN(p.targetDutyDays) && p.targetDutyDays >= 0;

  const manualPersonnel = nonStudentPersonnel.filter(isManualTarget);
  const autoPersonnel = nonStudentPersonnel.filter(p => !isManualTarget(p));

  const previousTotal = conditions?.includePreviousDutyBalance
    ? autoPersonnel.reduce((sum, p) => sum + (Number(p.previousDutyDays) || 0), 0)
    : 0;

  const manualTotalDays = manualPersonnel.reduce((sum, p) => {
    const manual = Math.min(effectiveDutyDays, Math.max(0, Number(p.targetDutyDays) || 0));
    const prev = conditions?.includePreviousDutyBalance ? Number(p.previousDutyDays) || 0 : 0;
    return sum + Math.max(0, manual - prev);
  }, 0);

  const totalFactorSum = autoPersonnel.reduce(
    (sum, p) => sum + Math.max(0, Number(p.workloadFactor) || 0),
    0
  );

  const remainingManDays = Math.max(
    0,
    totalManDaysNeeded - coveredAntalyaManDays - manualTotalDays
  );
  const combinedManDays = remainingManDays + previousTotal;
  const baseDutyDays = totalFactorSum > 0 ? combinedManDays / totalFactorSum : 0;

  const targetsByPersonId: Record<string, number> = {};
  personnel.forEach(p => {
    if (p.role === 'Öğrenci Pilot') {
      targetsByPersonId[p.id] = studentExpectedDutyDays;
      return;
    }
    const prev = conditions?.includePreviousDutyBalance
      ? Number(p.previousDutyDays) || 0
      : 0;
    if (isManualTarget(p)) {
      targetsByPersonId[p.id] = Math.max(
        0,
        Math.min(effectiveDutyDays, Math.round(Number(p.targetDutyDays) || 0))
      );
      return;
    }
    const factor = Math.max(0, Number(p.workloadFactor) || 0);
    const idealTotal = dailyTotalSlots > 0 ? baseDutyDays * factor : 0;
    targetsByPersonId[p.id] = Math.max(
      0,
      Math.min(effectiveDutyDays, Math.round(idealTotal - prev))
    );
  });

  return {
    totalSeasonDays,
    effectiveDutyDays,
    dailyExperiencedSlots,
    dailyNewSlots,
    dailyMixedSlots,
    dailyTotalSlots,
    totalManDaysNeeded,
    baseDutyDays,
    targetsByPersonId,
  };
};
