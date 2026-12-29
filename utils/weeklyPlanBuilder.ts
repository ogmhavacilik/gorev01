import { Location, RosterAssignment } from '../types';
import {
  B60_AMIRLIK_SUPPORT_PERSONNEL,
  isBell429StandbyRegion,
  STANDARD_PLAIN_ROLES,
} from '../constants/planningConfig';

export interface WeeklyPlanPersonInput {
  id: string;
  orderNo: number;
  fullName: string;
  role: string;
  unitLabel?: string;
  assignments: RosterAssignment[];
}

export interface WeeklyPlanFieldEntry {
  orderNo: number;
  ovStart: string;
  fullName: string;
  suffix: string;
  isSupportDuty: boolean;
  text: string;
}

export interface WeeklyPlanStandbyEntry {
  labelOrder: number;
  abTag: string;
  ovStart: string;
  fullName: string;
  dateNote: string;
  text: string;
}

export interface WeeklyPlanAvailableEntry {
  fullName: string;
  secondaryRole: string | null;
  isFullWeek: boolean;
  rangeText?: string;
  hasFmiInWeek: boolean;
  text: string;
}

export interface WeeklyPlanLeaveEntry {
  fullName: string;
  secondaryRole: string | null;
  rangeText: string;
  daysCount: number;
  text: string;
}

export interface WeeklyPlanDutySummaryEntry {
  fullName: string;
  locationName: string;
  rangeText: string;
  daysCount: number;
  isStandby: boolean;
  isSupportDuty: boolean;
  isFixed: boolean;
  text: string;
}

export interface WeeklyPlanSecondaryRoleAnkaraMember {
  fullName: string;
  unitLabel?: string;
  isCrossUnit?: boolean;
  isB60Support?: boolean;
  displayName: string;
  isFullWeek: boolean;
  rangeText: string;
  hasStandby: boolean;
  text: string;
}

export interface WeeklyPlanSecondaryRoleAnkaraGroup {
  role: string;
  totalInRole: number;
  presentCount: number;
  missingDaysCount: number;
  members: WeeklyPlanSecondaryRoleAnkaraMember[];
}

export interface WeeklyPlanRowData {
  weekKey: string;
  title: string;
  startDate: string;
  endDate: string;
  dotRangeText: string;
  weekdaySpanText: string;
  daysCount: number;
  isOpening: boolean;
  byLocation: Record<string, WeeklyPlanFieldEntry[]>;
  standbyEntries: WeeklyPlanStandbyEntry[];
  onDutyEntries: WeeklyPlanDutySummaryEntry[];
  onLeaveEntries: WeeklyPlanLeaveEntry[];
  fullWeekAvailable: WeeklyPlanAvailableEntry[];
  partialWeekAvailable: WeeklyPlanAvailableEntry[];
  secondaryRoleAnkaraGroups: WeeklyPlanSecondaryRoleAnkaraGroup[];
  onDutyCount: number;
  onLeaveCount: number;
  atOfficeCount: number;
}

const addDaysUtc = (dateStr: string, offset: number): string => {
  const dt = new Date(`${dateStr}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + offset);
  return dt.toISOString().split('T')[0];
};

const diffDaysInclusive = (startStr: string, endStr: string): number => {
  const s = new Date(`${startStr}T00:00:00Z`).getTime();
  const e = new Date(`${endStr}T00:00:00Z`).getTime();
  return Math.floor((e - s) / 86400000) + 1;
};

const fmtDotDate = (dateStr: string): string => {
  const [y, m, d] = dateStr.split('-');
  return `${d}.${m}.${y}`;
};

const fmtShortDayMon = (dateStr: string): string => {
  const dt = new Date(`${dateStr}T00:00:00Z`);
  return dt.toLocaleDateString('tr-TR', { day: 'numeric', month: 'short', timeZone: 'UTC' });
};

const fmtWeekdayShort = (dateStr: string): string => {
  const dt = new Date(`${dateStr}T00:00:00Z`);
  return dt.toLocaleDateString('tr-TR', { weekday: 'short', timeZone: 'UTC' }).replace('.', '');
};

const compressDateRanges = (datesList: string[]): string => {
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

export const buildWeeklyPlanRows = ({
  allDates,
  personnel,
  locations,
  fieldLocations,
  dutyStartDayOfWeek = 4,
  secondaryRolePersonnelPool,
  currentUnit,
}: {
  allDates: string[];
  personnel: WeeklyPlanPersonInput[];
  locations: Location[];
  fieldLocations: Location[];
  dutyStartDayOfWeek?: number;
  secondaryRolePersonnelPool?: WeeklyPlanPersonInput[];
  currentUnit?: string;
}): WeeklyPlanRowData[] => {
  if (allDates.length === 0) return [];

  const orderedPersonnel = [...personnel].sort((a, b) => a.orderNo - b.orderNo);
  const sStart = allDates[0];
  const sEnd = allDates[allDates.length - 1];
  const targetWeekday = dutyStartDayOfWeek >= 0 && dutyStartDayOfWeek <= 6 ? dutyStartDayOfWeek : 4;
  const startDt = new Date(`${sStart}T00:00:00Z`);
  const offsetToWeekday = (targetWeekday - startDt.getUTCDay() + 7) % 7;
  const firstDutyWeekday = addDaysUtc(sStart, offsetToWeekday);

  interface WeekSpan {
    title: string;
    startDate: string;
    endDate: string;
    daysCount: number;
    isOpening: boolean;
  }

  const weekSpans: WeekSpan[] = [];
  if (sStart < firstDutyWeekday && firstDutyWeekday <= sEnd) {
    const openEnd = addDaysUtc(firstDutyWeekday, -1);
    weekSpans.push({
      title: 'Sezon Açılışı',
      startDate: sStart,
      endDate: openEnd,
      daysCount: diffDaysInclusive(sStart, openEnd),
      isOpening: true,
    });
  }

  let curWeekStart = firstDutyWeekday <= sEnd ? firstDutyWeekday : sStart;
  let weekCounter = 1;
  while (curWeekStart <= sEnd) {
    const candidateEnd = addDaysUtc(curWeekStart, 6);
    const curWeekEnd = candidateEnd <= sEnd ? candidateEnd : sEnd;
    weekSpans.push({
      title: `${weekCounter}. Hafta`,
      startDate: curWeekStart,
      endDate: curWeekEnd,
      daysCount: diffDaysInclusive(curWeekStart, curWeekEnd),
      isOpening: false,
    });
    weekCounter += 1;
    curWeekStart = addDaysUtc(curWeekStart, 7);
  }

  const locMap = new Map<string, Location>();
  locations.forEach(l => locMap.set(l.id, l));

  // Discover all special secondary roles across the full master pool (not just one fleet slice),
  // so unit-specific weekly sheets show Ankara presence even when covered by another fleet's personnel.
  const secondarySource =
    secondaryRolePersonnelPool && secondaryRolePersonnelPool.length > 0
      ? [...secondaryRolePersonnelPool].sort((a, b) => a.orderNo - b.orderNo)
      : orderedPersonnel;
  const secondaryRolesMap = new Map<string, WeeklyPlanPersonInput[]>();
  secondarySource.forEach(p => {
    const roleTrim = p.role.trim();
    if (!roleTrim || STANDARD_PLAIN_ROLES.has(roleTrim)) return;
    const list = secondaryRolesMap.get(roleTrim) || [];
    list.push(p);
    secondaryRolesMap.set(roleTrim, list);
  });
  const secondaryRoleEntries = Array.from(secondaryRolesMap.entries());

  // B360 pilotları aktif filo listesinde değildir; Personel (Serkan Kebapçı: 72G) ve Ekip Planlama (A. Alkan Sözen: 44G)
  // amirliklerinde boş kalan haftalık/günlük Ankara sürelerini bütçeleri dahilinde tamamlarlar.
  const b60RemainingByRole = new Map<
    string,
    Array<{ name: string; unitLabel: string; remainingDays: number }>
  >();
  if (
    secondaryRolesMap.has('Personel') ||
    secondaryRolesMap.has('Ekip Planlama') ||
    secondaryRolesMap.has('Harekat') ||
    secondaryRolesMap.has('Kalite')
  ) {
    B60_AMIRLIK_SUPPORT_PERSONNEL.forEach(def => {
      if (!secondaryRolesMap.has(def.role)) return;
      const budget = Math.max(
        0,
        Math.round((def.targetAnkaraDays * Math.max(1, allDates.length)) / 189)
      );
      const list = b60RemainingByRole.get(def.role) || [];
      list.push({ name: def.name, unitLabel: def.unitLabel, remainingDays: budget });
      b60RemainingByRole.set(def.role, list);
    });
  }

  return weekSpans.map(wk => {
    const weekDates: string[] = [];
    let dc = wk.startDate;
    while (dc <= wk.endDate) {
      weekDates.push(dc);
      dc = addDaysUtc(dc, 1);
    }

    const byLocation: Record<string, WeeklyPlanFieldEntry[]> = {};
    fieldLocations.forEach(loc => {
      const entries: WeeklyPlanFieldEntry[] = [];
      orderedPersonnel.forEach(p => {
        p.assignments.forEach(a => {
          if (a.type !== 'GOREV' || a.locationId !== loc.id) return;
          if (a.endDate < wk.startDate || a.startDate > wk.endDate) return;
          const ovStart = a.startDate > wk.startDate ? a.startDate : wk.startDate;
          const ovEnd = a.endDate < wk.endDate ? a.endDate : wk.endDate;
          const isFullWeek = ovStart === wk.startDate && ovEnd === wk.endDate;
          const tag = a.isSupportDuty ? 'Destek*' : '';
          const rangeLbl =
            ovStart === ovEnd
              ? fmtShortDayMon(ovStart)
              : `${fmtShortDayMon(ovStart)}–${fmtShortDayMon(ovEnd)}`;
          let suffix = '';
          if (!isFullWeek && tag) {
            suffix = ` (${rangeLbl} · ${tag})`;
          } else if (!isFullWeek) {
            suffix = ` (${rangeLbl})`;
          } else if (tag) {
            suffix = ` (${tag})`;
          }
          entries.push({
            orderNo: p.orderNo,
            ovStart,
            fullName: p.fullName,
            suffix,
            isSupportDuty: Boolean(a.isSupportDuty),
            text: `${p.fullName}${suffix}`,
          });
        });
      });
      entries.sort((a, b) => a.ovStart.localeCompare(b.ovStart) || a.orderNo - b.orderNo);
      byLocation[loc.id] = entries;
    });

    const standbyEntries: WeeklyPlanStandbyEntry[] = [];
    orderedPersonnel.forEach(p => {
      p.assignments.forEach(a => {
        if (a.type !== 'GOREV' || !a.locationId) return;
        const loc = locMap.get(a.locationId);
        if (!loc || !isBell429StandbyRegion(loc)) return;
        if (a.endDate < wk.startDate || a.startDate > wk.endDate) return;
        const ovStart = a.startDate > wk.startDate ? a.startDate : wk.startDate;
        const ovEnd = a.endDate < wk.endDate ? a.endDate : wk.endDate;
        const isFullWeek = ovStart === wk.startDate && ovEnd === wk.endDate;
        const abTag = loc.name.includes('1') ? 'AB1' : loc.name.includes('2') ? 'AB2' : 'AB';
        const abOrd = loc.name.includes('1') ? 1 : loc.name.includes('2') ? 2 : 3;
        const rangeLbl =
          ovStart === ovEnd
            ? fmtShortDayMon(ovStart)
            : `${fmtShortDayMon(ovStart)}–${fmtShortDayMon(ovEnd)}`;
        const dateNote = !isFullWeek ? ` (${rangeLbl})` : '';
        standbyEntries.push({
          labelOrder: abOrd,
          abTag,
          ovStart,
          fullName: p.fullName,
          dateNote,
          text: `${abTag} · ${p.fullName}${dateNote}`,
        });
      });
    });
    standbyEntries.sort(
      (a, b) => a.labelOrder - b.labelOrder || a.ovStart.localeCompare(b.ovStart)
    );

    const onDutyEntries: WeeklyPlanDutySummaryEntry[] = [];
    const onDutyPersonIds = new Set<string>();
    const onLeaveEntries: WeeklyPlanLeaveEntry[] = [];
    const onLeavePersonIds = new Set<string>();
    const atOfficePersonIds = new Set<string>();

    const fullWeekAvailable: WeeklyPlanAvailableEntry[] = [];
    const partialWeekAvailable: WeeklyPlanAvailableEntry[] = [];

    orderedPersonnel.forEach(p => {
      const secondaryRole =
        !STANDARD_PLAIN_ROLES.has(p.role) && p.role.trim() !== '' ? p.role : null;
      const nameWithRole = secondaryRole ? `${p.fullName} (${secondaryRole})` : p.fullName;

      // On-duty summary for the week (field + standby)
      p.assignments.forEach(a => {
        if (a.type !== 'GOREV' || !a.locationId) return;
        if (a.endDate < wk.startDate || a.startDate > wk.endDate) return;
        const loc = locMap.get(a.locationId);
        const locationName = loc?.name || a.locationId;
        const isStandby = loc ? isBell429StandbyRegion(loc) : false;
        const ovStart = a.startDate > wk.startDate ? a.startDate : wk.startDate;
        const ovEnd = a.endDate < wk.endDate ? a.endDate : wk.endDate;
        const daysCount = diffDaysInclusive(ovStart, ovEnd);
        const isFullWeek = ovStart === wk.startDate && ovEnd === wk.endDate;
        const rangeText =
          ovStart === ovEnd
            ? fmtShortDayMon(ovStart)
            : `${fmtShortDayMon(ovStart)}–${fmtShortDayMon(ovEnd)}`;
        const flags: string[] = [];
        if (!isFullWeek) flags.push(rangeText);
        if (a.isSupportDuty) flags.push('Destek');
        if (a.isFixed) flags.push('Sabit');
        const extra = flags.length > 0 ? ` (${flags.join(' · ')})` : '';
        onDutyPersonIds.add(p.id);
        onDutyEntries.push({
          fullName: p.fullName,
          locationName,
          rangeText,
          daysCount,
          isStandby,
          isSupportDuty: Boolean(a.isSupportDuty),
          isFixed: Boolean(a.isFixed),
          text: `${p.fullName} · ${locationName}${extra}`,
        });
      });

      const freeDays: string[] = [];
      const fmiDaysInWeek: string[] = [];
      weekDates.forEach(dStr => {
        const occ = p.assignments.find(a => a.startDate <= dStr && a.endDate >= dStr);
        if (!occ) {
          freeDays.push(dStr);
        } else if (occ.type === 'FMI') {
          fmiDaysInWeek.push(dStr);
        }
      });

      if (fmiDaysInWeek.length > 0) {
        onLeavePersonIds.add(p.id);
        const leaveRangeText = compressDateRanges(fmiDaysInWeek);
        const isFullLeave = fmiDaysInWeek.length === weekDates.length;
        onLeaveEntries.push({
          fullName: p.fullName,
          secondaryRole,
          rangeText: leaveRangeText,
          daysCount: fmiDaysInWeek.length,
          text: isFullLeave
            ? `${nameWithRole} (Tam Hafta · ${fmiDaysInWeek.length}G)`
            : `${nameWithRole} [${leaveRangeText} · ${fmiDaysInWeek.length}G]`,
        });
      }

      if (freeDays.length === weekDates.length) {
        atOfficePersonIds.add(p.id);
        fullWeekAvailable.push({
          fullName: p.fullName,
          secondaryRole,
          isFullWeek: true,
          hasFmiInWeek: false,
          text: nameWithRole,
        });
      } else if (freeDays.length > 0) {
        atOfficePersonIds.add(p.id);
        const rangeText = compressDateRanges(freeDays);
        const reasonTag = fmiDaysInWeek.length > 0 ? ' · FMI dışı' : '';
        partialWeekAvailable.push({
          fullName: p.fullName,
          secondaryRole,
          isFullWeek: false,
          rangeText,
          hasFmiInWeek: fmiDaysInWeek.length > 0,
          text: `• ${nameWithRole} [${rangeText}${reasonTag}]`,
        });
      }
    });

    onDutyEntries.sort(
      (a, b) =>
        Number(a.isStandby) - Number(b.isStandby) ||
        a.locationName.localeCompare(b.locationName, 'tr') ||
        a.fullName.localeCompare(b.fullName, 'tr')
    );

    const secondaryRoleAnkaraGroups: WeeklyPlanSecondaryRoleAnkaraGroup[] =
      secondaryRoleEntries.map(([roleName, rolePeople]) => {
        const members: WeeklyPlanSecondaryRoleAnkaraMember[] = [];
        const coveredDays = new Set<string>();

        const sortedRolePeople = currentUnit
          ? [...rolePeople].sort((a, b) => {
              const aOwn = a.unitLabel === currentUnit ? 0 : 1;
              const bOwn = b.unitLabel === currentUnit ? 0 : 1;
              if (aOwn !== bOwn) return aOwn - bOwn;
              return a.orderNo - b.orderNo;
            })
          : rolePeople;

        sortedRolePeople.forEach(p => {
          const ankDays: string[] = [];
          let hasStandby = false;
          weekDates.forEach(dStr => {
            const occ = p.assignments.find(a => a.startDate <= dStr && a.endDate >= dStr);
            if (!occ) {
              ankDays.push(dStr);
              coveredDays.add(dStr);
            } else if (occ.type === 'GOREV' && occ.locationId) {
              const loc = locMap.get(occ.locationId) || { id: occ.locationId };
              if (isBell429StandbyRegion(loc)) {
                ankDays.push(dStr);
                coveredDays.add(dStr);
                hasStandby = true;
              }
            }
          });

          if (ankDays.length > 0) {
            const isFullWeek = ankDays.length === weekDates.length;
            const rangeText = compressDateRanges(ankDays);
            const isCrossUnit = Boolean(
              currentUnit && p.unitLabel && p.unitLabel !== currentUnit
            );
            const displayName = isCrossUnit
              ? `${p.fullName} (${p.unitLabel} Personeli)`
              : p.fullName;
            const sbTag = hasStandby ? ' · Bekleme' : '';
            members.push({
              fullName: p.fullName,
              unitLabel: p.unitLabel,
              isCrossUnit,
              displayName,
              isFullWeek,
              rangeText,
              hasStandby,
              text: isFullWeek
                ? `${displayName}${hasStandby ? ' (Bekleme)' : ''}`
                : `${displayName} [${rangeText}${sbTag}]`,
            });
          }
        });

        // B360 amirlik desteği (Personel: Serkan Kebapçı, Ekip Planlama: A. Alkan Sözen)
        const b60Pool = b60RemainingByRole.get(roleName);
        if (b60Pool && b60Pool.length > 0) {
          const uncoveredInWeek = weekDates.filter(d => !coveredDays.has(d));
          if (uncoveredInWeek.length > 0) {
            let cursor = 0;
            b60Pool.forEach(b60 => {
              if (b60.remainingDays <= 0 || cursor >= uncoveredInWeek.length) return;
              const slice = uncoveredInWeek.slice(cursor, cursor + b60.remainingDays);
              if (slice.length === 0) return;
              cursor += slice.length;
              b60.remainingDays -= slice.length;
              slice.forEach(d => coveredDays.add(d));
              const isFullWeek = slice.length === weekDates.length;
              const rangeText = compressDateRanges(slice);
              const displayName = `${b60.name} (${b60.unitLabel})`;
              members.push({
                fullName: b60.name,
                unitLabel: b60.unitLabel,
                isB60Support: true,
                displayName,
                isFullWeek,
                rangeText,
                hasStandby: false,
                text: isFullWeek ? displayName : `${displayName} [${rangeText}]`,
              });
            });
          }
        }

        const missingDaysCount = Math.max(0, weekDates.length - coveredDays.size);
        return {
          role: roleName,
          totalInRole: rolePeople.length,
          presentCount: members.length,
          missingDaysCount,
          members,
        };
      });

    return {
      weekKey: `${wk.startDate}_${wk.endDate}`,
      title: wk.title,
      startDate: wk.startDate,
      endDate: wk.endDate,
      dotRangeText: `${fmtDotDate(wk.startDate)} - ${fmtDotDate(wk.endDate)}`,
      weekdaySpanText: `${fmtWeekdayShort(wk.startDate)}–${fmtWeekdayShort(wk.endDate)} · ${wk.daysCount} Gün`,
      daysCount: wk.daysCount,
      isOpening: wk.isOpening,
      byLocation,
      standbyEntries,
      onDutyEntries,
      onLeaveEntries,
      fullWeekAvailable,
      partialWeekAvailable,
      secondaryRoleAnkaraGroups,
      onDutyCount: onDutyPersonIds.size,
      onLeaveCount: onLeavePersonIds.size,
      atOfficeCount: atOfficePersonIds.size,
    };
  });
};
