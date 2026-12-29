import {
  AmirlikType,
  Location,
  Personnel,
  PilotExcuse,
  PlanningConditions,
  RosterAssignment,
} from '../types';
import {
  AMIRLIK_LIST,
  B60AmirlikSupportDef,
  getB60AmirlikSupportEntries,
  getLocationBaseDailyCount,
  getPersonExcuses,
  isBell429StandbyRegion,
  isBirimAmiriOrSecondary,
  isDaireBaskanYardimcisi,
  isPersonnelTasra,
  resolveLocationFleetUnit,
  resolvePersonnelUnit,
  sortPersonnelMasterPool,
} from '../constants/planningConfig';

export const buildDateList = (startDate: string, endDate: string): string[] => {
  const result: string[] = [];
  if (!startDate || !endDate) return result;
  const [sy, sm, sd] = startDate.split('-').map(Number);
  const [ey, em, ed] = endDate.split('-').map(Number);
  if ([sy, sm, sd, ey, em, ed].some(n => Number.isNaN(n))) return result;
  const cur = new Date(Date.UTC(sy, sm - 1, sd));
  const end = new Date(Date.UTC(ey, em - 1, ed));
  while (cur <= end) {
    result.push(cur.toISOString().slice(0, 10));
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return result;
};

export const formatTrDateShort = (isoDate: string): string => {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate;
  const [y, m, d] = isoDate.split('-').map(Number);
  const months = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];
  return `${d} ${months[m - 1] || ''} ${y}`;
};

export const formatTrDateDayMonth = (isoDate: string): string => {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate;
  const [, m, d] = isoDate.split('-').map(Number);
  const months = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
  return `${d} ${months[m - 1] || ''}`;
};

export type DayStatusKind = 'GOREV' | 'STANDBY_ANKARA' | 'FMI' | 'MESAI';

export const buildPersonDayStatusMap = (
  personnelId: string,
  assignments: RosterAssignment[],
  locations: Location[]
): Map<string, { kind: DayStatusKind; assignment?: RosterAssignment }> => {
  const locMap = new Map(locations.map(l => [l.id, l]));
  const map = new Map<string, { kind: DayStatusKind; assignment?: RosterAssignment }>();

  const personAssigns = assignments.filter(a => a.personnelId === personnelId);
  for (const a of personAssigns) {
    const loc = a.locationId ? locMap.get(a.locationId) : undefined;
    const kind: DayStatusKind =
      a.type === 'FMI'
        ? 'FMI'
        : a.type === 'ANKARA'
        ? 'MESAI'
        : loc && isBell429StandbyRegion(loc)
        ? 'STANDBY_ANKARA'
        : 'GOREV';
    const dates = buildDateList(a.startDate, a.endDate);
    for (const d of dates) {
      // Öncelik: GOREV > STANDBY_ANKARA > FMI > MESAI
      const prev = map.get(d);
      if (!prev) {
        map.set(d, { kind, assignment: a });
      } else if (kind === 'GOREV' && prev.kind !== 'GOREV') {
        map.set(d, { kind, assignment: a });
      } else if (kind === 'STANDBY_ANKARA' && (prev.kind === 'FMI' || prev.kind === 'MESAI')) {
        map.set(d, { kind, assignment: a });
      } else if (kind === 'FMI' && prev.kind === 'MESAI') {
        map.set(d, { kind, assignment: a });
      }
    }
  }
  return map;
};

export interface AutoLeaveWeek {
  weekStart: string; // Pazartesi ISO
  weekEnd: string;   // Pazar ISO
  weekIndex: number; // 1-indexed
  mesaiDaysCount: number;
  maxConsecutiveMesai: number;
  dates: string[];
  mesaiDates: string[];
  label: string;
}

const isNextDayUtc = (prevDate: string, curDate: string): boolean => {
  const prevMs = Date.parse(`${prevDate}T00:00:00Z`);
  const curMs = Date.parse(`${curDate}T00:00:00Z`);
  return Math.round((curMs - prevMs) / 86400000) === 1;
};

/**
 * Görev, Ankara Bekleme ve FMİ haricinde takvimde personelin Ankara'da geçirdiği
 * tüm kesintisiz (ardışık) Ankara Mesai boşluklarını (2, 3, 4, 5, 6, 7+ gün fark etmeksizin;
 * Koşul 2'deki taşra personelinin 2×7G = 14G Ankara mesaileri dahil) yıllık izin kullanılabilir
 * aralık olarak tespit eder.
 */
export const detectAnkaraMesaiLeavePeriods = (
  personnelId: string,
  assignments: RosterAssignment[],
  locations: Location[],
  allDates: string[],
  minDays: number = 2
): AutoLeaveWeek[] => {
  if (allDates.length === 0) return [];
  const dayMap = buildPersonDayStatusMap(personnelId, assignments, locations);
  const sortedDates = [...allDates].sort();

  const periods: AutoLeaveWeek[] = [];
  let run: string[] = [];

  const flushRun = () => {
    if (run.length >= minDays) {
      periods.push({
        weekStart: run[0],
        weekEnd: run[run.length - 1],
        weekIndex: periods.length + 1,
        mesaiDaysCount: run.length,
        maxConsecutiveMesai: run.length,
        dates: [...run],
        mesaiDates: [...run],
        label: 'Yıllık İzin Aralığı',
      });
    }
    run = [];
  };

  for (let i = 0; i < sortedDates.length; i++) {
    const d = sortedDates[i];
    const prev = i > 0 ? sortedDates[i - 1] : null;
    const isConsecutiveDate = prev ? isNextDayUtc(prev, d) : true;
    const status = dayMap.get(d)?.kind || 'MESAI';

    if (status === 'MESAI') {
      if (!isConsecutiveDate) flushRun();
      run.push(d);
    } else {
      flushRun();
    }
  }
  flushRun();

  return periods;
};

export interface PostFmiLeavePeriod {
  startDate: string;
  endDate: string;
  days: number;
  dates: string[];
}

export interface PostFmiLeaveResult {
  dateSet: Set<string>;
  periods: PostFmiLeavePeriod[];
  totalDays: number;
}

/**
 * Her FMI (dinlenme) periyodunun hemen ardından gelen kesintisiz Ankara Mesai
 * boşluklarındaki ilk 1-3 günlük (FMI-rotasyon arası köprü) günleri "Tahmini Yıllık İzin"
 * olarak tespit eder.
 * Örn: 5G FMI sonrası 2G Mesai (2G'nin tamamı) veya 9G Mesai (ilk 2G köprü + 7G tam hafta Mesai).
 */
export const detectPostFmiLeaveDates = (
  personnelId: string,
  assignments: RosterAssignment[],
  locations: Location[],
  allDates: string[],
  excuseDates?: Set<string>,
  personnelUnit?: string
): PostFmiLeaveResult => {
  const dateSet = new Set<string>();
  const periods: PostFmiLeavePeriod[] = [];
  if (allDates.length === 0) {
    return { dateSet, periods, totalDays: 0 };
  }

  const dayMap = buildPersonDayStatusMap(personnelId, assignments, locations);
  const sortedDates = [...allDates].sort();

  let i = 0;
  while (i < sortedDates.length) {
    const k = dayMap.get(sortedDates[i])?.kind || 'MESAI';
    if (k !== 'FMI') {
      i += 1;
      continue;
    }

    let j = i;
    while (
      j + 1 < sortedDates.length &&
      isNextDayUtc(sortedDates[j], sortedDates[j + 1]) &&
      (dayMap.get(sortedDates[j + 1])?.kind || 'MESAI') === 'FMI'
    ) {
      j += 1;
    }

    const fmiLen = j - i + 1;
    const mesaiRun: string[] = [];
    let m = j + 1;
    while (
      m < sortedDates.length &&
      isNextDayUtc(sortedDates[m - 1], sortedDates[m]) &&
      (dayMap.get(sortedDates[m])?.kind || 'MESAI') === 'MESAI'
    ) {
      mesaiRun.push(sortedDates[m]);
      m += 1;
    }

    if (mesaiRun.length > 0) {
      const bridgeCap =
        fmiLen <= 0
          ? 0
          : Math.min(3, Math.max(1, fmiLen % 7 === 0 ? 2 : 7 - (fmiLen % 7)));
      const takeLen =
        mesaiRun.length <= 3 ? mesaiRun.length : Math.min(bridgeCap, mesaiRun.length);
      const picked = mesaiRun
        .slice(0, takeLen)
        .filter(dt => !(excuseDates && excuseDates.has(dt)));

      if (picked.length > 0) {
        picked.forEach(dt => dateSet.add(dt));
        periods.push({
          startDate: picked[0],
          endDate: picked[picked.length - 1],
          days: picked.length,
          dates: picked,
        });
      }
    }

    i = m;
  }

  // Aralık ekleme (sayı düşürme) sonucu rahatlayan günlerdeki Ankara Mesai boşluklarını
  // takvim/grid üzerinde doğrudan yeşil dolgulu "Tahmini Yıllık İzin" (İZİN) olarak işaretle.
  const reducedRanges: Array<{ startDate: string; endDate: string }> = [];
  for (const loc of locations) {
    if (!loc.seasonalOverrides || loc.seasonalOverrides.length === 0) continue;
    if (personnelUnit) {
      const locUnit = resolveLocationFleetUnit(loc);
      if (locUnit && locUnit !== personnelUnit) continue;
    }
    const baseCount = getLocationBaseDailyCount(loc);
    for (const ov of loc.seasonalOverrides) {
      if (
        ov.startDate &&
        ov.endDate &&
        ov.startDate <= ov.endDate &&
        typeof ov.count === 'number' &&
        ov.count < baseCount
      ) {
        reducedRanges.push({ startDate: ov.startDate, endDate: ov.endDate });
      }
    }
  }

  if (reducedRanges.length > 0) {
    const isReducedDate = (dt: string) =>
      reducedRanges.some(r => dt >= r.startDate && dt <= r.endDate);

    let rIdx = 0;
    while (rIdx < sortedDates.length) {
      const dt = sortedDates[rIdx];
      const kind = dayMap.get(dt)?.kind || 'MESAI';
      if (
        kind !== 'MESAI' ||
        !isReducedDate(dt) ||
        dateSet.has(dt) ||
        (excuseDates && excuseDates.has(dt))
      ) {
        rIdx += 1;
        continue;
      }
      const run: string[] = [dt];
      dateSet.add(dt);
      let nextIdx = rIdx + 1;
      while (nextIdx < sortedDates.length) {
        const nd = sortedDates[nextIdx];
        const nk = dayMap.get(nd)?.kind || 'MESAI';
        if (
          !isNextDayUtc(sortedDates[nextIdx - 1], nd) ||
          nk !== 'MESAI' ||
          !isReducedDate(nd) ||
          dateSet.has(nd) ||
          (excuseDates && excuseDates.has(nd))
        ) {
          break;
        }
        run.push(nd);
        dateSet.add(nd);
        nextIdx += 1;
      }
      periods.push({
        startDate: run[0],
        endDate: run[run.length - 1],
        days: run.length,
        dates: run,
      });
      rIdx = nextIdx;
    }

    periods.sort((a, b) => a.startDate.localeCompare(b.startDate));
  }

  return {
    dateSet,
    periods,
    totalDays: dateSet.size,
  };
};

/**
 * Geriye dönük uyumluluk için haftalık tespit yardımcısı.
 * Birincil mantık olarak tüm kesintisiz Ankara Mesai boşluklarını (2+ gün) döndürür.
 */
export const detectAutoLeaveWeeks = (
  personnelId: string,
  assignments: RosterAssignment[],
  locations: Location[],
  allDates: string[],
  weekStartDay: number = 1 // 1 = Pazartesi
): AutoLeaveWeek[] => {
  if (allDates.length === 0) return [];
  const dayMap = buildPersonDayStatusMap(personnelId, assignments, locations);

  // Pazartesi (veya seçilen hafta başlangıç günü) bazlı haftalara böl
  const weeks: Array<{ start: string; end: string; dates: string[] }> = [];
  const bucketMap = new Map<string, string[]>();

  for (const d of allDates) {
    const [y, m, day] = d.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, day));
    const dow = dt.getUTCDay();
    const diff = (dow - weekStartDay + 7) % 7;
    const wkStartDt = new Date(dt);
    wkStartDt.setUTCDate(dt.getUTCDate() - diff);
    const wkStart = wkStartDt.toISOString().slice(0, 10);
    if (!bucketMap.has(wkStart)) bucketMap.set(wkStart, []);
    bucketMap.get(wkStart)!.push(d);
  }

  Array.from(bucketMap.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .forEach(([wkStart, dates]) => {
      const sorted = [...dates].sort();
      weeks.push({ start: wkStart, end: sorted[sorted.length - 1], dates: sorted });
    });

  const flagged: AutoLeaveWeek[] = [];

  weeks.forEach((wk, idx) => {
    // Sadece tam veya en az 5 günlük planlama haftalarını değerlendir ki kenar taşmaları yanlış alarm vermesin
    if (wk.dates.length < 5) return;
    let curRun = 0;
    let maxRun = 0;
    const mesaiDates: string[] = [];

    for (const d of wk.dates) {
      const status = dayMap.get(d)?.kind || 'MESAI';
      if (status === 'MESAI') {
        mesaiDates.push(d);
        curRun++;
        if (curRun > maxRun) maxRun = curRun;
      } else {
        curRun = 0;
      }
    }

    if (maxRun >= 1 && maxRun <= 3) {
      flagged.push({
        weekStart: wk.dates[0],
        weekEnd: wk.dates[wk.dates.length - 1],
        weekIndex: idx + 1,
        mesaiDaysCount: mesaiDates.length,
        maxConsecutiveMesai: maxRun,
        dates: wk.dates,
        mesaiDates,
        label: 'İzin Varsayılan Hafta',
      });
    }
  });

  return flagged;
};

export interface AmirlikMemberSummary {
  person: Personnel;
  unit: string;
  dutyDays: number;
  standbyDays: number;
  fmiDays: number;
  mesaiDays: number;
  totalAnkaraDays: number; // Bekleme + Mesai
  autoLeaveWeeks: AutoLeaveWeek[];
  excuses: PilotExcuse[];
}

export interface B60AmirlikSupportCoverageItem {
  def: B60AmirlikSupportDef;
  budgetDays: number;
  coveredDates: string[];
  coveredDays: number;
}

export const computeB60AmirlikCoverage = (
  personnel: Personnel[],
  assignments: RosterAssignment[],
  locations: Location[],
  allDates: string[],
  personnelType?: 'Pilot' | 'Uçuş Teknisyeni'
): Map<AmirlikType, B60AmirlikSupportCoverageItem[]> => {
  const result = new Map<AmirlikType, B60AmirlikSupportCoverageItem[]>();
  const entries = getB60AmirlikSupportEntries(personnel, personnelType, allDates.length || 189);
  if (entries.length === 0 || allDates.length === 0) return result;

  const statusByPerson = new Map<
    string,
    Map<string, { kind: DayStatusKind; assignment?: RosterAssignment }>
  >();
  personnel.forEach(p => {
    if (p.amirlik) {
      statusByPerson.set(p.id, buildPersonDayStatusMap(p.id, assignments, locations));
    }
  });

  entries.forEach(({ def, budgetDays }) => {
    const members = personnel.filter(p => p.amirlik === def.amirlik);
    if (members.length === 0) return;
    const uncovered: string[] = [];
    for (const d of allDates) {
      const hasAnkara = members.some(m => {
        const k = statusByPerson.get(m.id)?.get(d)?.kind || 'MESAI';
        return k === 'MESAI' || k === 'STANDBY_ANKARA';
      });
      if (!hasAnkara) uncovered.push(d);
    }
    const coveredDates = uncovered.slice(0, budgetDays);
    const list = result.get(def.amirlik) || [];
    list.push({
      def,
      budgetDays,
      coveredDates,
      coveredDays: coveredDates.length,
    });
    result.set(def.amirlik, list);
  });

  return result;
};

export interface AmirlikComplianceItem {
  amirlik: AmirlikType;
  members: AmirlikMemberSummary[];
  b60SupportMembers: B60AmirlikSupportCoverageItem[];
  totalDays: number;
  coveredDays: number;
  missingDates: string[];
  minAnkaraDays: number;
  maxAnkaraDays: number;
  imbalanceDays: number;
  isCompliant: boolean;
}

export const evaluateAmirlikCompliance = (
  personnel: Personnel[],
  assignments: RosterAssignment[],
  locations: Location[],
  allDates: string[],
  personnelType?: 'Pilot' | 'Uçuş Teknisyeni'
): AmirlikComplianceItem[] => {
  const statusByPerson = new Map<string, Map<string, { kind: DayStatusKind; assignment?: RosterAssignment }>>();
  personnel.forEach(p => {
    statusByPerson.set(p.id, buildPersonDayStatusMap(p.id, assignments, locations));
  });
  const b60CoverageMap = computeB60AmirlikCoverage(
    personnel,
    assignments,
    locations,
    allDates,
    personnelType
  );

  return AMIRLIK_LIST.map(amirlik => {
    const membersRaw = sortPersonnelMasterPool(
      personnel.filter(p => p.amirlik === amirlik)
    );
    const b60SupportMembers = b60CoverageMap.get(amirlik) || [];
    const b60CoveredSet = new Set<string>();
    b60SupportMembers.forEach(b => b.coveredDates.forEach(d => b60CoveredSet.add(d)));

    const members: AmirlikMemberSummary[] = membersRaw.map(p => {
      const dm = statusByPerson.get(p.id)!;
      let dutyDays = 0;
      let standbyDays = 0;
      let fmiDays = 0;
      let mesaiDays = 0;
      for (const d of allDates) {
        const k = dm.get(d)?.kind || 'MESAI';
        if (k === 'GOREV') dutyDays++;
        else if (k === 'STANDBY_ANKARA') standbyDays++;
        else if (k === 'FMI') fmiDays++;
        else mesaiDays++;
      }
      return {
        person: p,
        unit: resolvePersonnelUnit(p),
        dutyDays,
        standbyDays,
        fmiDays,
        mesaiDays,
        totalAnkaraDays: standbyDays + mesaiDays,
        autoLeaveWeeks: detectAnkaraMesaiLeavePeriods(p.id, assignments, locations, allDates, 2),
        excuses: getPersonExcuses(p),
      };
    });

    const missingDates: string[] = [];
    if (members.length > 0) {
      for (const d of allDates) {
        const hasAnkara = members.some(m => {
          const k = statusByPerson.get(m.person.id)?.get(d)?.kind || 'MESAI';
          return k === 'MESAI' || k === 'STANDBY_ANKARA';
        });
        if (!hasAnkara && !b60CoveredSet.has(d)) missingDates.push(d);
      }
    }

    const ankVals = members.map(m => m.totalAnkaraDays);
    const minAnkaraDays = ankVals.length > 0 ? Math.min(...ankVals) : 0;
    const maxAnkaraDays = ankVals.length > 0 ? Math.max(...ankVals) : 0;

    return {
      amirlik,
      members,
      b60SupportMembers,
      totalDays: allDates.length,
      coveredDays: members.length > 0 ? allDates.length - missingDates.length : 0,
      missingDates,
      minAnkaraDays,
      maxAnkaraDays,
      imbalanceDays: maxAnkaraDays - minAnkaraDays,
      isCompliant: members.length > 0 && missingDates.length === 0,
    };
  });
};

export interface DbyOverlapResult {
  dbyPersonnel: Personnel[];
  overlapDates: Array<{ date: string; names: string[] }>;
  factorIssues: Array<{ personName: string; factor: number }>;
  isCompliant: boolean;
}

export const evaluateDbyNoOverlap = (
  personnel: Personnel[],
  assignments: RosterAssignment[],
  locations: Location[],
  allDates: string[]
): DbyOverlapResult => {
  const dbyPersonnel = sortPersonnelMasterPool(personnel.filter(p => isDaireBaskanYardimcisi(p)));
  const factorIssues = dbyPersonnel
    .filter(p => {
      const f = Number(p.workloadFactor);
      return isNaN(f) || f < 0 || f > 2;
    })
    .map(p => ({ personName: p.name, factor: p.workloadFactor }));

  const maps = new Map<string, Map<string, { kind: DayStatusKind; assignment?: RosterAssignment }>>();
  dbyPersonnel.forEach(p => maps.set(p.id, buildPersonDayStatusMap(p.id, assignments, locations)));

  const overlapDates: Array<{ date: string; names: string[] }> = [];
  if (dbyPersonnel.length >= 2) {
    for (const d of allDates) {
      const activeNames: string[] = [];
      for (const p of dbyPersonnel) {
        const k = maps.get(p.id)?.get(d)?.kind;
        if (k === 'GOREV' || k === 'STANDBY_ANKARA') {
          activeNames.push(p.name);
        }
      }
      if (activeNames.length >= 2) {
        overlapDates.push({ date: d, names: activeNames });
      }
    }
  }

  return {
    dbyPersonnel,
    overlapDates,
    factorIssues,
    isCompliant: overlapDates.length === 0 && factorIssues.length === 0,
  };
};

export interface TasraStandbyAuditItem {
  person: Personnel;
  unit: string;
  totalStandbyDays: number;
  targetStandbyDays: number;
  blocks: Array<{ startDate: string; endDate: string; days: number }>;
  maxBlockDays: number;
  hasConsecutiveBlocks: boolean;
  isCompliant: boolean;
}

export const evaluateTasraStandbyCompliance = (
  personnel: Personnel[],
  assignments: RosterAssignment[],
  locations: Location[],
  allDates: string[]
): TasraStandbyAuditItem[] => {
  const tasraPeople = sortPersonnelMasterPool(
    personnel.filter(p => isPersonnelTasra(p))
  );

  return tasraPeople.map(p => {
    const dm = buildPersonDayStatusMap(p.id, assignments, locations);
    const blocks: Array<{ startDate: string; endDate: string; days: number }> = [];
    let curStart: string | null = null;
    let curEnd: string | null = null;
    let curDays = 0;

    for (const d of allDates) {
      const k = dm.get(d)?.kind;
      if (k === 'STANDBY_ANKARA') {
        if (!curStart) {
          curStart = d;
          curEnd = d;
          curDays = 1;
        } else {
          curEnd = d;
          curDays++;
        }
      } else if (curStart && curEnd) {
        blocks.push({ startDate: curStart, endDate: curEnd, days: curDays });
        curStart = null;
        curEnd = null;
        curDays = 0;
      }
    }
    if (curStart && curEnd) {
      blocks.push({ startDate: curStart, endDate: curEnd, days: curDays });
    }

    const totalStandbyDays = blocks.reduce((s, b) => s + b.days, 0);
    const maxBlockDays = blocks.reduce((m, b) => Math.max(m, b.days), 0);

    // Ardışık blok kontrolü: iki blok arasındaki boşluk <= 7 gün ise arka arkaya hafta say
    let hasConsecutiveBlocks = false;
    for (let i = 1; i < blocks.length; i++) {
      const prevEnd = new Date(blocks[i - 1].endDate + 'T00:00:00Z').getTime();
      const nextStart = new Date(blocks[i].startDate + 'T00:00:00Z').getTime();
      const gapDays = Math.round((nextStart - prevEnd) / 86400000) - 1;
      if (gapDays < 7) {
        hasConsecutiveBlocks = true;
      }
    }

    const isCompliant =
      totalStandbyDays === 28 &&
      maxBlockDays <= 7 &&
      !hasConsecutiveBlocks;

    return {
      person: p,
      unit: resolvePersonnelUnit(p),
      totalStandbyDays,
      targetStandbyDays: 28,
      blocks,
      maxBlockDays,
      hasConsecutiveBlocks,
      isCompliant,
    };
  });
};

export interface ExcuseViolationItem {
  person: Personnel;
  date: string;
  reason: string;
  actualStatus: DayStatusKind;
  locationName?: string;
}

export interface ExcuseComplianceResult {
  totalDefinedExcuses: number;
  violations: ExcuseViolationItem[];
  byPerson: Array<{ person: Personnel; excuses: PilotExcuse[] }>;
  isCompliant: boolean;
}

export const evaluateExcuseCompliance = (
  personnel: Personnel[],
  assignments: RosterAssignment[],
  locations: Location[]
): ExcuseComplianceResult => {
  const locMap = new Map(locations.map(l => [l.id, l.name]));
  const violations: ExcuseViolationItem[] = [];
  const byPerson: Array<{ person: Personnel; excuses: PilotExcuse[] }> = [];
  let totalDefinedExcuses = 0;

  sortPersonnelMasterPool(personnel).forEach(p => {
    const excuses = getPersonExcuses(p);
    if (excuses.length === 0) return;
    totalDefinedExcuses += excuses.length;
    byPerson.push({ person: p, excuses });

    const dm = buildPersonDayStatusMap(p.id, assignments, locations);
    excuses.forEach(exc => {
      const st = dm.get(exc.date);
      if (st && (st.kind === 'GOREV' || st.kind === 'STANDBY_ANKARA')) {
        violations.push({
          person: p,
          date: exc.date,
          reason: exc.reason || 'Mazeret tanımlı',
          actualStatus: st.kind,
          locationName: st.assignment?.locationId ? locMap.get(st.assignment.locationId) : undefined,
        });
      }
    });
  });

  return {
    totalDefinedExcuses,
    violations,
    byPerson,
    isCompliant: violations.length === 0,
  };
};

export interface RuleCatalogSection {
  id: string;
  code: string;
  title: string;
  category: 'Kesin Kısıt (Hard)' | 'Dengeleme (Soft)' | 'Raporlama ve Çıktı' | 'Genel Planlama';
  summary: string;
  subRules: string[];
  active: boolean;
}

export const getAllRulesAndInstructions = (conditions?: PlanningConditions): RuleCatalogSection[] => {
  const rotDays = conditions?.rotationDays ?? 14;
  const fmiDays = conditions?.fmiDays ?? 5;
  const modeLabel =
    conditions?.bell429PilotConditionMode === 'KOSUL_2'
      ? "Koşul 2 (Taşra Öncelikli / Kişi Bazlı 7'nin Katları Bekleme + 14G Mesai · Değişmeli veya Beraber)"
      : 'Koşul 1 (Genel Dengeli Rotasyon)';

  return [
    {
      id: 'data-arch',
      code: '1',
      title: 'Veri Yapısı, Tek Ana Havuz ve Çıktı Mimarisi',
      category: 'Genel Planlama',
      summary: 'Tüm pilotlar tek bir ana havuz listede yönetilir; raporlar hem filo bazlı hem birleşik olarak sunulur.',
      active: true,
      subRules: [
        'İlk adımda personel türü (Pilot / Uçuş Teknisyeni) seçilir. Pilot seçildiğinde ayrı hava aracı bölümü seçimi adımı uygulanmadan tüm pilotlar tek bir ana havuzda birim etiketiyle (Bell-429, T-70, AT-802) yönetilir.',
        'Birim amirlikleri, personel bilgileri, filo atamaları, ikincil sorumluluklar, görev/Ankara katsayıları ve mazeret tarihleri tek havuz liste üzerinden toplu olarak yönetilir.',
        'Havuz liste kesin sıralaması: Önce görev unvanlı / ikincil sorumlu / amirlik / DBY personeli, ardından Birim sütununa göre 1) Bell-429, 2) T-70, 3) AT-802 sırası.',
        'Planlama motoru tüm havuzu ortak kurallara göre çözer; ancak görev çizelgeleri ve raporlar Bell-429, T-70 ve AT-802 için ayrı ayrı alınabilir.',
        'Tüm Birimler seçildiğinde önbellekte mevcut AT-802, T-70 ve Bell-429 planlamaları değiştirilmeden birebir birleştirilir.',
        'Birim amirleri kendi filolarının takvim çizelgesinde ve Excel sayfalarında normal şekilde görünür; ayrıca sadece birim amirleri ve ikincil sorumluluğu olan personelin yer aldığı ayrı bir özet tablo, özel takvim ve "Birim Amirlikleri" Excel sayfası üretilir.',
      ],
    },
    {
      id: 'amirlik-norm',
      code: '2',
      title: 'Birim Amirlikleri Ankara Bulundurma Normları',
      category: 'Kesin Kısıt (Hard)',
      summary: 'Dört temel birim amirliğinde her gün Ankara’da en az 1 personel bulunması sağlanır.',
      active: conditions?.enforceAmirlikAnkaraNorm !== false,
      subRules: [
        'Harekat Amirliği: Ankara’da her zaman en az 1 kişi.',
        'Personel Amirliği: Ankara’da her zaman en az 1 kişi.',
        'Kalite Amirliği: Ankara’da her zaman en az 1 kişi.',
        'Ekip Planlama Amirliği: Ankara’da her zaman en az 1 kişi.',
        'Her amirliğin bünyesinde hem T-70 hem Bell-429 personeli bulunur; ana havuzda her kişinin amirliği ve filosu birlikte tanımlanır.',
        'İlgili personelin Ankara’da "Bekleme" veya "Mesai" durumunda olması, o amirliğin Ankara bulundurma zorunluluğunu karşılamış sayılır.',
        'B360 Pilotları (Görev Planı Dışı İkincil Amirlik Desteği): Serkan Kebapçı (Personel Amirliği · 72G) ve A. Alkan Sözen (Ekip Planlama Amirliği · 44G) aktif filo havuzuna dahil edilmez; yalnızca Amirlikler listesinde sarı dolgu ile yer alır ve Ankara amirlik devamlılığını destekler.',
        'Denge ve Öncelik: Her amirlikte Ankara’da kalma süresi kendi üyeleri arasında dengeli dağıtılır; öncelik mevcut bekleme ve mesai günlerinin kullanılmasına verilir.',
      ],
    },
    {
      id: 'dby-rule',
      code: '3',
      title: 'Daire Başkan Yardımcıları (DBY) Kuralı',
      category: 'Kesin Kısıt (Hard)',
      summary: 'DBY personeli varsayılan 0.5 görev katsayısıyla (düzenlenebilir) planlanır ve aynı anda görevde olamaz.',
      active: conditions?.enforceDbyNoOverlap !== false,
      subRules: [
        'Daire Başkan Yardımcısı olarak işaretlenen personelin varsayılan görev katsayısı 0.5 (Ankara Mesai katsayısı 1.5) olup Tek Ana Havuz üzerinden düzenlenebilir.',
        'İki Daire Başkan Yardımcısı kesinlikle aynı tarih/günlerde görevde (Dış Görev / Ankara Bekleme) olamaz.',
      ],
    },
    {
      id: 'bell429-health-rule',
      code: '3B',
      title: 'Bell-429 Sağlık Kısıtı (Bora Koç & Sabri Aksoy)',
      category: 'Kesin Kısıt (Hard)',
      summary: 'Sağlık problemleri bulunan Bora Koç ve Sabri Aksoy Bell-429 bünyesinde aynı anda görev yapamaz.',
      active: conditions?.enforceBell429HealthNoOverlap !== false,
      subRules: [
        'Kesin Kısıt: Bora Koç ve Sabri Aksoy sağlık durumları nedeniyle Bell-429 dış görevlerinde aynı tarihlerde birlikte görevlendirilemez ve aynı ekip/bekleme noktasında bir araya getirilmez.',
      ],
    },
    {
      id: 'tasra-rule',
      code: '4',
      title: 'Taşra Ekipleri Kuralları ve Ankara Bekleme',
      category: 'Kesin Kısıt (Hard)',
      summary: 'Belirlenen yedi\'nin katsayılarına göre birebir rapor uygulanır (varsayılan 28G = 4 periyot, dengeli bölünmüş Ankara Bekleme).',
      active: conditions?.enforceTasra28DayStandby !== false,
      subRules: [
        'Taşra ekipleri için belirlenen yedi\'nin katsayılarına göre birebir rapor uygulanır (varsayılan 28 gün = 4 periyot).',
        'Kalan diğer günler (FMİ dışında) görev olarak planlanır.',
        'Ankara bekleme tek bir kesintisiz blok halinde olamaz.',
        'Görevler arasında Ankara’da kalış süresi en fazla 1 hafta (7 gün) olacak şekilde bölünür.',
        'Bu bekleme haftaları 6 aylık döneme dengeli dağıtılır ve arka arkaya (ardışık haftalar olarak) gelmez.',
        `Bell-429 aktif çalışma koşulu: ${modeLabel}.`,
        'Bell-429 Koşul 2 (Taşra Pilotları): Taşra pilotları yalnızca bindirmeli/değişimli çalışmak zorunda değildir; gerektiğinde aynı görev yerinde birbirleriyle beraber de görev yapabilirler. Belirlenen yedi\'nin katsayılarına göre birebir rapor uygulanır; Ankara Bekleme (ardışık olmayan en fazla 7G bloklar) ve en fazla 14 gün (maks. 14G, 2×7G ayrı haftalar) Ankara Mesai dışındaki (FMİ hariç) tüm süreçte Ankara’da tutulmadan kendi taşralarında görevde kalırlar.',
        'Taşra pilotlarının Ankara Bekleme haftaları, varsa ikincil sorumluluk/birim amirliği haftalık Ankara kadrosuna da "(Bekleme)" etiketiyle dahil edilir.',
        'Bell-429 Teknisyen Koşul 2: Taşra teknisyenleri de FMİ arkası Ankara’da 1 hafta bekleme tutar; desteklemeye giden teknisyen 14 gün tam görev yapar.',
      ],
    },
    {
      id: 'auto-leave',
      code: '5',
      title: 'Planlama Sonrası Otomatik Yıllık İzin Aralıkları',
      category: 'Raporlama ve Çıktı',
      summary: 'Görev, bekleme ve FMİ dışındaki tüm kesintisiz Ankara mesai boşlukları (2, 3, 4, 5, 6, 7+ gün) otomatik izin aralığı olarak tespit edilir.',
      active: conditions?.autoDetectLeaveWeeks !== false,
      subRules: [
        'Görev planlaması tamamlandıktan sonra sistem her personelin takviminde görev, Ankara bekleme ve FMİ haricinde kalan tüm ardışık Ankara mesai boşluklarını otomatik tespit eder.',
        'Tespit edilen aralıklar 2, 3, 4, 5, 6, 7 veya daha fazla gün olabilir; başlangıç ve bitiş tarihleri takvimden birebir çıkarılır.',
        'Bell-429 Koşul 2 kapsamında taşra personelinin 2×7 gün (toplam 14 gün) Ankara mesai haftaları da otomatik olarak bu personellerin yıllık izin kullanılabilir hanelerine eklenir.',
        'Tespit edilen aralıklar Yıllık İzin Listesi penceresinde, takvim özetlerinde, Birim Amirlikleri ekranında ve Excel raporunda listelenir.',
      ],
    },
    {
      id: 'excuses-rule',
      code: '6',
      title: 'Pilot Mazeret Tarihleri Kuralı (Maksimum 3 Mazeret)',
      category: 'Kesin Kısıt (Hard)',
      summary: 'Pilotun tanımlanan mazeret günlerinde görev planlanmaz; Ankara’da olması sağlanır.',
      active: true,
      subRules: [
        'Ana havuzda her pilot için Mazeret 1, Mazeret 2 ve Mazeret 3 olmak üzere en fazla 3 adet mazeret tarihi ve kısa açıklama girilebilir (Örn: "2026-06-14 - Kızımın düğünü var").',
        'Kesin Kısıt: Planlama motoru mazeret tarihlerinde ilgili pilota kesinlikle Dış Görev veya Ankara Bekleme atamaz; pilotun o tarihte Ankara’da (Mesai) olmasını sağlar.',
        'Takvim, özet ekranlar ve Excel raporunda mazeret günleri açıklayıcı etiket ve açıklama metniyle gösterilir.',
      ],
    },
    {
      id: 'rotation-fmi',
      code: '7',
      title: 'Standart Rotasyon, FMİ Dinlenme ve Görev Değişim Kuralları',
      category: 'Dengeleme (Soft)',
      summary: 'Standart dış görev süresi, FMİ dinlenme günü, görev değişim ve adil katsayı dağılım kuralları.',
      active: true,
      subRules: [
        `Standart dış görev süresi: ${rotDays} gün; görev bitişi FMİ dinlenme süresi: ${fmiDays} gün.`,
        'FMİ dönüşü Ankara’da en az 1 gün mesai zorunludur (opsiyonel olarak artırılabilir).',
        'Standart 1.0/1.0 katsayılı personelde toplam görev günü adil ve dengeli şekilde eşitlenir.',
        'İkincil görev katsayı sırası (görev katsayısı artan): DBY / Müdür / Başpilot (0.5 / 1.5) → Kalite (0.7 / 1.3) → Harekat ve Ekip Planlama (0.8 / 1.2) → Personel ve İdari İşler (0.9 / 1.1) → Standart (1.0 / 1.0).',
        'Terminoloji standardı: Dış Görev (eski Saha Görevi) ve Ankara Mesai (eski Bekleme Hariç Ankara Mesai).',
        'Ankara 1 ve Ankara 2 Bekleme yalnızca Bell-429 birimine özgüdür; AT-802 ve T-70 birimlerinde Ankara bekleme yoktur.',
        'Görev Değişim penceresinde seçili tarih aralığı için Dış Görev, Ankara Bekleme ve Ankara Mesai havuzundaki uygun kişilerle birebir değişim kontrolü yapılır.',
      ],
    },
    {
      id: 'excel-word',
      code: '8',
      title: 'Excel, HTML ve Word Talimat Raporlama Kuralları',
      category: 'Raporlama ve Çıktı',
      summary: 'Raporların yapısı, birim ortalamaları ve indirilebilir doküman standartları.',
      active: true,
      subRules: [
        'Tüm Birimler Excel raporu kişi bazlı değil birim ortalaması bazlıdır ve şu kesin sıradadır: 1) Bell-429 (Taşra Dahil), 2) Bell-429 (Taşra), 3) Bell-429 (Taşra Hariç), 4) AT-802, 5) T-70 ve alt toplam satırı.',
        'Excel raporuna ayrıca "Birim Amirlikleri" adlı bağımsız bir çalışma sayfası eklenir; burada birim amirleri ve ikincil sorumluluğu olan personelin görev/Ankara dağılımı, izin varsayılan haftaları ve mazeretleri yer alır.',
        'Birim amirleri hem kendi hava aracı biriminin sayfasında hem de "Birim Amirlikleri" sayfasında birlikte raporlanır.',
        'Analiz sekmesindeki "Tüm Talimatları ve Koşulları İndir (Word)" butonu bu listedeki tüm güncel kuralları ve alt koşulları .docx formatında indirir.',
      ],
    },
  ];
};

export interface AmirlikSummaryStats {
  totalAmirlikPersonnel: number;
  totalAutoLeaveWeeks: number;
  totalExcuses: number;
}

export const getAmirlikPersonnelList = (personnel: Personnel[]): Personnel[] =>
  sortPersonnelMasterPool(personnel.filter(p => isBirimAmiriOrSecondary(p)));

export const summarizeAmirlikAndPool = (
  personnel: Personnel[],
  assignments: RosterAssignment[],
  locations: Location[],
  allDates: string[]
): AmirlikSummaryStats => {
  const amirlikList = getAmirlikPersonnelList(personnel);
  let totalAutoLeaveWeeks = 0;
  let totalExcuses = 0;
  personnel.forEach(p => {
    totalExcuses += getPersonExcuses(p).length;
    totalAutoLeaveWeeks += detectAnkaraMesaiLeavePeriods(p.id, assignments, locations, allDates, 2).length;
  });
  return {
    totalAmirlikPersonnel: amirlikList.length,
    totalAutoLeaveWeeks,
    totalExcuses,
  };
};
