import {
  DepartmentType,
  FleetDepartment,
  Location,
  Personnel,
  PersonnelType,
  PlanningConditions,
} from '../types';
import {
  DEFAULT_SEASON_DATES,
  MASTER_UNIT_SORT_ORDER,
  getLocationDailyCountForDate,
  getRegionsForDepartment,
  getTasraStandbyTargetDays,
  isBell429StandbyRegion,
  isDaireBaskanYardimcisi,
  isPersonnelTasra,
  resolveLocationFleetUnit,
  resolvePersonnelUnit,
} from '../constants/planningConfig';
import { calculateTargetStats } from '../constants/rosterMath';

export interface ApproxPersonDayBreakdown {
  personId: string;
  unit: FleetDepartment | 'Diğer';
  totalSeasonDays: number;
  dutyDays: number;
  ankaraMesaiDays: number;
  plannedLeaveDays: number;
  standbyDays: number;
  fmiDays: number;
  hasStandby: boolean;
  isKosul2Tasra?: boolean;
}

export interface ApproxPoolSummary {
  totalSeasonDays: number;
  avgDutyDays: number;
  avgAnkaraMesaiDays: number;
  avgPlannedLeaveDays: number;
  avgStandbyDays: number;
  avgFmiDays: number;
  byPersonId: Record<string, ApproxPersonDayBreakdown>;
}

const calcTotalSeasonDays = (startDate?: string, endDate?: string): number => {
  if (!startDate || !endDate) return 189;
  const s = new Date(`${startDate}T00:00:00Z`).getTime();
  const e = new Date(`${endDate}T00:00:00Z`).getTime();
  if (Number.isNaN(s) || Number.isNaN(e) || e < s) return 189;
  return Math.floor((e - s) / 86400000) + 1;
};

const getLocDailySlots = (loc: Location): number => {
  const mixed = Number(loc.requiredMixed) || 0;
  if (mixed > 0) return mixed;
  return (Number(loc.requiredExperienced) || 0) + (Number(loc.requiredNew) || 0);
};

export const estimateApproxMasterPoolBreakdown = ({
  personnel,
  locations,
  department,
  personnelType,
  conditions,
}: {
  personnel: Personnel[];
  locations: Location[];
  department: DepartmentType;
  personnelType: PersonnelType;
  conditions: Partial<PlanningConditions>;
}): ApproxPoolSummary => {
  const startDate = conditions.startDate || DEFAULT_SEASON_DATES.startDate;
  const endDate = conditions.endDate || DEFAULT_SEASON_DATES.endDate;
  const totalSeasonDays = calcTotalSeasonDays(startDate, endDate);
  const rotationDays = Math.max(3, Number(conditions.rotationDays) || 14);
  const fmiPerRotation = Math.max(0, Number(conditions.fmiDays) ?? 5);

  const byPersonId: Record<string, ApproxPersonDayBreakdown> = {};
  if (personnel.length === 0) {
    return {
      totalSeasonDays,
      avgDutyDays: 0,
      avgAnkaraMesaiDays: totalSeasonDays,
      avgPlannedLeaveDays: 0,
      avgStandbyDays: 0,
      avgFmiDays: 0,
      byPersonId,
    };
  }

  const effectiveLocations =
    locations.length > 0 ? locations : getRegionsForDepartment(department, personnelType);

  const standbyLocs = effectiveLocations.filter(isBell429StandbyRegion);
  const fieldLocs = effectiveLocations.filter(l => !isBell429StandbyRegion(l));

  // Grup anahtarları: TÜMÜ modunda her filo yalnızca kendi bölge havuzuyla hesaplanır
  const groups = new Map<FleetDepartment | 'Diğer', Personnel[]>();
  if (department === 'TÜMÜ') {
    MASTER_UNIT_SORT_ORDER.forEach(u => groups.set(u, []));
    personnel.forEach(p => {
      const u = resolvePersonnelUnit(p);
      const list = groups.get(u) || [];
      list.push(p);
      groups.set(u, list);
    });
  } else {
    groups.set(department, [...personnel]);
  }

  groups.forEach((groupPersonnel, groupKey) => {
    if (groupPersonnel.length === 0) return;

    const unitFieldLocs =
      department === 'TÜMÜ' && groupKey !== 'Diğer'
        ? fieldLocs.filter(l => resolveLocationFleetUnit(l, department) === groupKey)
        : fieldLocs;

    const effectiveFieldLocs =
      unitFieldLocs.length > 0
        ? unitFieldLocs
        : groupKey !== 'Diğer'
        ? getRegionsForDepartment(groupKey, personnelType).filter(l => !isBell429StandbyRegion(l))
        : [];

    const unitStats = calculateTargetStats(
      groupPersonnel,
      effectiveFieldLocs,
      startDate,
      endDate,
      conditions
    );

    const isBellGroup =
      groupKey === 'Bell-429' || (department === 'Bell-429' && groupKey !== 'AT-802' && groupKey !== 'T-70');
    const isKosul2Mode = conditions.bell429PilotConditionMode === 'KOSUL_2';
    const dailySbSlots = isBellGroup
      ? standbyLocs.reduce((sum, l) => sum + getLocDailySlots(l), 0)
      : 0;
    const totalSbManDays = dailySbSlots * totalSeasonDays;
    const hasStandby = isBellGroup && totalSbManDays > 0;

    // 1) Görev ve FMI gün tahmini (Koşul 2 Bell-429 Taşra özel hesabı + diğerleri katsayıya birebir duyarlı)
    const preliminary = new Map<
      string,
      { dutyDays: number; fmiDays: number; spareDays: number; factor: number; isKosul2Tasra: boolean }
    >();

    const kosul2TasraIds = new Set<string>();
    let totalKosul2TasraDuty = 0;

    const tasraCycleLen = Math.max(1, rotationDays + fmiPerRotation);

    groupPersonnel.forEach(p => {
      const factor = Math.max(0, Number(p.workloadFactor) || 0);
      const hasManualTarget =
        typeof p.targetDutyDays === 'number' && !isNaN(p.targetDutyDays) && p.targetDutyDays >= 0;
      const isTasraKosul2 =
        isBellGroup &&
        isKosul2Mode &&
        isPersonnelTasra(p) &&
        p.role !== 'Öğrenci Pilot' &&
        !hasManualTarget &&
        factor > 0;

      if (isTasraKosul2) {
        const tasraStandbyTarget = Math.min(totalSeasonDays, getTasraStandbyTargetDays(p));
        const tasraBaseMesaiQuota = Math.min(Math.max(0, totalSeasonDays - tasraStandbyTarget), 14);
        const tasraCyclePool = Math.max(0, totalSeasonDays - tasraStandbyTarget - tasraBaseMesaiQuota);
        kosul2TasraIds.add(p.id);
        let dutyDays = Math.min(
          tasraCyclePool,
          Math.max(0, Math.round(tasraCyclePool * (rotationDays / tasraCycleLen)))
        );
        let rawFmi =
          dutyDays > 0 && fmiPerRotation > 0
            ? Math.round((dutyDays / rotationDays) * fmiPerRotation)
            : 0;
        let fmiDays = Math.min(Math.max(0, tasraCyclePool - dutyDays), rawFmi);
        // Ankara Mesai maksimum 14G olacak şekilde kalan yuvarlama gününü göreve aktar
        const leftover = tasraCyclePool - dutyDays - fmiDays;
        if (leftover > 0) {
          dutyDays += leftover;
        }
        const spareDays = Math.max(0, totalSeasonDays - dutyDays - fmiDays);
        totalKosul2TasraDuty += dutyDays;
        preliminary.set(p.id, { dutyDays, fmiDays, spareDays, factor, isKosul2Tasra: true });
      }
    });

    // Koşul 2 Taşra personeli kendi görev günlerini aldıktan sonra kalan saha günlerini Merkez havuza dağıt
    const hasFieldOverride = effectiveFieldLocs.some(
      l => l.seasonalOverrides && l.seasonalOverrides.length > 0
    );
    let totalFieldManDays =
      effectiveFieldLocs.reduce((sum, l) => sum + getLocDailySlots(l), 0) * totalSeasonDays;
    if (hasFieldOverride) {
      const sMs = new Date(`${startDate}T00:00:00Z`).getTime();
      const eMs = new Date(`${endDate}T00:00:00Z`).getTime();
      if (!Number.isNaN(sMs) && !Number.isNaN(eMs) && eMs >= sMs) {
        let sum = 0;
        const cur = new Date(sMs);
        while (cur.getTime() <= eMs) {
          const dStr = cur.toISOString().split('T')[0];
          for (const l of effectiveFieldLocs) {
            sum += getLocationDailyCountForDate(l, dStr, true);
          }
          cur.setUTCDate(cur.getUTCDate() + 1);
        }
        totalFieldManDays = sum;
      }
    }
    let remainingFieldManDays = Math.max(0, totalFieldManDays - totalKosul2TasraDuty);
    const merkezDynamicMembers: Personnel[] = [];
    let merkezDynamicFactorSum = 0;

    if (kosul2TasraIds.size > 0) {
      groupPersonnel.forEach(p => {
        if (kosul2TasraIds.has(p.id)) return;
        const hasManualTarget =
          typeof p.targetDutyDays === 'number' && !isNaN(p.targetDutyDays) && p.targetDutyDays >= 0;
        const factor = Math.max(0, Number(p.workloadFactor) || 0);
        if (hasManualTarget) {
          remainingFieldManDays = Math.max(0, remainingFieldManDays - Math.max(0, p.targetDutyDays!));
        } else if (p.role !== 'Öğrenci Pilot' && factor > 0) {
          merkezDynamicMembers.push(p);
          merkezDynamicFactorSum += factor;
        }
      });
    }

    groupPersonnel.forEach(p => {
      if (kosul2TasraIds.has(p.id)) return;
      const factor = Math.max(0, Number(p.workloadFactor) || 0);
      const hasManualTarget =
        typeof p.targetDutyDays === 'number' && !isNaN(p.targetDutyDays) && p.targetDutyDays >= 0;
      let rawDuty = unitStats.targetsByPersonId[p.id] ?? 0;
      if (kosul2TasraIds.size > 0) {
        if (hasManualTarget) {
          rawDuty = Math.max(0, p.targetDutyDays!);
        } else if (p.role === 'Öğrenci Pilot' || factor <= 0 || merkezDynamicFactorSum <= 0) {
          rawDuty = 0;
        } else {
          rawDuty = (remainingFieldManDays * factor) / merkezDynamicFactorSum;
        }
      }
      const dutyDays = Math.min(totalSeasonDays, Math.max(0, Math.round(rawDuty)));
      const rawFmi =
        dutyDays > 0 && fmiPerRotation > 0
          ? Math.round((dutyDays / rotationDays) * fmiPerRotation)
          : 0;
      const fmiDays = Math.min(Math.max(0, totalSeasonDays - dutyDays), rawFmi);
      const spareDays = Math.max(0, totalSeasonDays - dutyDays - fmiDays);
      preliminary.set(p.id, { dutyDays, fmiDays, spareDays, factor, isKosul2Tasra: false });
    });

    // 2) Bell-429 Ankara Bekleme dağılımı (Taşra sabit 28G, Merkez kalan bekleme havuzundan)
    const standbyById = new Map<string, number>();
    if (hasStandby) {
      let remainingSb = totalSbManDays;
      const eligible = groupPersonnel.filter(p => {
        const pre = preliminary.get(p.id)!;
        const hasManualZero =
          typeof p.targetDutyDays === 'number' && !isNaN(p.targetDutyDays) && p.targetDutyDays === 0;
        return p.role !== 'Öğrenci Pilot' && !hasManualZero && pre.factor > 0;
      });

      const tasraEligible = eligible.filter(isPersonnelTasra);
      tasraEligible.forEach(p => {
        const spare = preliminary.get(p.id)!.spareDays;
        const pTargetSb = getTasraStandbyTargetDays(p);
        const alloc = Math.min(spare, pTargetSb, remainingSb);
        standbyById.set(p.id, alloc);
        remainingSb -= alloc;
      });

      const merkezEligible = eligible.filter(p => !isPersonnelTasra(p));
      const weightOf = (p: Personnel): number => {
        if (isDaireBaskanYardimcisi(p)) return 0.72;
        if (p.amirlik) return 0.85;
        return 1.1;
      };
      const weightSum = merkezEligible.reduce((sum, p) => sum + weightOf(p), 0);

      merkezEligible.forEach(p => {
        const spare = preliminary.get(p.id)!.spareDays;
        const share = weightSum > 0 ? Math.round((remainingSb * weightOf(p)) / weightSum) : 0;
        const alloc = Math.min(spare, Math.max(0, share));
        standbyById.set(p.id, alloc);
      });
    }

    // 3) Kalan günler -> Planlı İzin (FMİ sonrası 2-3G boşluklar) + Net Ankara Mesai
    const bridgePerCycle =
      fmiPerRotation <= 0
        ? 0
        : Math.min(3, Math.max(1, fmiPerRotation % 7 === 0 ? 2 : 7 - (fmiPerRotation % 7)));

    groupPersonnel.forEach(p => {
      const pre = preliminary.get(p.id)!;
      const standbyDays = standbyById.get(p.id) || 0;
      const grossAnkaraMesaiDays = Math.max(
        0,
        totalSeasonDays - pre.dutyDays - pre.fmiDays - standbyDays
      );
      const estFmiCycles =
        fmiPerRotation > 0 && pre.fmiDays > 0
          ? Math.round(pre.fmiDays / fmiPerRotation)
          : 0;
      const plannedLeaveDays = Math.min(
        grossAnkaraMesaiDays,
        Math.max(0, estFmiCycles * bridgePerCycle)
      );
      const ankaraMesaiDays = Math.max(0, grossAnkaraMesaiDays - plannedLeaveDays);
      byPersonId[p.id] = {
        personId: p.id,
        unit: resolvePersonnelUnit(p),
        totalSeasonDays,
        dutyDays: pre.dutyDays,
        ankaraMesaiDays,
        plannedLeaveDays,
        standbyDays,
        fmiDays: pre.fmiDays,
        hasStandby,
        isKosul2Tasra: pre.isKosul2Tasra,
      };
    });
  });

  const allValues = Object.values(byPersonId);
  const count = Math.max(1, allValues.length);
  return {
    totalSeasonDays,
    avgDutyDays: Math.round(allValues.reduce((s, v) => s + v.dutyDays, 0) / count),
    avgAnkaraMesaiDays: Math.round(allValues.reduce((s, v) => s + v.ankaraMesaiDays, 0) / count),
    avgPlannedLeaveDays: Math.round(allValues.reduce((s, v) => s + v.plannedLeaveDays, 0) / count),
    avgStandbyDays: Math.round(allValues.reduce((s, v) => s + v.standbyDays, 0) / count),
    avgFmiDays: Math.round(allValues.reduce((s, v) => s + v.fmiDays, 0) / count),
    byPersonId,
  };
};
