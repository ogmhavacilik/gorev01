import { FleetDepartment, Location, Personnel, RosterAssignment } from '../types';
import {
  getPersonExcuses,
  resolvePersonnelUnit,
  sortPersonnelMasterPool,
} from '../constants/planningConfig';
import {
  AutoLeaveWeek,
  buildDateList,
  buildPersonDayStatusMap,
  DayStatusKind,
  detectAnkaraMesaiLeavePeriods,
  detectPostFmiLeaveDates,
} from './rosterAnalytics';

export interface EstimatedLeavePeriod {
  periodNo: number;
  weekKey: string;
  weekStart: string; // YYYY-MM-DD (Aralık başlangıcı)
  weekEnd: string;   // YYYY-MM-DD (Aralık bitişi)
  dotRangeText: string; // DD.MM.YYYY - DD.MM.YYYY
  statementText: string; // DD.MM.YYYY - DD.MM.YYYY tarihleri arası izin kullanabilir
  mesaiDaysCount: number;
  maxConsecutiveMesai: number;
  mesaiDateRangeText: string;
  amirlikSafe: boolean;
  amirlikConflictDays: number;
}

export interface PersonAnnualLeavePlan {
  person: Personnel;
  unit: FleetDepartment | 'Diğer';
  totalSeasonDays: number;
  dutyDays: number;
  standbyDays: number;
  fmiDays: number;
  ankaraMesaiDays: number;
  totalUsableLeaveDays: number;
  estimatedLeavePeriods: EstimatedLeavePeriod[];
}

const addDaysUtc = (dateStr: string, offset: number): string => {
  const dt = new Date(`${dateStr}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + offset);
  return dt.toISOString().split('T')[0];
};

export const fmtDotDate = (dateStr: string): string => {
  const [y, m, d] = dateStr.split('-');
  return `${d}.${m}.${y}`;
};

const fmtShortDayMon = (dateStr: string): string => {
  const dt = new Date(`${dateStr}T00:00:00Z`);
  return dt.toLocaleDateString('tr-TR', { day: 'numeric', month: 'short', timeZone: 'UTC' });
};

const compressRanges = (datesList: string[]): string => {
  if (datesList.length === 0) return '';
  const ranges: Array<{ s: string; e: string }> = [];
  datesList.forEach(dStr => {
    const last = ranges[ranges.length - 1];
    if (last && addDaysUtc(last.e, 1) === dStr) {
      last.e = dStr;
    } else {
      ranges.push({ s: dStr, e: dStr });
    }
  });
  return ranges
    .map(r => (r.s === r.e ? fmtShortDayMon(r.s) : `${fmtShortDayMon(r.s)}–${fmtShortDayMon(r.e)}`))
    .join(', ');
};

export const buildAnnualLeavePlans = ({
  personnel,
  assignments,
  locations,
  seasonStartDate,
  seasonEndDate,
}: {
  personnel: Personnel[];
  assignments: RosterAssignment[];
  locations: Location[];
  seasonStartDate: string;
  seasonEndDate: string;
}): {
  allDates: string[];
  maxPeriodCount: number;
  plans: PersonAnnualLeavePlan[];
} => {
  const allDates = buildDateList(seasonStartDate, seasonEndDate);
  const orderedPersonnel = sortPersonnelMasterPool(personnel);

  const statusMapByPerson = new Map<
    string,
    Map<string, { kind: DayStatusKind; assignment?: RosterAssignment }>
  >();
  orderedPersonnel.forEach(p => {
    statusMapByPerson.set(p.id, buildPersonDayStatusMap(p.id, assignments, locations));
  });

  const amirlikMembersMap = new Map<string, Personnel[]>();
  orderedPersonnel.forEach(p => {
    if (!p.amirlik) return;
    const list = amirlikMembersMap.get(p.amirlik) || [];
    list.push(p);
    amirlikMembersMap.set(p.amirlik, list);
  });

  let maxPeriodCount = 0;

  const plans: PersonAnnualLeavePlan[] = orderedPersonnel.map(p => {
    const dm = statusMapByPerson.get(p.id)!;
    let dutyDays = 0;
    let standbyDays = 0;
    let fmiDays = 0;
    let ankaraMesaiDays = 0;

    allDates.forEach(d => {
      const k = dm.get(d)?.kind || 'MESAI';
      if (k === 'GOREV') dutyDays += 1;
      else if (k === 'STANDBY_ANKARA') standbyDays += 1;
      else if (k === 'FMI') fmiDays += 1;
      else ankaraMesaiDays += 1;
    });

    const amirlikColleagues = p.amirlik
      ? (amirlikMembersMap.get(p.amirlik) || []).filter(other => other.id !== p.id)
      : [];

    // Görev, Ankara Bekleme ve FMİ haricindeki tüm kesintisiz Ankara mesai boşlukları (2, 3, 4, 5, 6, 7+ gün)
    // (AT-802 için yalnızca aradaki 2-3 günlük FMİ sonrası köprü günleri izin sayılır;
    // aralık daraltmasıyla rahatlatılan diğer günler Ankara mesai olarak kalır.)
    const pUnit = resolvePersonnelUnit(p);
    const autoWeeks: AutoLeaveWeek[] =
      pUnit === 'AT-802'
        ? detectPostFmiLeaveDates(
            p.id,
            assignments,
            locations,
            allDates,
            new Set(getPersonExcuses(p).map(exc => exc.date)),
            pUnit
          ).periods.map((per, idx) => ({
            weekStart: per.startDate,
            weekEnd: per.endDate,
            weekIndex: idx + 1,
            mesaiDaysCount: per.days,
            maxConsecutiveMesai: per.days,
            dates: [...per.dates],
            mesaiDates: [...per.dates],
            label: 'Tahmini Yıllık İzin (FMİ Sonrası)',
          }))
        : detectAnkaraMesaiLeavePeriods(
            p.id,
            assignments,
            locations,
            allDates,
            2
          );

    const estimatedLeavePeriods: EstimatedLeavePeriod[] = autoWeeks.map((wk, idx) => {
      let amirlikConflictDays = 0;
      if (p.amirlik && amirlikColleagues.length > 0) {
        wk.mesaiDates.forEach(d => {
          const colleagueInAnkara = amirlikColleagues.some(col => {
            const ck = statusMapByPerson.get(col.id)?.get(d)?.kind || 'MESAI';
            return ck === 'MESAI' || ck === 'STANDBY_ANKARA';
          });
          if (!colleagueInAnkara) amirlikConflictDays += 1;
        });
      } else if (p.amirlik && amirlikColleagues.length === 0) {
        amirlikConflictDays = wk.mesaiDates.length;
      }

      const dotRangeText = `${fmtDotDate(wk.weekStart)} - ${fmtDotDate(wk.weekEnd)}`;
      return {
        periodNo: idx + 1,
        weekKey: `${wk.weekStart}_${wk.weekEnd}`,
        weekStart: wk.weekStart,
        weekEnd: wk.weekEnd,
        dotRangeText,
        statementText: `${dotRangeText} tarihleri arası izin kullanabilir`,
        mesaiDaysCount: wk.mesaiDaysCount,
        maxConsecutiveMesai: wk.maxConsecutiveMesai,
        mesaiDateRangeText: compressRanges(wk.mesaiDates),
        amirlikSafe: amirlikConflictDays === 0,
        amirlikConflictDays,
      };
    });

    const totalUsableLeaveDays = estimatedLeavePeriods.reduce(
      (sum, per) => sum + per.mesaiDaysCount,
      0
    );

    if (estimatedLeavePeriods.length > maxPeriodCount) {
      maxPeriodCount = estimatedLeavePeriods.length;
    }

    return {
      person: p,
      unit: resolvePersonnelUnit(p),
      totalSeasonDays: allDates.length,
      dutyDays,
      standbyDays,
      fmiDays,
      ankaraMesaiDays,
      totalUsableLeaveDays,
      estimatedLeavePeriods,
    };
  });

  return { allDates, maxPeriodCount, plans };
};
