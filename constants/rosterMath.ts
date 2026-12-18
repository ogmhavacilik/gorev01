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
  const totalManDaysNeeded = dailyTotalSlots * effectiveDutyDays;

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
  const totalFactorSum = nonStudentPersonnel.reduce(
    (sum, p) => sum + (Number(p.workloadFactor) || 0),
    0
  );

  const previousTotal = conditions?.includePreviousDutyBalance
    ? nonStudentPersonnel.reduce((sum, p) => sum + (Number(p.previousDutyDays) || 0), 0)
    : 0;

  const combinedManDays = Math.max(0, totalManDaysNeeded - coveredAntalyaManDays) + previousTotal;
  const baseDutyDays = totalFactorSum > 0 ? combinedManDays / totalFactorSum : 0;

  const minThreeDuties = Math.min(effectiveDutyDays, 3 * rotationDays);

  const targetsByPersonId: Record<string, number> = {};
  personnel.forEach(p => {
    if (p.role === 'Öğrenci Pilot') {
      targetsByPersonId[p.id] = studentExpectedDutyDays;
      return;
    }
    const idealTotal = Math.max(
      dailyTotalSlots > 0 ? minThreeDuties : 0,
      baseDutyDays * (Number(p.workloadFactor) || 0)
    );
    const prev = conditions?.includePreviousDutyBalance
      ? Number(p.previousDutyDays) || 0
      : 0;
    targetsByPersonId[p.id] = Math.max(0, Math.round(idealTotal - prev));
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
