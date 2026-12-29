import {
  DepartmentType,
  FleetDepartment,
  Location,
  Personnel,
  PersonnelType,
  PlanningConditions,
  RosterAssignment,
} from '../types';
import {
  DEFAULT_SEASON_DATES,
  STANDARD_PLAIN_ROLES,
  TECH_MAINTENANCE_ROLES,
  getB60AmirlikSupportEntries,
  getLocationDailyCountForDate,
  getLocationMaxDailyCount,
  getPersonExcuses,
  getTasraStandbyTargetDays,
  isBell429HealthPairPerson,
  isBell429StandbyRegion,
  isBirimAmiriOrSecondary,
  isDaireBaskanYardimcisi,
  isPersonnelTasra,
  normalizeBell429Pilot,
  resolveLocationFleetUnit,
  resolvePersonnelUnit,
} from '../constants/planningConfig';
import { calculateTargetStats } from '../constants/rosterMath';
import { estimateApproxMasterPoolBreakdown } from '../utils/approxTargetEstimator';

export interface RosterGenerationProgress {
  percent: number;
  stage: string;
}

type SlotCategory = 'EXP' | 'NEW' | 'MIXED';
type OccupancyKind = 'GOREV' | 'STANDBY_ANKARA' | 'FMI';
type AllowedPool = 'ALL' | 'ANKARA_ONLY';

interface PendingShiftBlock {
  locationId: string;
  locationName: string;
  locationOrder: number;
  fleetUnit?: FleetDepartment;
  category: SlotCategory;
  blockStart: string;
  blockEnd: string;
  isFirstWave: boolean;
  isAnkaraStandby: boolean;
  isSupportDuty?: boolean;
  allowedPool: AllowedPool;
}

const parseDateUTC = (dateStr: string): Date => new Date(`${dateStr}T00:00:00Z`);

const formatDateUTC = (date: Date): string => date.toISOString().split('T')[0];

const addDays = (dateStr: string, days: number): string => {
  const d = parseDateUTC(dateStr);
  d.setUTCDate(d.getUTCDate() + days);
  return formatDateUTC(d);
};

const minDateStr = (a: string, b: string): string => (a <= b ? a : b);
const maxDateStr = (a: string, b: string): string => (a >= b ? a : b);

const diffDaysInclusive = (start: string, end: string): number => {
  if (end < start) return 0;
  const s = parseDateUTC(start).getTime();
  const e = parseDateUTC(end).getTime();
  return Math.floor((e - s) / (1000 * 60 * 60 * 24)) + 1;
};

const dateRange = (start: string, end: string): string[] => {
  if (end < start) return [];
  const dates: string[] = [];
  const cur = parseDateUTC(start);
  const limit = parseDateUTC(end);
  while (cur <= limit && dates.length < 750) {
    dates.push(formatDateUTC(cur));
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return dates;
};

const getFirstWeekdayOnOrAfter = (
  startDateStr: string,
  endDateStr: string,
  targetWeekday: number
): string => {
  const safeWeekday = targetWeekday >= 0 && targetWeekday <= 6 ? targetWeekday : 1;
  const d = parseDateUTC(startDateStr);
  const day = d.getUTCDay();
  const offset = (safeWeekday - day + 7) % 7;
  d.setUTCDate(d.getUTCDate() + offset);
  const firstMatch = formatDateUTC(d);
  return firstMatch <= endDateStr ? firstMatch : startDateStr;
};

const isStandardOneToOnePerson = (p: Personnel): boolean =>
  Math.abs((Number(p.workloadFactor) || 0) - 1.0) < 0.001 &&
  Math.abs((Number(p.ankaraFactor) || 0) - 1.0) < 0.001;

const isSecondaryRolePerson = (p: Personnel): boolean =>
  p.role !== 'Öğrenci Pilot' &&
  (!STANDARD_PLAIN_ROLES.has(p.role) || (Number(p.workloadFactor) || 1.0) < 1.0);

const matchKosul2LocationForPerson = (
  person: Personnel,
  activeLocations: Location[]
): Location | null => {
  const upper = person.name.toLocaleUpperCase('tr');
  const normLoc = (name: string) =>
    name.toLocaleUpperCase('tr').replace(/[\s_-]+/g, '');

  if (
    upper.includes('MUĞLA-ULA') ||
    upper.includes('MUGLA-ULA') ||
    upper.includes('MUĞLA - ULA') ||
    upper.includes('(ULA)')
  ) {
    return (
      activeLocations.find(
        l =>
          l.id === 'reg-bell429-mugla-ula' ||
          l.id === 'reg-mugla-ula' ||
          (resolveLocationFleetUnit(l) === 'Bell-429' &&
            (normLoc(l.name).includes('MUGLAULA') || normLoc(l.name).includes('MUĞLAULA')))
      ) || null
    );
  }

  if (upper.includes('(İZMİR)') || upper.includes('(IZMIR)')) {
    return (
      activeLocations.find(
        l =>
          l.id === 'reg-bell429-izmir' ||
          l.id === 'reg-izmir' ||
          (resolveLocationFleetUnit(l) === 'Bell-429' &&
            (normLoc(l.name).includes('İZMİR') || normLoc(l.name).includes('IZMIR')))
      ) || null
    );
  }

  if (upper.includes('(ANTALYA)')) {
    return (
      activeLocations.find(
        l =>
          l.id === 'reg-bell429-antalya' ||
          (resolveLocationFleetUnit(l) === 'Bell-429' && normLoc(l.name).includes('ANTALYA'))
      ) ||
      activeLocations.find(
        l => l.id === 'reg-antalya' || normLoc(l.name).includes('ANTALYA')
      ) ||
      null
    );
  }

  return null;
};

const isBell429RegionalBaseName = (person: Personnel): boolean => {
  const upper = person.name.toLocaleUpperCase('tr');
  return (
    upper.includes('MUĞLA-ULA') ||
    upper.includes('MUGLA-ULA') ||
    upper.includes('MUĞLA - ULA') ||
    upper.includes('(ULA)') ||
    upper.includes('(İZMİR)') ||
    upper.includes('(IZMIR)') ||
    upper.includes('(ANTALYA)')
  );
};

const yieldToUI = (ms = 35): Promise<void> =>
  new Promise(resolve => {
    setTimeout(resolve, ms);
  });

export const generateClosedLoopRoster = async (
  department: DepartmentType,
  personnelType: PersonnelType,
  rawPersonnel: Personnel[],
  locations: Location[],
  conditions: PlanningConditions,
  onProgress?: (progress: RosterGenerationProgress) => void
): Promise<RosterAssignment[]> => {
  const personnel = rawPersonnel.map(p => {
    const normalized = normalizeBell429Pilot(p, personnelType, department);
    if (isDaireBaskanYardimcisi(normalized)) {
      const hasCustomWorkload =
        typeof normalized.workloadFactor === 'number' && !isNaN(normalized.workloadFactor);
      const hasCustomAnkara =
        typeof normalized.ankaraFactor === 'number' && !isNaN(normalized.ankaraFactor);
      const safeWorkload = hasCustomWorkload ? Math.max(0, Number(normalized.workloadFactor)) : 0.5;
      const safeAnkara = hasCustomAnkara
        ? Math.max(0, Number(normalized.ankaraFactor))
        : Number(Math.max(0, 2.0 - safeWorkload).toFixed(1));
      return {
        ...normalized,
        isDaireBaskanYrd: true,
        workloadFactor: safeWorkload,
        ankaraFactor: safeAnkara,
      };
    }
    return normalized;
  });
  if (personnel.length === 0) {
    throw new Error('Planlama oluşturmak için en az 1 personel bulunmalıdır.');
  }
  if (locations.length === 0) {
    throw new Error('Planlama oluşturmak için en az 1 görev bölgesi seçilmelidir.');
  }
  const seasonStart = conditions.startDate && conditions.startDate.trim() !== '' ? conditions.startDate : DEFAULT_SEASON_DATES.startDate;
  const seasonEnd = conditions.endDate && conditions.endDate.trim() !== '' ? conditions.endDate : DEFAULT_SEASON_DATES.endDate;
  if (seasonEnd < seasonStart) {
    throw new Error('Sezon bitiş tarihi başlangıç tarihinden küçük olamaz.');
  }

  onProgress?.({ percent: 15, stage: 'Kadro, katsayılar ve alt koşullar doğrulanıyor...' });
  await yieldToUI(35);

  const dutyStartDayOfWeek =
    typeof conditions.dutyStartDayOfWeek === 'number' ? conditions.dutyStartDayOfWeek : 1;
  const firstDutyStart = getFirstWeekdayOnOrAfter(seasonStart, seasonEnd, dutyStartDayOfWeek);
  const rotationDays = Math.max(3, conditions.rotationDays || 14);
  const halfRotationDays = Math.max(3, Math.floor(rotationDays / 2));
  const fmiDays = Math.max(0, conditions.fmiDays ?? 5);
  const requireAnkaraAfterFmi = Boolean(conditions.requireAnkaraAfterFmi);
  const minAnkaraDaysAfterFmi = requireAnkaraAfterFmi
    ? Math.max(1, conditions.minAnkaraDaysAfterFmi || 1)
    : 0;
  const equalizeStandard = conditions.equalizeStandardPersonnel !== false;
  const enforceSecondaryAnkara = conditions.requireSecondaryRoleAnkaraPresence !== false;
  const enforceMaintAnkara = conditions.requireTechMaintenanceAnkaraRotation !== false;
  const enforceAmirlikNorm = conditions.enforceAmirlikAnkaraNorm !== false;
  const enforceDbyNoOverlap = conditions.enforceDbyNoOverlap !== false;
  const enforceBell429HealthNoOverlap =
    conditions.enforceBell429HealthNoOverlap !== false &&
    (department === 'Bell-429' || department === 'TÜMÜ');
  const enforceTasra28DayStandby = conditions.enforceTasra28DayStandby !== false;
  const hasBell429Context = department === 'Bell-429' || department === 'TÜMÜ';
  const isBell429Kosul2 =
    hasBell429Context &&
    conditions.bell429PilotConditionMode === 'KOSUL_2';
  const useTechSupport4DayFmi =
    hasBell429Context &&
    personnelType === 'Uçuş Teknisyeni' &&
    conditions.bell429TechSupport4DayFmi !== false;
  const supportsNewSplit = department === 'AT-802' || department === 'TÜMÜ';

  const effectiveLocations =
    personnelType === 'Uçuş Teknisyeni' && !supportsNewSplit
      ? locations.map(l => ({ ...l, requiredNew: 0 }))
      : locations;

  const stats = calculateTargetStats(personnel, effectiveLocations, seasonStart, seasonEnd, conditions);
  const approxTargets = estimateApproxMasterPoolBreakdown({
    personnel,
    locations: effectiveLocations,
    department,
    personnelType,
    conditions,
  });
  const proportionalFieldTargetById = new Map<string, number>();
  for (const p of personnel) {
    const est = approxTargets.byPersonId[p.id];
    if (est) {
      proportionalFieldTargetById.set(p.id, est.dutyDays);
    }
  }
  const standbyLocationIds = new Set(
    locations.filter(isBell429StandbyRegion).map(l => l.id)
  );

  // Per-person calendar occupancy & mandatory post-FMI Ankara reserve sets
  const occupancy = new Map<string, Map<string, OccupancyKind>>();
  const ankaraReserve = new Map<string, Set<string>>();
  const supportMondayReserve = new Map<string, Set<string>>();
  const assignedFieldDays = new Map<string, number>();
  const assignedFieldPeriods = new Map<string, number>();
  const assignedStandbyDays = new Map<string, number>();
  const assignedSupportDays = new Map<string, number>();
  const lastDutyEndByPerson = new Map<string, string>();
  const lastStandbyEndByPerson = new Map<string, string>();
  const lastLocationByPerson = new Map<string, string>();
  const locationVisits = new Map<string, Map<string, number>>();
  const activeFieldLocIds = locations
    .filter(l => !isBell429StandbyRegion(l))
    .map(l => l.id);
  const personById = new Map<string, Personnel>();

  personnel.forEach(p => {
    personById.set(p.id, p);
    occupancy.set(p.id, new Map<string, OccupancyKind>());
    ankaraReserve.set(p.id, new Set<string>());
    supportMondayReserve.set(p.id, new Set<string>());
    assignedFieldDays.set(p.id, 0);
    assignedFieldPeriods.set(p.id, 0);
    assignedStandbyDays.set(p.id, 0);
    assignedSupportDays.set(p.id, 0);
    locationVisits.set(p.id, new Map<string, number>());
  });

  const getPersonTasraStandbyTarget = (personId: string): number =>
    getTasraStandbyTargetDays(personById.get(personId));

  // Secondary role & technician maintenance Ankara-presence groups
  const secondaryRoleGroup = personnel.filter(isSecondaryRolePerson);
  const secondaryRoleIdSet = new Set(secondaryRoleGroup.map(p => p.id));

  const maintGroup =
    personnelType === 'Uçuş Teknisyeni'
      ? personnel.filter(p => TECH_MAINTENANCE_ROLES.has(p.role))
      : [];
  const maintGroupIdSet = new Set(maintGroup.map(p => p.id));

  const studentPilots =
    personnelType === 'Pilot'
      ? personnel.filter(p => p.role === 'Öğrenci Pilot')
      : [];
  const studentPilotIdSet = new Set(studentPilots.map(p => p.id));

  // Per-secondary-role groups (e.g. Harekat ve Kalite, Müdür, Başpilot, Daire Başkan Yardımcısı, Tip Şefi, etc.)
  // Whenever a secondary role has 2 or more members, at least 1 member of THAT EXACT role must stay in Ankara every day.
  const secondaryMembersByRole = new Map<string, Personnel[]>();
  for (const p of personnel) {
    if (studentPilotIdSet.has(p.id)) continue;
    const roleKey = (p.role || '').trim();
    if (!roleKey || STANDARD_PLAIN_ROLES.has(roleKey)) continue;
    const list = secondaryMembersByRole.get(roleKey) || [];
    list.push(p);
    secondaryMembersByRole.set(roleKey, list);
  }

  // Birim Amirlikleri grupları (Harekat, Personel, Kalite, Ekip Planlama)
  const amirlikMembersByKey = new Map<string, Personnel[]>();
  for (const p of personnel) {
    if (!p.amirlik) continue;
    const list = amirlikMembersByKey.get(p.amirlik) || [];
    list.push(p);
    amirlikMembersByKey.set(p.amirlik, list);
  }

  // B360 Pilotları İkincil Amirlik Desteği (Serkan Kebapçı: Personel 72G, A. Alkan Sözen: Ekip Planlama 44G)
  const allSeasonDatesForAmirlik = dateRange(seasonStart, seasonEnd);
  const b60SupportEntries = getB60AmirlikSupportEntries(
    personnel,
    personnelType,
    allSeasonDatesForAmirlik.length
  );
  const b60BudgetByAmirlik = new Map<string, number>();
  const b60BudgetByRole = new Map<string, number>();
  for (const item of b60SupportEntries) {
    b60BudgetByAmirlik.set(
      item.def.amirlik,
      (b60BudgetByAmirlik.get(item.def.amirlik) || 0) + item.budgetDays
    );
    b60BudgetByRole.set(
      item.def.role,
      (b60BudgetByRole.get(item.def.role) || 0) + item.budgetDays
    );
  }

  // Daire Başkan Yardımcıları (0.5 katsayı, aynı anda görevde olamaz)
  const dbyIdSet = new Set(personnel.filter(isDaireBaskanYardimcisi).map(p => p.id));

  // Bell-429 sağlık kısıtı çifti (Bora Koç ve Sabri Aksoy 429'da aynı anda saha görevi / aynı nöbet yapamaz)
  const healthPairIdSet = new Set(
    personnel
      .filter(
        p =>
          isBell429HealthPairPerson(p) &&
          (department === 'Bell-429' || resolvePersonnelUnit(p) === 'Bell-429')
      )
      .map(p => p.id)
  );

  // Taşra personeli (6 ayda toplam 28 gün Ankara bekleme, max 7 gün, ardışık olmayan)
  const tasraIdSet = new Set(
    personnel.filter(p => isPersonnelTasra(p)).map(p => p.id)
  );

  // Pilot Mazeret Tarihleri (kesin kısıt: mazeret günlerinde görev/bekleme verilmez, Ankara'da kalır)
  const excuseDatesByPerson = new Map<string, Set<string>>();
  for (const p of personnel) {
    const excList = getPersonExcuses(p);
    if (excList.length > 0) {
      excuseDatesByPerson.set(p.id, new Set(excList.map(e => e.date)));
    }
  }

  // Valid Bell-429 Ankara 1/2 Bekleme standby team (only filter if matching IDs exist in current personnel)
  const rawStandbyIds = conditions.bell429StandbyPersonnelIds || [];
  const validStandbyIdSet = new Set(
    rawStandbyIds.filter(id => personById.has(id))
  );

  // Valid custom Ankara pair rules ("İki kişiden biri Ankara'da olsun")
  const validAnkaraPairRules = (conditions.ankaraPairRules || []).filter(
    r =>
      r.personAId &&
      r.personBId &&
      r.personAId !== r.personBId &&
      personById.has(r.personAId) &&
      personById.has(r.personBId)
  );
  const ankaraPartnersByPersonId = new Map<string, string[]>();
  for (const rule of validAnkaraPairRules) {
    const listA = ankaraPartnersByPersonId.get(rule.personAId) || [];
    if (!listA.includes(rule.personBId)) listA.push(rule.personBId);
    ankaraPartnersByPersonId.set(rule.personAId, listA);

    const listB = ankaraPartnersByPersonId.get(rule.personBId) || [];
    if (!listB.includes(rule.personAId)) listB.push(rule.personAId);
    ankaraPartnersByPersonId.set(rule.personBId, listB);
  }

  const firstWeekEnd = minDateStr(addDays(firstDutyStart, 6), seasonEnd);
  const violatesDbyFirstWeek = (personId: string, dutyStart: string): boolean =>
    dbyIdSet.has(personId) && dutyStart <= firstWeekEnd;

  // Koşul 2 Regional Base Personnel (Bell-429)
  const kosul2PilotsByLocId = new Map<string, Personnel[]>();
  const kosul2RegionalPilotIds = new Set<string>();
  const homeLocIdByRegionalId = new Map<string, string>();
  const tasraMesaiReserveByPerson = new Map<string, Set<string>>();
  const tasraOffReserveByPerson = new Map<string, Set<string>>();
  const tasraCityBaseWeek0ByLocId = new Map<string, number>();
  const assignTasraOffWeeksForCity = (
    locId: string,
    locPilots: Personnel[],
    shortOpenerId?: string
  ) => {
    if (personnelType !== 'Pilot' || locPilots.length === 0) return;
    const totalDutySpanDays = diffDaysInclusive(firstDutyStart, seasonEnd);
    const totalWeeks = Math.floor(totalDutySpanDays / 7);
    const baseW0 = tasraCityBaseWeek0ByLocId.get(locId) ?? 3;
    const matchedLocObj = locations.find(l => l.id === locId);
    const locSlots = matchedLocObj
      ? (matchedLocObj.requiredMixed || 0) > 0
        ? matchedLocObj.requiredMixed!
        : Math.max(0, (matchedLocObj.requiredExperienced || 0) + (matchedLocObj.requiredNew || 0))
      : 2;
    const useStaggeredAlt = Boolean(conditions.staggeredStart) && locSlots >= 2;
    // Lockstep anti-phase schedule: [D D F A] shifted by 2 weeks between 14G and 7G openers
    // guarantees at least 1 local Taşra pilot is on home duty in EVERY week of the season.
    locPilots.forEach((p, idxInCity) => {
      const isShortOpener = shortOpenerId ? p.id === shortOpenerId : idxInCity % 2 === 1;
      let chosenOffWeeks: number[] = [];
      if (totalWeeks >= 24) {
        // City-staggered 7-week cycle patterns across 27 weeks:
        // Disjoint between 14G and 7G openers in the same city, zero FMI collisions,
        // non-adjacent (>=6 weeks apart), and at most 2 Taşra pilots off in any week.
        const citySlot = baseW0 % 3;
        if (citySlot === 0) {
          chosenOffWeeks = useStaggeredAlt && isShortOpener ? [5, 9, 16, 20] : [3, 7, 11, 18];
        } else if (citySlot === 1) {
          chosenOffWeeks = useStaggeredAlt && isShortOpener ? [5, 12, 19, 23] : [3, 10, 14, 21];
        } else {
          chosenOffWeeks = useStaggeredAlt && isShortOpener ? [8, 15, 22, 26] : [6, 13, 17, 24];
        }
        chosenOffWeeks = chosenOffWeeks.filter(w => w >= 2 && w < totalWeeks);
      } else if (totalWeeks >= 18) {
        const effW0 = Math.max(3, Math.min(baseW0, Math.floor((totalWeeks - 15) / 3) * 3 || 3));
        const startW = useStaggeredAlt && isShortOpener ? effW0 + 2 : effW0;
        for (let j = 0; j < 4; j++) {
          const w = startW + j * 4;
          if (w >= 2 && w < totalWeeks) chosenOffWeeks.push(w);
        }
      } else if (totalWeeks >= 12) {
        const w1 = Math.max(3, Math.floor(totalWeeks * 0.25));
        const w2 = Math.min(totalWeeks - 2, w1 + 4);
        chosenOffWeeks = useStaggeredAlt && isShortOpener ? [w1 + 2, Math.min(totalWeeks - 1, w2 + 2)] : [w1, w2];
      } else if (totalWeeks >= 6) {
        const baseShort = Math.min(totalWeeks - 2, Math.floor(totalWeeks / 2));
        chosenOffWeeks = [useStaggeredAlt && isShortOpener ? baseShort + 1 : baseShort];
      }

      const targetOffWeeks = Math.max(0, Math.round(getTasraStandbyTargetDays(p) / 7));
      if (targetOffWeeks === 0) {
        chosenOffWeeks = [];
      } else if (totalWeeks >= 24 && targetOffWeeks === 3 && useStaggeredAlt) {
        const citySlot = baseW0 % 3;
        if (citySlot === 0) {
          chosenOffWeeks = isShortOpener ? [5, 9, 13] : [3, 7, 11];
        } else if (citySlot === 1) {
          chosenOffWeeks = isShortOpener ? [5, 12, 19] : [3, 10, 17];
        } else {
          chosenOffWeeks = isShortOpener ? [8, 15, 22] : [6, 13, 20];
        }
        chosenOffWeeks = chosenOffWeeks.filter(w => w >= 2 && w < totalWeeks);
      } else if (chosenOffWeeks.length > targetOffWeeks) {
        chosenOffWeeks = chosenOffWeeks.slice(0, targetOffWeeks);
      } else if (chosenOffWeeks.length < targetOffWeeks && totalWeeks >= 6) {
        const used = new Set(chosenOffWeeks);
        const candidates: number[] = [];
        for (let w = 2; w < totalWeeks; w++) candidates.push(w);
        while (chosenOffWeeks.length < targetOffWeeks) {
          const next = candidates.find(
            w => !used.has(w) && chosenOffWeeks.every(ow => Math.abs(ow - w) >= 2)
          );
          if (next === undefined) break;
          chosenOffWeeks.push(next);
          used.add(next);
        }
        chosenOffWeeks.sort((a, b) => a - b);
      }

      const offSet = new Set<string>();
      for (const w of chosenOffWeeks) {
        if (w < 0 || w >= totalWeeks) continue;
        const wStart = addDays(firstDutyStart, w * 7);
        const wEnd = minDateStr(addDays(wStart, 6), seasonEnd);
        for (const day of dateRange(wStart, wEnd)) {
          offSet.add(day);
        }
      }
      if (offSet.size > 0) {
        tasraOffReserveByPerson.set(p.id, offSet);
      } else {
        tasraOffReserveByPerson.delete(p.id);
      }
    });
  };
  let tasraLockstepSyncedAfterWeek1 = false;

  if (isBell429Kosul2) {
    const sorted = [...personnel].sort((a, b) => a.orderNo - b.orderNo);
    for (const p of sorted) {
      const matchedLoc = matchKosul2LocationForPerson(p, locations);
      if (matchedLoc && !isBell429StandbyRegion(matchedLoc)) {
        const list = kosul2PilotsByLocId.get(matchedLoc.id) || [];
        list.push(p);
        kosul2PilotsByLocId.set(matchedLoc.id, list);
        kosul2RegionalPilotIds.add(p.id);
        homeLocIdByRegionalId.set(p.id, matchedLoc.id);
      } else if (isBell429RegionalBaseName(p)) {
        kosul2RegionalPilotIds.add(p.id);
      }
    }

    if (personnelType === 'Pilot') {
      const staggeredBaseWeeks = [0, 1, 2];
      let cityIdx = 0;
      kosul2PilotsByLocId.forEach((locPilots, locId) => {
        tasraCityBaseWeek0ByLocId.set(locId, staggeredBaseWeeks[cityIdx % staggeredBaseWeeks.length]);
        assignTasraOffWeeksForCity(locId, locPilots);
        cityIdx += 1;
      });
    }
  }

  const assignments: RosterAssignment[] = [];

  onProgress?.({ percent: 38, stage: 'Bölge hatları, bekleme görevleri ve başlangıç turları hazırlanıyor...' });
  await yieldToUI(40);

  const markRange = (personId: string, start: string, end: string, kind: OccupancyKind) => {
    const map = occupancy.get(personId);
    if (!map) return;
    for (const day of dateRange(start, end)) {
      map.set(day, kind);
    }
  };

  const getSupportMondayReserveEnd = (afterFmiStart: string): string => {
    const weekday = parseDateUTC(afterFmiStart).getUTCDay();
    const daysToMonday = (1 - weekday + 7) % 7;
    const mondayDate = addDays(afterFmiStart, daysToMonday);
    const minEnd =
      requireAnkaraAfterFmi && minAnkaraDaysAfterFmi > 0
        ? addDays(afterFmiStart, minAnkaraDaysAfterFmi - 1)
        : afterFmiStart;
    return maxDateStr(mondayDate, minEnd);
  };

  const markAnkaraReserveAfterDuty = (
    personId: string,
    dutyEnd: string,
    customFmiDays = fmiDays,
    joinMondayAfterFmi = false
  ) => {
    if (
      (!joinMondayAfterFmi && (!requireAnkaraAfterFmi || minAnkaraDaysAfterFmi <= 0)) ||
      dutyEnd >= seasonEnd
    ) {
      return;
    }
    const reserve = joinMondayAfterFmi
      ? supportMondayReserve.get(personId)
      : ankaraReserve.get(personId);
    if (!reserve) return;
    const ankaraStart = addDays(dutyEnd, customFmiDays + 1);
    if (ankaraStart > seasonEnd) return;
    const rawEnd = joinMondayAfterFmi
      ? getSupportMondayReserveEnd(ankaraStart)
      : addDays(ankaraStart, minAnkaraDaysAfterFmi - 1);
    const ankaraEnd = minDateStr(rawEnd, seasonEnd);
    for (const day of dateRange(ankaraStart, ankaraEnd)) {
      reserve.add(day);
    }
  };

  const placeFmiAfterDuty = (personId: string, dutyEnd: string, customFmiDays = fmiDays) => {
    if (customFmiDays <= 0 || dutyEnd >= seasonEnd) return;
    const fmiStart = addDays(dutyEnd, 1);
    const fmiMaxEnd = minDateStr(addDays(dutyEnd, customFmiDays), seasonEnd);
    const personMap = occupancy.get(personId);
    if (!personMap) return;

    let segStart: string | null = null;
    let prevDay = '';

    for (const day of dateRange(fmiStart, fmiMaxEnd)) {
      if (!personMap.has(day)) {
        personMap.set(day, 'FMI');
        if (!segStart) segStart = day;
        prevDay = day;
      } else if (segStart) {
        assignments.push({
          id: crypto.randomUUID(),
          personnelId: personId,
          startDate: segStart,
          endDate: prevDay,
          type: 'FMI',
          note: 'Görev Sonrası FMI Dinlenme',
        });
        segStart = null;
      }
    }
    if (segStart) {
      assignments.push({
        id: crypto.randomUUID(),
        personnelId: personId,
        startDate: segStart,
        endDate: prevDay,
        type: 'FMI',
        note: 'Görev Sonrası FMI Dinlenme',
      });
    }
  };

  // 1B. Apply Manual Fixed Assignments (user-locked date & location) before generating remaining shift blocks
  const locById = new Map<string, Location>();
  locations.forEach(l => locById.set(l.id, l));
  const fixedCoverageByLocByDay = new Map<string, Map<string, number>>();
  const addFixedCoverage = (locId: string, start: string, end: string) => {
    let dayMap = fixedCoverageByLocByDay.get(locId);
    if (!dayMap) {
      dayMap = new Map<string, number>();
      fixedCoverageByLocByDay.set(locId, dayMap);
    }
    for (const d of dateRange(start, end)) {
      dayMap.set(d, (dayMap.get(d) || 0) + 1);
    }
  };
  const getFixedCoverage = (locId: string, day: string): number =>
    fixedCoverageByLocByDay.get(locId)?.get(day) || 0;

  const manualFixedRules = [...(conditions.fixedAssignments || [])]
    .filter(r => r && r.personnelId && r.locationId && r.startDate && r.endDate)
    .sort((a, b) => a.startDate.localeCompare(b.startDate));

  for (const rule of manualFixedRules) {
    const person = personById.get(rule.personnelId);
    const loc = locById.get(rule.locationId);
    if (!person || !loc) continue;
    const clampedStart = maxDateStr(rule.startDate, seasonStart);
    const clampedEnd = minDateStr(rule.endDate, seasonEnd);
    if (clampedEnd < clampedStart) continue;

    const pMap = occupancy.get(person.id);
    if (!pMap) continue;
    const isStandby = isBell429StandbyRegion(loc);
    const kind: OccupancyKind = isStandby ? 'STANDBY_ANKARA' : 'GOREV';

    // Only fill days not already occupied by another fixed rule for the same person
    let segStart: string | null = null;
    let segEnd = '';
    const flushFixedSeg = () => {
      if (!segStart) return;
      markRange(person.id, segStart, segEnd, kind);
      const labelNote = rule.note?.trim()
        ? `${loc.name} · ${rule.note.trim()} (Sabit Atama)`
        : `${loc.name} (Sabit Atama)`;
      assignments.push({
        id: crypto.randomUUID(),
        personnelId: person.id,
        locationId: loc.id,
        startDate: segStart,
        endDate: segEnd,
        type: 'GOREV',
        note: labelNote,
        isFixed: true,
      });
      const days = diffDaysInclusive(segStart, segEnd);
      if (isStandby) {
        assignedStandbyDays.set(person.id, (assignedStandbyDays.get(person.id) || 0) + days);
        lastStandbyEndByPerson.set(person.id, segEnd);
      } else {
        assignedFieldDays.set(person.id, (assignedFieldDays.get(person.id) || 0) + days);
        assignedFieldPeriods.set(person.id, (assignedFieldPeriods.get(person.id) || 0) + 1);
        lastDutyEndByPerson.set(person.id, segEnd);
        lastLocationByPerson.set(person.id, loc.id);
      }
      const visits = locationVisits.get(person.id);
      if (visits) visits.set(loc.id, (visits.get(loc.id) || 0) + 1);
      addFixedCoverage(loc.id, segStart, segEnd);

      if (!isStandby && rule.includeFmiAfter !== false) {
        placeFmiAfterDuty(person.id, segEnd, fmiDays);
        markAnkaraReserveAfterDuty(person.id, segEnd, fmiDays, false);
      }
      segStart = null;
    };

    for (const day of dateRange(clampedStart, clampedEnd)) {
      if (!pMap.has(day)) {
        if (!segStart) segStart = day;
        segEnd = day;
      } else {
        flushFixedSeg();
      }
    }
    flushFixedSeg();
  }

  // 2. Build Persistent Slot Lines & Chronological Shift Blocks
  // External field/support duties go into blockQueue; Ankara 1/2 Bekleme goes into standbyBlockQueue
  // so standby is selected AFTER field duties & FMI are placed, strictly from personnel already in Ankara.
  const blockQueue: PendingShiftBlock[] = [];
  const standbyBlockQueue: PendingShiftBlock[] = [];
  const enqueueBlock = (block: PendingShiftBlock) => {
    const locObj = locById.get(block.locationId);
    const enriched: PendingShiftBlock = block.fleetUnit
      ? block
      : {
          ...block,
          fleetUnit: resolveLocationFleetUnit(locObj || { id: block.locationId, name: block.locationName }, department),
        };
    if (enriched.isAnkaraStandby) {
      standbyBlockQueue.push(enriched);
    } else {
      blockQueue.push(enriched);
    }
  };

  const pushLocWavesWithCoverage = (
    loc: Location,
    locIdx: number,
    category: SlotCategory,
    startCursor: string,
    initialDuration: number,
    locRotDays: number,
    startWaveNumber: number,
    allowedPool: AllowedPool,
    seatIndex: number,
    extraCoverageFn?: (day: string) => number
  ) => {
    const isStandby = isBell429StandbyRegion(loc);
    const hasSeasonalOverrides = Boolean(loc.seasonalOverrides && loc.seasonalOverrides.length > 0);
    const hasCoverage =
      fixedCoverageByLocByDay.has(loc.id) || Boolean(extraCoverageFn) || hasSeasonalOverrides;
    if (!hasCoverage) {
      pushLocWavesToQueue(
        loc,
        locIdx,
        category,
        startCursor,
        initialDuration,
        locRotDays,
        startWaveNumber,
        allowedPool
      );
      return;
    }

    const days = dateRange(startCursor, seasonEnd);
    let gapStart: string | null = null;
    let gapEnd = '';
    const flushUncovered = () => {
      if (!gapStart) return;
      if (gapStart === startCursor && gapEnd === seasonEnd) {
        pushLocWavesToQueue(
          loc,
          locIdx,
          category,
          startCursor,
          initialDuration,
          locRotDays,
          startWaveNumber,
          allowedPool
        );
      } else {
        let cursor = gapStart;
        let wave = startWaveNumber;
        while (cursor <= gapEnd) {
          const len =
            wave === startWaveNumber && cursor === startCursor
              ? initialDuration
              : locRotDays;
          const segEnd = minDateStr(addDays(cursor, len - 1), gapEnd);
          enqueueBlock({
            locationId: loc.id,
            locationName: loc.name,
            locationOrder: locIdx,
            category,
            blockStart: cursor,
            blockEnd: segEnd,
            isFirstWave: wave === 0 && cursor === firstDutyStart,
            isAnkaraStandby: isStandby,
            allowedPool,
          });
          cursor = addDays(segEnd, 1);
          wave += 1;
        }
      }
      gapStart = null;
    };

    for (const d of days) {
      const dayCapacity = hasSeasonalOverrides
        ? getLocationDailyCountForDate(loc, d, supportsNewSplit)
        : Number.POSITIVE_INFINITY;
      const covered = getFixedCoverage(loc.id, d) + (extraCoverageFn ? extraCoverageFn(d) : 0);
      if (seatIndex >= dayCapacity || covered > seatIndex) {
        flushUncovered();
      } else {
        if (!gapStart) gapStart = d;
        gapEnd = d;
      }
    }
    flushUncovered();
  };

  const pushLocWavesToQueue = (
    loc: Location,
    locIdx: number,
    category: SlotCategory,
    startCursor: string,
    initialDuration: number,
    locRotDays: number,
    startWaveNumber: number,
    allowedPool: AllowedPool
  ) => {
    const isStandby = isBell429StandbyRegion(loc);
    let cursor = startCursor;
    let wave = startWaveNumber;
    while (cursor <= seasonEnd) {
      const len = wave === 0 ? initialDuration : locRotDays;
      const blockEnd = minDateStr(addDays(cursor, len - 1), seasonEnd);
      enqueueBlock({
        locationId: loc.id,
        locationName: loc.name,
        locationOrder: locIdx,
        category,
        blockStart: cursor,
        blockEnd,
        isFirstWave: wave === 0,
        isAnkaraStandby: isStandby,
        allowedPool,
      });
      cursor = addDays(blockEnd, 1);
      wave += 1;
    }
  };

  const assignFixedLocalSegmentOrFallback = (
    person: Personnel,
    loc: Location,
    locIdx: number,
    segStart: string,
    segEnd: string
  ) => {
    const personMap = occupancy.get(person.id);
    if (!personMap) return;

    let activeStart: string | null = null;
    let activeEnd = '';
    let gapStart: string | null = null;
    let gapEnd = '';

    const flushActive = () => {
      if (!activeStart) return;
      markRange(person.id, activeStart, activeEnd, 'GOREV');
      assignments.push({
        id: crypto.randomUUID(),
        personnelId: person.id,
        locationId: loc.id,
        startDate: activeStart,
        endDate: activeEnd,
        type: 'GOREV',
        note: `${loc.name} Görevi (Koşul 2 Bölge Pilotu)`,
      });
      const days = diffDaysInclusive(activeStart, activeEnd);
      assignedFieldDays.set(person.id, (assignedFieldDays.get(person.id) || 0) + days);
      assignedFieldPeriods.set(person.id, (assignedFieldPeriods.get(person.id) || 0) + 1);
      lastDutyEndByPerson.set(person.id, activeEnd);
      lastLocationByPerson.set(person.id, loc.id);
      const visits = locationVisits.get(person.id);
      if (visits) visits.set(loc.id, (visits.get(loc.id) || 0) + 1);
      placeFmiAfterDuty(person.id, activeEnd);
      activeStart = null;
    };

    const flushGap = () => {
      if (!gapStart) return;
      blockQueue.push({
        locationId: loc.id,
        locationName: loc.name,
        locationOrder: locIdx,
        fleetUnit: resolveLocationFleetUnit(loc, department),
        category: 'MIXED',
        blockStart: gapStart,
        blockEnd: gapEnd,
        isFirstWave: false,
        isAnkaraStandby: false,
        allowedPool: 'ANKARA_ONLY',
      });
      gapStart = null;
    };

    for (const day of dateRange(segStart, segEnd)) {
      if (!personMap.has(day)) {
        flushGap();
        if (!activeStart) activeStart = day;
        activeEnd = day;
      } else {
        flushActive();
        if (!gapStart) gapStart = day;
        gapEnd = day;
      }
    }
    flushActive();
    flushGap();
  };

  if (personnelType === 'Pilot') {
    let globalIdx = 0;

    // Schedule Öğrenci Pilot (Karain Eğitim Merkezi · Antalya: 14 gün Görev → FMI → 14 gün Görev → FMI)
    const antalyaLoc = locations.find(
      l => l.id === 'reg-antalya' || l.name.toLocaleUpperCase('tr').includes('ANTALYA')
    );
    const antalyaCount = antalyaLoc
      ? (antalyaLoc.requiredMixed || 0) > 0
        ? antalyaLoc.requiredMixed!
        : Math.max(0, (antalyaLoc.requiredExperienced || 0) + (antalyaLoc.requiredNew || 0))
      : 2;
    const studentAntalyaCoverageByDay = new Map<string, number>();

    if (studentPilots.length > 0 && antalyaCount > 0) {
      const targetAntalyaLocId = antalyaLoc?.id || 'reg-antalya';
      const studentRotDays = Math.max(3, antalyaLoc?.rotationDays || rotationDays);

      if (studentPilots.length <= antalyaCount) {
        for (const student of studentPilots) {
          let cursor = firstDutyStart;
          while (cursor <= seasonEnd) {
            const segEnd = minDateStr(addDays(cursor, studentRotDays - 1), seasonEnd);
            markRange(student.id, cursor, segEnd, 'GOREV');
            assignments.push({
              id: crypto.randomUUID(),
              personnelId: student.id,
              locationId: targetAntalyaLocId,
              startDate: cursor,
              endDate: segEnd,
              type: 'GOREV',
              note: 'Antalya · Karain Eğitim Merkezi (Öğrenci Pilot)',
            });
            const days = diffDaysInclusive(cursor, segEnd);
            assignedFieldDays.set(student.id, (assignedFieldDays.get(student.id) || 0) + days);
            assignedFieldPeriods.set(student.id, (assignedFieldPeriods.get(student.id) || 0) + 1);
            lastDutyEndByPerson.set(student.id, segEnd);
            const visits = locationVisits.get(student.id);
            if (visits) visits.set(targetAntalyaLocId, (visits.get(targetAntalyaLocId) || 0) + 1);
            for (const d of dateRange(cursor, segEnd)) {
              studentAntalyaCoverageByDay.set(d, (studentAntalyaCoverageByDay.get(d) || 0) + 1);
            }
            placeFmiAfterDuty(student.id, segEnd, fmiDays);
            cursor = addDays(segEnd, fmiDays + 1);
          }
        }
      } else {
        // Antalya günlük kontenjanını aşmayacak şekilde öğrenci pilotları vardiya sırasıyla dağıt
        let studentCursorIdx = 0;
        for (let seat = 0; seat < antalyaCount; seat++) {
          let cursor = firstDutyStart;
          let waveIdx = 0;
          while (cursor <= seasonEnd) {
            const targetDur =
              waveIdx === 0 && seat % 2 === 1
                ? Math.min(studentRotDays, halfRotationDays)
                : studentRotDays;
            let chosenStudent: Personnel | null = null;
            for (let attempt = 0; attempt < studentPilots.length; attempt++) {
              const cand = studentPilots[(studentCursorIdx + attempt) % studentPilots.length];
              const pMap = occupancy.get(cand.id);
              const segEndTry = minDateStr(addDays(cursor, targetDur - 1), seasonEnd);
              const isFree = dateRange(cursor, segEndTry).every(d => !pMap?.has(d));
              if (isFree) {
                chosenStudent = cand;
                studentCursorIdx = (studentCursorIdx + attempt + 1) % studentPilots.length;
                break;
              }
            }
            if (!chosenStudent) {
              cursor = addDays(cursor, 1);
              continue;
            }
            const segEnd = minDateStr(addDays(cursor, targetDur - 1), seasonEnd);
            markRange(chosenStudent.id, cursor, segEnd, 'GOREV');
            assignments.push({
              id: crypto.randomUUID(),
              personnelId: chosenStudent.id,
              locationId: targetAntalyaLocId,
              startDate: cursor,
              endDate: segEnd,
              type: 'GOREV',
              note: 'Antalya · Karain Eğitim Merkezi (Öğrenci Pilot)',
            });
            const days = diffDaysInclusive(cursor, segEnd);
            assignedFieldDays.set(chosenStudent.id, (assignedFieldDays.get(chosenStudent.id) || 0) + days);
            assignedFieldPeriods.set(chosenStudent.id, (assignedFieldPeriods.get(chosenStudent.id) || 0) + 1);
            lastDutyEndByPerson.set(chosenStudent.id, segEnd);
            const visits = locationVisits.get(chosenStudent.id);
            if (visits) visits.set(targetAntalyaLocId, (visits.get(targetAntalyaLocId) || 0) + 1);
            for (const d of dateRange(cursor, segEnd)) {
              studentAntalyaCoverageByDay.set(d, (studentAntalyaCoverageByDay.get(d) || 0) + 1);
            }
            placeFmiAfterDuty(chosenStudent.id, segEnd, fmiDays);
            cursor = addDays(segEnd, 1);
            waveIdx += 1;
          }
        }
      }
    }

    // Track last 3-seat AT-802 base so AT-802 (8 total seats / 12 pilots) gets 4x7G + 4x14G opening
    // (required mathematically so Week 3 needs 4 fresh pilots = 12 - 8 = 4 free pilots, preserving 100% Thursday starts).
    const at802Locs = locations.filter(
      l => !isBell429StandbyRegion(l) && resolveLocationFleetUnit(l, department) === 'AT-802'
    );
    const lastAt802LocId = at802Locs.length > 0 ? at802Locs[at802Locs.length - 1].id : '';
    const at802PilotCount = personnel.filter(
      p => !studentPilotIdSet.has(p.id) && (department === 'AT-802' || resolvePersonnelUnit(p) === 'AT-802')
    ).length;
    const at802TotalSlots = at802Locs.reduce(
      (s, l) => s + getLocationMaxDailyCount(l, true),
      0
    );
    const at802StartSlots = at802Locs.reduce(
      (s, l) => s + getLocationDailyCountForDate(l, firstDutyStart, true),
      0
    );
    const needExtra7gForAt802 = at802TotalSlots === 8 && at802PilotCount <= 12;
    let at802StepUpParity: 'none' | 'even' | 'odd' = 'none';
    if (needExtra7gForAt802 && at802StartSlots === 6) {
      for (const d of dateRange(firstDutyStart, seasonEnd)) {
        const dc = at802Locs.reduce((s, l) => s + getLocationDailyCountForDate(l, d, true), 0);
        if (dc > at802StartSlots) {
          const weeksUntil = Math.floor(
            (parseDateUTC(d).getTime() - parseDateUTC(firstDutyStart).getTime()) / (7 * 86400000)
          );
          at802StepUpParity = weeksUntil % 2 === 0 ? 'even' : 'odd';
          break;
        }
      }
    }

    const getStaggeredSeatDuration = (
      isStandby: boolean,
      totalLocSlots: number,
      seatIndex: number,
      locRotDays: number,
      loc?: Location
    ): number => {
      if (isStandby || !conditions.staggeredStart) return locRotDays;
      // Bindirme kuralı: 2'li üslerde en fazla 1 kişi 1 hafta (7G), diğer kişi 2 hafta (14G) açılış yapar.
      // 8 kadro / 12 pilotlu AT-802'de Perşembe döngüsünün kırılmaması için:
      // - Dönemsel 6->8 artışı çift haftadaysa (örn. w4): açılış 2×14G + 4×7G (son üste koltuk 0 ve 1 -> 7G)
      // - Dönemsel 6->8 artışı tek haftadaysa (örn. w3): açılış 4×14G + 2×7G (son üste koltuk 0 ve 1 -> 14G)
      // - Baştan 8 kadroysa: son 3'lü üste 2. ve 3. koltuk 7G açar (toplam 4×7G + 4×14G).
      if (needExtra7gForAt802 && loc && loc.id === lastAt802LocId && totalLocSlots >= 3) {
        if (at802StepUpParity === 'even' && (seatIndex === 0 || seatIndex === 1)) {
          return Math.min(locRotDays, halfRotationDays);
        }
        if (at802StepUpParity === 'odd' && (seatIndex === 0 || seatIndex === 1)) {
          return locRotDays;
        }
        if (at802StepUpParity === 'none' && (seatIndex === 1 || seatIndex === 2)) {
          return Math.min(locRotDays, halfRotationDays);
        }
      }
      if (totalLocSlots >= 2) {
        return seatIndex === 1 ? Math.min(locRotDays, halfRotationDays) : locRotDays;
      }
      return locRotDays;
    };

    locations.forEach((loc, locIdx) => {
      const isStandby = isBell429StandbyRegion(loc);
      const locRotDays = Math.max(3, loc.rotationDays || (isStandby ? 7 : rotationDays));
      const count = getLocationMaxDailyCount(loc, true);

      const localPilots = isBell429Kosul2 && !isStandby ? kosul2PilotsByLocId.get(loc.id) || [] : [];

      if (isBell429Kosul2 && localPilots.length >= 1 && count >= 1) {
        for (let i = 0; i < count; i++) {
          const initialDuration = getStaggeredSeatDuration(isStandby, count, i, locRotDays, loc);
          pushLocWavesWithCoverage(
            loc,
            locIdx,
            'MIXED',
            firstDutyStart,
            initialDuration,
            locRotDays,
            0,
            'ALL',
            i
          );
          if (!isStandby) globalIdx += 1;
        }
      } else if (studentPilots.length > 0 && antalyaLoc && loc.id === antalyaLoc.id) {
        const poolMode: AllowedPool = isBell429Kosul2 ? 'ANKARA_ONLY' : 'ALL';
        for (let i = 0; i < count; i++) {
          const initialDuration = getStaggeredSeatDuration(isStandby, count, i, locRotDays, loc);
          pushLocWavesWithCoverage(
            loc,
            locIdx,
            'MIXED',
            firstDutyStart,
            initialDuration,
            locRotDays,
            0,
            poolMode,
            i,
            d => studentAntalyaCoverageByDay.get(d) || 0
          );
          if (!isStandby) globalIdx += 1;
        }
      } else {
        const poolMode: AllowedPool = isBell429Kosul2 ? 'ANKARA_ONLY' : 'ALL';
        for (let i = 0; i < count; i++) {
          const initialDuration = getStaggeredSeatDuration(isStandby, count, i, locRotDays, loc);
          pushLocWavesWithCoverage(
            loc,
            locIdx,
            'MIXED',
            firstDutyStart,
            initialDuration,
            locRotDays,
            0,
            poolMode,
            i
          );
          if (!isStandby) globalIdx += 1;
        }
      }
    });
  } else {
    let localTechBaseIdx = 0;
    const getStaggeredTechDuration = (
      isStandby: boolean,
      totalLocSlots: number,
      seatIndex: number,
      locRotDays: number
    ): number => {
      if (isStandby || !conditions.staggeredStart) return locRotDays;
      if (totalLocSlots >= 2) {
        return seatIndex === 1 ? Math.min(locRotDays, halfRotationDays) : locRotDays;
      }
      return locRotDays;
    };

    locations.forEach((loc, locIdx) => {
      const isStandby = isBell429StandbyRegion(loc);
      const locRotDays = Math.max(3, loc.rotationDays || (isStandby ? 7 : rotationDays));
      let expCount = Math.max(0, loc.requiredExperienced || 0);
      const newCount = supportsNewSplit ? Math.max(0, loc.requiredNew || 0) : 0;
      let mixedCount = Math.max(0, loc.requiredMixed || 0);
      const baseTechSlots = expCount + newCount + mixedCount;
      const maxTechSlots = getLocationMaxDailyCount(loc, supportsNewSplit);
      if (maxTechSlots > baseTechSlots) {
        if (mixedCount > 0 || baseTechSlots === 0) {
          mixedCount += maxTechSlots - baseTechSlots;
        } else {
          expCount += maxTechSlots - baseTechSlots;
        }
      }
      const totalLocSlots = expCount + newCount + mixedCount;
      const localTechs = isBell429Kosul2 && !isStandby ? kosul2PilotsByLocId.get(loc.id) || [] : [];

      if (isBell429Kosul2 && localTechs.length >= 1 && totalLocSlots >= 1) {
        const localTech = localTechs[0];
        const coverCat: SlotCategory = 'MIXED';
        const getTechNextDutyStart = (dutyEnd: string): string => {
          const fmiEnd = addDays(dutyEnd, Math.max(0, fmiDays));
          const afterFmi = addDays(fmiEnd, 1);
          const nextStandbyStart = getFirstWeekdayOnOrAfter(
            afterFmi,
            addDays(afterFmi, 14),
            dutyStartDayOfWeek
          );
          return addDays(nextStandbyStart, 7);
        };

        // Tekli bölge teknisyeni üslerinde AB haftası çakışmasın diye iller arası dönüşümlü açılış;
        // 2+ kadrolu üste her zaman ilk koltuk 14G, ikinci koltuk 7G açar.
        const initialLocalDays =
          totalLocSlots === 1 && localTechBaseIdx % 2 === 1
            ? Math.min(locRotDays, halfRotationDays)
            : locRotDays;
        localTechBaseIdx += 1;

        let cursor = firstDutyStart;
        let cycle = 0;
        while (cursor <= seasonEnd) {
          const cycleDays = cycle === 0 ? initialLocalDays : locRotDays;
          const dutyEnd = minDateStr(addDays(cursor, cycleDays - 1), seasonEnd);
          assignFixedLocalSegmentOrFallback(localTech, loc, locIdx, cursor, dutyEnd);

          const coverStart = addDays(dutyEnd, 1);
          if (coverStart > seasonEnd) break;

          const nextLocalStart = getTechNextDutyStart(dutyEnd);
          const coverEnd = minDateStr(addDays(nextLocalStart, -1), seasonEnd);
          blockQueue.push({
            locationId: loc.id,
            locationName: loc.name,
            locationOrder: locIdx,
            fleetUnit: resolveLocationFleetUnit(loc, department),
            category: coverCat,
            blockStart: coverStart,
            blockEnd: coverEnd,
            isFirstWave: false,
            isAnkaraStandby: false,
            isSupportDuty: false,
            allowedPool: 'ANKARA_ONLY',
          });

          cursor = nextLocalStart;
          cycle += 1;
        }

        let remExp = expCount;
        let remNew = newCount;
        let remMixed = mixedCount;
        if (remMixed > 0) {
          remMixed -= 1;
        } else if (remExp > 0) {
          remExp -= 1;
        } else if (remNew > 0) {
          remNew -= 1;
        }

        const remExpCat: SlotCategory =
          department === 'TÜMÜ' && remNew === 0 ? 'MIXED' : 'EXP';

        let techSeatIdx = 1;
        for (let i = 0; i < remExp; i++) {
          const initialDuration = getStaggeredTechDuration(isStandby, totalLocSlots, techSeatIdx, locRotDays);
          pushLocWavesWithCoverage(loc, locIdx, remExpCat, firstDutyStart, initialDuration, locRotDays, 0, 'ANKARA_ONLY', techSeatIdx);
          techSeatIdx += 1;
        }
        for (let i = 0; i < remNew; i++) {
          const initialDuration = getStaggeredTechDuration(isStandby, totalLocSlots, techSeatIdx, locRotDays);
          pushLocWavesWithCoverage(loc, locIdx, 'NEW', firstDutyStart, initialDuration, locRotDays, 0, 'ANKARA_ONLY', techSeatIdx);
          techSeatIdx += 1;
        }
        for (let i = 0; i < remMixed; i++) {
          const initialDuration = getStaggeredTechDuration(isStandby, totalLocSlots, techSeatIdx, locRotDays);
          pushLocWavesWithCoverage(loc, locIdx, 'MIXED', firstDutyStart, initialDuration, locRotDays, 0, 'ANKARA_ONLY', techSeatIdx);
          techSeatIdx += 1;
        }
      } else {
        const poolMode: AllowedPool = isBell429Kosul2 ? 'ANKARA_ONLY' : 'ALL';
        const expSlotCat: SlotCategory =
          department === 'TÜMÜ' && newCount === 0 ? 'MIXED' : 'EXP';
        let techSeatIdx = 0;
        for (let i = 0; i < expCount; i++) {
          const initialDuration = getStaggeredTechDuration(isStandby, totalLocSlots, techSeatIdx, locRotDays);
          pushLocWavesWithCoverage(loc, locIdx, expSlotCat, firstDutyStart, initialDuration, locRotDays, 0, poolMode, techSeatIdx);
          techSeatIdx += 1;
        }

        for (let i = 0; i < newCount; i++) {
          const initialDuration = getStaggeredTechDuration(isStandby, totalLocSlots, techSeatIdx, locRotDays);
          pushLocWavesWithCoverage(loc, locIdx, 'NEW', firstDutyStart, initialDuration, locRotDays, 0, poolMode, techSeatIdx);
          techSeatIdx += 1;
        }

        for (let i = 0; i < mixedCount; i++) {
          const initialDuration = getStaggeredTechDuration(isStandby, totalLocSlots, techSeatIdx, locRotDays);
          pushLocWavesWithCoverage(loc, locIdx, 'MIXED', firstDutyStart, initialDuration, locRotDays, 0, poolMode, techSeatIdx);
          techSeatIdx += 1;
        }
      }
    });
  }

  const categoryPriority = (cat: SlotCategory): number =>
    cat === 'EXP' ? 0 : cat === 'NEW' ? 1 : 2;

  const sortQueue = () => {
    blockQueue.sort((a, b) => {
      // Chronological scheduling prevents future weeks' support/field duties from stealing current week's AB1/AB2 full-week standby candidates
      if (a.blockStart !== b.blockStart) return a.blockStart.localeCompare(b.blockStart);
      if (a.isAnkaraStandby !== b.isAnkaraStandby) return a.isAnkaraStandby ? 1 : -1;
      if (Boolean(a.isSupportDuty) !== Boolean(b.isSupportDuty)) return a.isSupportDuty ? -1 : 1;
      if (isBell429Kosul2 && personnelType === 'Pilot') {
        const aHasLocal = kosul2PilotsByLocId.has(a.locationId) ? 0 : 1;
        const bHasLocal = kosul2PilotsByLocId.has(b.locationId) ? 0 : 1;
        if (aHasLocal !== bHasLocal) return aHasLocal - bHasLocal;
      }
      const cp = categoryPriority(a.category) - categoryPriority(b.category);
      if (cp !== 0) return cp;
      return a.locationOrder - b.locationOrder;
    });
  };
  sortQueue();

  onProgress?.({
    percent: 65,
    stage: 'Görev, Ankara mesai şartları, FMI ve katsayı dengesi hesaplanıyor...',
  });
  await yieldToUI(40);

  const isFreeForRange = (
    personId: string,
    start: string,
    end: string,
    respectAnkaraReserve: boolean,
    respectSupportReserve: boolean,
    respectTasraReserve = true,
    includeTasraOffReserve = false
  ): boolean => {
    const map = occupancy.get(personId);
    const reserve = ankaraReserve.get(personId);
    const supReserve = supportMondayReserve.get(personId);
    const tasraReserve = tasraMesaiReserveByPerson.get(personId);
    const tasraOffReserve = tasraOffReserveByPerson.get(personId);
    if (!map) return false;
    for (const day of dateRange(start, end)) {
      if (map.has(day)) return false;
      if (respectAnkaraReserve && reserve?.has(day)) return false;
      if (respectSupportReserve && supReserve?.has(day)) return false;
      if (respectTasraReserve && tasraReserve?.has(day)) return false;
      if (includeTasraOffReserve && tasraOffReserve?.has(day)) return false;
    }
    return true;
  };

  const getMaxFreeEndFrom = (
    personId: string,
    start: string,
    maxEnd: string,
    respectAnkaraReserve: boolean,
    respectSupportReserve: boolean,
    respectTasraReserve = true,
    includeTasraOffReserve = false
  ): string | null => {
    const map = occupancy.get(personId);
    const reserve = ankaraReserve.get(personId);
    const supReserve = supportMondayReserve.get(personId);
    const tasraReserve = tasraMesaiReserveByPerson.get(personId);
    const tasraOffReserve = tasraOffReserveByPerson.get(personId);
    if (!map) return null;
    let lastFree: string | null = null;
    for (const day of dateRange(start, maxEnd)) {
      if (map.has(day)) break;
      if (respectAnkaraReserve && reserve?.has(day)) break;
      if (respectSupportReserve && supReserve?.has(day)) break;
      if (respectTasraReserve && tasraReserve?.has(day)) break;
      if (includeTasraOffReserve && tasraOffReserve?.has(day)) break;
      lastFree = day;
    }
    return lastFree;
  };

  const getPostFmiMesaiInfo = (
    personId: string,
    blockStart: string
  ): { freeStreakDays: number; endedWith: OccupancyKind | 'START' } => {
    const map = occupancy.get(personId);
    if (!map) return { freeStreakDays: 0, endedWith: 'START' };
    let streak = 0;
    for (let i = 1; i <= 28; i++) {
      const d = addDays(blockStart, -i);
      if (d < seasonStart) {
        return { freeStreakDays: streak, endedWith: 'START' };
      }
      const kind = map.get(d);
      if (kind) {
        return { freeStreakDays: streak, endedWith: kind };
      }
      streak += 1;
    }
    return { freeStreakDays: streak, endedWith: 'START' };
  };

  // Count non-post-FMI free days accumulated before `upToDate` (i.e. each free streak minus the 2G post-FMI gap)
  // so once a Koşul 2 Taşra pilot has spent 42G (4×7G AB + 2×7G Mesai) off-duty, they stay at their home base.
  const getTasraOffDaysBefore = (personId: string, upToDate: string): number => {
    const map = occupancy.get(personId);
    if (!map) return 0;
    let totalOff = 0;
    let curStreak = 0;
    let streakAfterFmi = false;
    const days = dateRange(firstDutyStart, addDays(upToDate, -1));
    for (const d of days) {
      const kind = map.get(d);
      if (!kind) {
        curStreak += 1;
      } else {
        if (curStreak > 0) {
          totalOff += streakAfterFmi ? Math.max(0, curStreak - 2) : curStreak;
          curStreak = 0;
        }
        streakAfterFmi = kind === 'FMI';
      }
    }
    if (curStreak > 0) {
      totalOff += streakAfterFmi ? Math.max(0, curStreak - 2) : curStreak;
    }
    return totalOff;
  };

  const totalSeasonWindowDays = Math.max(1, diffDaysInclusive(firstDutyStart, seasonEnd));
  const getTasraSoftDutyCapDays = (personId: string): number => {
    const targetSb = getPersonTasraStandbyTarget(personId);
    return Math.max(
      rotationDays,
      Math.round(
        ((Math.max(14, totalSeasonWindowDays - (targetSb + 14))) * rotationDays) /
          Math.max(1, rotationDays + fmiDays)
      )
    );
  };

  const isPhysicallyInAnkaraMesai = (personId: string, day: string): boolean => {
    const kind = occupancy.get(personId)?.get(day);
    return !kind || kind === 'STANDBY_ANKARA';
  };

  const hasExcuseConflict = (personId: string, start: string, end: string): boolean => {
    const excSet = excuseDatesByPerson.get(personId);
    if (!excSet || excSet.size === 0) return false;
    for (const day of dateRange(start, end)) {
      if (excSet.has(day)) return true;
    }
    return false;
  };

  const violatesDbyNoOverlap = (personId: string, start: string, end: string): boolean => {
    if (!enforceDbyNoOverlap || !dbyIdSet.has(personId) || dbyIdSet.size < 2) return false;
    for (const otherId of dbyIdSet) {
      if (otherId === personId) continue;
      const otherMap = occupancy.get(otherId);
      if (!otherMap) continue;
      for (const day of dateRange(start, end)) {
        const k = otherMap.get(day);
        if (k === 'GOREV' || k === 'STANDBY_ANKARA') return true;
      }
    }
    return false;
  };

  // Bell-429 Sağlık Çifti Kısıtı: Bora Koç & Sabri Aksoy aynı anda dış görevde veya aynı AB1/AB2 nöbetinde yer alamaz.
  const violatesHealthNoOverlap = (
    personId: string,
    start: string,
    end: string,
    isStandbyDuty: boolean,
    locationId?: string,
    ignoreAssignmentIds?: Set<string>
  ): boolean => {
    if (!enforceBell429HealthNoOverlap || !healthPairIdSet.has(personId) || healthPairIdSet.size < 2) {
      return false;
    }
    for (const otherId of healthPairIdSet) {
      if (otherId === personId) continue;
      for (const a of assignments) {
        if (a.personnelId !== otherId || a.type !== 'GOREV') continue;
        if (ignoreAssignmentIds && a.id && ignoreAssignmentIds.has(a.id)) continue;
        if (a.startDate <= end && a.endDate >= start) {
          const otherIsStandby = Boolean(a.locationId && standbyLocationIds.has(a.locationId));
          const sameLocation = Boolean(locationId && a.locationId && a.locationId === locationId);
          if ((!isStandbyDuty && !otherIsStandby) || sameLocation) {
            return true;
          }
        }
      }
    }
    return false;
  };

  const hasHealthStandbyOverlap = (personId: string, start: string, end: string): boolean => {
    if (!enforceBell429HealthNoOverlap || !healthPairIdSet.has(personId) || healthPairIdSet.size < 2) {
      return false;
    }
    for (const otherId of healthPairIdSet) {
      if (otherId === personId) continue;
      const otherMap = occupancy.get(otherId);
      if (!otherMap) continue;
      for (const day of dateRange(start, end)) {
        if (otherMap.get(day) === 'STANDBY_ANKARA') return true;
      }
    }
    return false;
  };

  const preservesSecondaryRoleAnkara = (
    personId: string,
    blockStart: string,
    dutyEnd: string,
    isAnkaraStandby: boolean,
    isSupportDuty: boolean
  ): boolean => {
    if (isAnkaraStandby) return true;
    const person = personById.get(personId);
    if (!person) return true;

    const effectiveFmi = isSupportDuty && useTechSupport4DayFmi ? 4 : fmiDays;
    const checkEnd = effectiveFmi > 0 ? minDateStr(addDays(dutyEnd, effectiveFmi), seasonEnd) : dutyEnd;

    const countUncoveredAmirlikDays = (
      members: Personnel[],
      awayPersonId?: string,
      awayDaysSet?: Set<string>
    ): number => {
      let uncovered = 0;
      for (const d of allSeasonDatesForAmirlik) {
        const covered = members.some(other => {
          if (awayPersonId && other.id === awayPersonId && awayDaysSet?.has(d)) return false;
          return isPhysicallyInAnkaraMesai(other.id, d);
        });
        if (!covered) uncovered += 1;
      }
      return uncovered;
    };

    const checkDays = dateRange(blockStart, checkEnd);

    const isHardEnforcedGroup = (members: Personnel[], budget: number): boolean => {
      if (members.length < 2) return false;
      if (department === 'TÜMÜ') return true;
      // Tekil filo görünümünde (ör. yalnızca Bell-429) T-70'te kalan üyeleri olan ve B360 bütçesi bulunmayan
      // cross-fleet amirlik/rol grupları (örn. Kalite: 1 merkez + 2 taşra + 1 DBY), tek merkez pilotu
      // Ankara'ya kilitleyip 0.5 < 0.7 oranını ve taşra 28G dengesini bozmamalıdır.
      if (budget > 0) return true;
      const nonTasraCenterCount = members.filter(
        m => !tasraIdSet.has(m.id) && !dbyIdSet.has(m.id)
      ).length;
      return nonTasraCenterCount >= 2;
    };

    // 1. Birim Amirliği Ankara bulundurma normu (Harekat, Personel, Kalite, Ekip Planlama + B360 destek bütçesi)
    if (enforceAmirlikNorm && person.amirlik) {
      const sameAmirlik = amirlikMembersByKey.get(person.amirlik);
      const b60Budget = b60BudgetByAmirlik.get(person.amirlik) || 0;
      if (sameAmirlik && isHardEnforcedGroup(sameAmirlik, b60Budget)) {
        let createsUncovered = false;
        for (const day of checkDays) {
          const anotherInAnkara = sameAmirlik.some(
            other => other.id !== personId && isPhysicallyInAnkaraMesai(other.id, day)
          );
          if (!anotherInAnkara) {
            if (b60Budget <= 0) return false;
            createsUncovered = true;
            break;
          }
        }
        if (createsUncovered) {
          const totalUncovered = countUncoveredAmirlikDays(
            sameAmirlik,
            personId,
            new Set(checkDays)
          );
          if (totalUncovered > b60Budget) return false;
        }
      }
    }

    // 2. İkincil rol Ankara bulundurma kuralı
    if (!enforceSecondaryAnkara) return true;
    const roleKey = (person.role || '').trim();
    if (!roleKey || STANDARD_PLAIN_ROLES.has(roleKey)) return true;
    const sameRoleMembers = secondaryMembersByRole.get(roleKey);
    const roleB60Budget = b60BudgetByRole.get(roleKey) || 0;
    if (!sameRoleMembers || !isHardEnforcedGroup(sameRoleMembers, roleB60Budget)) return true;
    let roleCreatesUncovered = false;
    for (const day of checkDays) {
      const anotherInAnkara = sameRoleMembers.some(
        other => other.id !== personId && isPhysicallyInAnkaraMesai(other.id, day)
      );
      if (!anotherInAnkara) {
        if (roleB60Budget <= 0) return false;
        roleCreatesUncovered = true;
        break;
      }
    }
    if (roleCreatesUncovered) {
      const totalUncovered = countUncoveredAmirlikDays(
        sameRoleMembers,
        personId,
        new Set(checkDays)
      );
      if (totalUncovered > roleB60Budget) return false;
    }
    return true;
  };

  const preservesGroupAnkaraPresence = (
    personId: string,
    block: PendingShiftBlock,
    dutyEnd: string,
    checkSecondaryOnly = false
  ): boolean => {
    // Ankara 1/2 Bekleme ekibi Ankara içinde nöbet tuttuğu için Ankara varlığını bozmaz
    if (block.isAnkaraStandby) return true;

    if (
      !preservesSecondaryRoleAnkara(
        personId,
        block.blockStart,
        dutyEnd,
        false,
        Boolean(block.isSupportDuty)
      )
    ) {
      return false;
    }
    if (checkSecondaryOnly) return true;

    const effectiveFmi = block.isSupportDuty && useTechSupport4DayFmi ? 4 : fmiDays;
    const checkEnd = effectiveFmi > 0 ? minDateStr(addDays(dutyEnd, effectiveFmi), seasonEnd) : dutyEnd;
    const days = dateRange(block.blockStart, checkEnd);

    if (
      enforceMaintAnkara &&
      maintGroup.length >= 2 &&
      maintGroupIdSet.has(personId)
    ) {
      for (const day of days) {
        const anotherMaintInAnkara = maintGroup.some(
          other => other.id !== personId && isPhysicallyInAnkaraMesai(other.id, day)
        );
        if (!anotherMaintInAnkara) return false;
      }
    }

    const customPartners = ankaraPartnersByPersonId.get(personId);
    if (customPartners && customPartners.length > 0) {
      for (const partnerId of customPartners) {
        for (const day of days) {
          if (!isPhysicallyInAnkaraMesai(partnerId, day)) return false;
        }
      }
    }

    return true;
  };

  const totalStandbySlots = effectiveLocations
    .filter(isBell429StandbyRegion)
    .reduce((sum, l) => {
      const c =
        (l.requiredMixed || 0) > 0
          ? l.requiredMixed!
          : Math.max(0, (l.requiredExperienced || 0) + (l.requiredNew || 0));
      return sum + c;
    }, 0);
  const totalStandbyManDays = totalStandbySlots * Math.max(1, diffDaysInclusive(firstDutyStart, seasonEnd));
  const bell429StandbyPoolCount = personnel.filter(
    p => department === 'Bell-429' || resolvePersonnelUnit(p) === 'Bell-429'
  ).length;
  const standbyEligibleCount = Math.max(
    1,
    validStandbyIdSet.size > 0
      ? validStandbyIdSet.size
      : isBell429Kosul2 && personnelType !== 'Pilot'
      ? Math.max(1, bell429StandbyPoolCount - kosul2RegionalPilotIds.size)
      : Math.max(1, bell429StandbyPoolCount)
  );
  const idealStandbyDays = Math.max(7, totalStandbyManDays / standbyEligibleCount);

  const totalSupportManDays = blockQueue
    .filter(b => b.isSupportDuty)
    .reduce((s, b) => s + diffDaysInclusive(b.blockStart, b.blockEnd), 0);
  const supportEligibleCount = Math.max(
    1,
    isBell429Kosul2 ? personnel.length - kosul2RegionalPilotIds.size : personnel.length
  );
  const idealSupportDays = Math.max(5, totalSupportManDays / supportEligibleCount);

  const scoreCandidate = (p: Personnel, block: PendingShiftBlock): number => {
    if (block.isAnkaraStandby) {
      const currentStandby = assignedStandbyDays.get(p.id) || 0;
      const standbyRatio = currentStandby / idealStandbyDays;
      const lastSbEnd = lastStandbyEndByPerson.get(p.id);
      const sbIdleDays = lastSbEnd ? diffDaysInclusive(lastSbEnd, block.blockStart) : 500;
      const restScore = -Math.min(sbIdleDays, 500) * 0.002;
      const orderScore = (p.orderNo || 999) * 0.00001;
      return standbyRatio + restScore + orderScore;
    }

    if (block.isSupportDuty) {
      const currentSupport = assignedSupportDays.get(p.id) || 0;
      const supportRatio = currentSupport / idealSupportDays;
      const lastEnd = lastDutyEndByPerson.get(p.id);
      const idleDays = lastEnd ? diffDaysInclusive(lastEnd, block.blockStart) : 500;
      const restScore = -Math.min(idleDays, 500) * 0.003;
      const factorBonus = -(Number(p.workloadFactor) || 1.0) * 0.01;
      const orderScore = (p.orderNo || 999) * 0.00001;
      return supportRatio + factorBonus + restScore + orderScore;
    }

    const prev = conditions.includePreviousDutyBalance ? Number(p.previousDutyDays) || 0 : 0;
    const hasManualTarget =
      typeof p.targetDutyDays === 'number' &&
      !isNaN(p.targetDutyDays) &&
      p.targetDutyDays >= 0;
    const safeFactor = Math.max(0, Number(p.workloadFactor) ?? 1.0);
    const idealTotal = hasManualTarget
      ? Math.max(0, p.targetDutyDays!)
      : (proportionalFieldTargetById.get(p.id) ?? stats.baseDutyDays * safeFactor);
    const currentAssigned = assignedFieldDays.get(p.id) || 0;
    const orderScore = (p.orderNo || 999) * 0.00001;

    // 0 katsayı veya 0 hedef gün tanımlanan personel yalnızca zorunlu yedek olarak seçilir
    if (idealTotal <= 0) {
      return 10000 + currentAssigned * 100 + orderScore;
    }

    const completionRatio = (currentAssigned + prev) / idealTotal;
    const blockLen = diffDaysInclusive(block.blockStart, block.blockEnd);
    const projectedRatio = (currentAssigned + prev + blockLen) / idealTotal;
    let overshootPenalty = projectedRatio > 1.05 ? (projectedRatio - 1.05) * 18.0 : 0;
    if ((dbyIdSet.has(p.id) || safeFactor <= 0.55) && projectedRatio > 1.03) {
      overshootPenalty += 52.0 + (projectedRatio - 1.03) * 80.0;
    } else if (safeFactor < 0.95 && projectedRatio > 1.15) {
      overshootPenalty += 22.0;
    }

    const factorBonus = -safeFactor * 0.08;

    const lastEnd = lastDutyEndByPerson.get(p.id);
    const idleDays = lastEnd ? diffDaysInclusive(lastEnd, block.blockStart) : 500;
    // Stronger rotation bonus for maintenance/secondary roles so they rotate fairly ("devir daim")
    const restWeight =
      maintGroupIdSet.has(p.id) || secondaryRoleIdSet.has(p.id) ? 0.004 : 0.001;
    const restScore = -Math.min(idleDays, 500) * restWeight;

    const pVisitsMap = locationVisits.get(p.id);
    const visits = pVisitsMap?.get(block.locationId) || 0;
    const pFleetUnit = resolvePersonnelUnit(p);
    const relevantFieldLocIds =
      department === 'TÜMÜ' && pFleetUnit !== 'Diğer'
        ? activeFieldLocIds.filter(id => {
            const locObj = locById.get(id);
            return resolveLocationFleetUnit(locObj || { id }, department) === pFleetUnit;
          })
        : activeFieldLocIds;
    let minVisits = visits;
    if (relevantFieldLocIds.length > 1) {
      minVisits = Infinity;
      for (const locId of relevantFieldLocIds) {
        const c = pVisitsMap?.get(locId) || 0;
        if (c < minVisits) minVisits = c;
      }
      if (!Number.isFinite(minVisits)) minVisits = 0;
    }
    const spreadExcess = Math.max(0, visits - minVisits);
    const zeroVisitBonus = relevantFieldLocIds.length > 1 && visits === 0 ? -1.4 : 0;
    const repeatedLastLocPenalty =
      relevantFieldLocIds.length > 1 && lastLocationByPerson.get(p.id) === block.locationId
        ? 0.9
        : 0;
    const locationVarietyScore =
      spreadExcess * 1.65 + visits * 0.32 + repeatedLastLocPenalty + zeroVisitBonus;
    const mesaiInfo = getPostFmiMesaiInfo(p.id, block.blockStart);
    const isRegionalHomeDuty =
      isBell429Kosul2 &&
      personnelType === 'Pilot' &&
      homeLocIdByRegionalId.get(p.id) === block.locationId;

    // Koşul 2 Taşra pilotları: aynı ilin iki taşra pilotu asla aynı anda üssü boş bırakmaz;
    // kendi taşra illerinde her hafta en az 1 yerli pilot görev yerinde kalır.
    let tasraPriorityBonus = 0;
    if (isRegionalHomeDuty) {
      const cityPilots = kosul2PilotsByLocId.get(block.locationId) || [];
      const idxInCity = cityPilots.findIndex(cp => cp.id === p.id);
      const otherCityPilots = cityPilots.filter(cp => cp.id !== p.id);
      const cityPartnerAbsentOnRange =
        otherCityPilots.length > 0 &&
        dateRange(block.blockStart, block.blockEnd).some(d =>
          otherCityPilots.every(other => {
            const k = occupancy.get(other.id)?.get(d);
            if (k === 'FMI' || k === 'STANDBY_ANKARA') return true;
            if (k === 'GOREV') {
              return !assignments.some(
                a =>
                  a.personnelId === other.id &&
                  a.type === 'GOREV' &&
                  a.locationId === block.locationId &&
                  a.startDate <= d &&
                  a.endDate >= d
              );
            }
            return Boolean(tasraOffReserveByPerson.get(other.id)?.has(d) || hasExcuseConflict(other.id, d, d));
          })
        );

      const offDaysSoFar = getTasraOffDaysBefore(p.id, block.blockStart);
      const pTargetSb = getPersonTasraStandbyTarget(p.id);
      const pSoftDutyCap = getTasraSoftDutyCapDays(p.id);
      if (cityPartnerAbsentOnRange) {
        tasraPriorityBonus = -60.0;
      } else if (offDaysSoFar >= pTargetSb || currentAssigned + blockLen <= pSoftDutyCap) {
        tasraPriorityBonus = mesaiInfo.freeStreakDays >= 7 || offDaysSoFar >= pTargetSb ? -40.0 : -25.0;
      } else if (
        block.blockEnd >= seasonEnd &&
        (currentAssigned < pSoftDutyCap || blockLen <= 6) &&
        currentAssigned + blockLen <= pSoftDutyCap + 7
      ) {
        tasraPriorityBonus = -30.0;
      } else {
        tasraPriorityBonus = 8.0;
      }

      if (block.isFirstWave && idxInCity >= 0 && cityPilots.length >= 2) {
        const wantsShort = blockLen <= halfRotationDays;
        if ((idxInCity === 1 && wantsShort) || (idxInCity === 0 && !wantsShort)) {
          tasraPriorityBonus -= 5.0;
        }
      }
    }

    // Tüm pilotlar için kapasiteye duyarlı yumuşak 1 haftalık (7 gün) Ankara Mesai boşluğu tercihi
    // (Sıkı filolarda örn. AT-802'de asla zorlayıcı değildir; boşluk varsa 7 günlük mesai dinlenmesi verir)
    let softMesaiSpacingScore = 0;
    if (personnelType === 'Pilot' && !isRegionalHomeDuty) {
      if (mesaiInfo.endedWith === 'FMI' && mesaiInfo.freeStreakDays < 7) {
        softMesaiSpacingScore = 0.42 * ((7 - mesaiInfo.freeStreakDays) / 7);
      } else if (mesaiInfo.freeStreakDays >= 14) {
        softMesaiSpacingScore = -0.35;
      } else if (mesaiInfo.freeStreakDays >= 7) {
        softMesaiSpacingScore = -0.18;
      }
    }

    // Merkez Amirlik/ikincil rol pilotları saha görevine seçilirken aynı Bell-429 amirliğinde Taşra pilotu varsa
    // hafif bir tercih ile Merkez üyesinin Ankara nöbetini korumasına yardımcı ol (ana katsayı dengesini bozmadan)
    let amirlikMarginPenalty = 0;
    if (
      isBell429Kosul2 &&
      personnelType === 'Pilot' &&
      !isRegionalHomeDuty &&
      !homeLocIdByRegionalId.has(p.id) &&
      p.amirlik
    ) {
      const sameAmirlik = amirlikMembersByKey.get(p.amirlik) || [];
      const hasTasraColleague = sameAmirlik.some(other => homeLocIdByRegionalId.has(other.id));
      if (hasTasraColleague) {
        const otherMerkezMembers = sameAmirlik.filter(
          other => other.id !== p.id && !homeLocIdByRegionalId.has(other.id)
        );
        if (otherMerkezMembers.length > 0) {
          const effFmi = fmiDays > 0 ? minDateStr(addDays(block.blockEnd, fmiDays), seasonEnd) : block.blockEnd;
          let merkezZeroDays = 0;
          for (const d of dateRange(block.blockStart, effFmi)) {
            const merkezInAnkara = otherMerkezMembers.filter(other =>
              isPhysicallyInAnkaraMesai(other.id, d)
            ).length;
            if (merkezInAnkara === 0) merkezZeroDays += 1;
          }
          if (merkezZeroDays > 0) {
            const b60Budget = b60BudgetByAmirlik.get(p.amirlik) || 0;
            if (b60Budget > 0) {
              let usedB60Days = 0;
              for (const sd of allSeasonDatesForAmirlik) {
                if (!sameAmirlik.some(m => isPhysicallyInAnkaraMesai(m.id, sd))) {
                  usedB60Days += 1;
                }
              }
              const remainingB60 = Math.max(0, b60Budget - usedB60Days);
              amirlikMarginPenalty =
                merkezZeroDays <= remainingB60
                  ? 0
                  : 14.0 + (merkezZeroDays - remainingB60) * 2.0;
            } else if (!dbyIdSet.has(p.id)) {
              amirlikMarginPenalty =
                completionRatio < 0.8 ? 2.5 : 22.0 + merkezZeroDays * 2.0;
            }
          }
        }
      }
    }

    return (
      tasraPriorityBonus +
      softMesaiSpacingScore +
      amirlikMarginPenalty +
      completionRatio +
      overshootPenalty +
      factorBonus +
      restScore +
      locationVarietyScore +
      orderScore
    );
  };

  interface FilterTier {
    allowExperience: (p: Personnel, cat: SlotCategory) => boolean;
    respectFirstWaveProtection: boolean;
    respectAnkaraReserve: boolean;
    respectSupportReserve: boolean;
    respectTasraReserve: boolean;
    respectSecondaryRoleAnkara: boolean;
    respectGroupAnkaraPresence: boolean;
    respectStandbyTeam: boolean;
    respectPoolRestriction: boolean;
    allowPartial: boolean;
    relaxedMinChunk?: boolean;
  }

  const pickCandidate = (
    block: PendingShiftBlock
  ): { person: Personnel; actualEnd: string } | null => {
    const matchesExact = (p: Personnel, cat: SlotCategory): boolean => {
      if (cat === 'MIXED') return true;
      if (personnelType === 'Uçuş Teknisyeni' && !supportsNewSplit) return true;
      if (cat === 'EXP') return p.experience === 'Tecrübeli';
      return p.experience === 'Yeni';
    };

    const matchesWithNF = (p: Personnel, cat: SlotCategory): boolean => {
      if (matchesExact(p, cat)) return true;
      return p.experience === 'N/F';
    };

    const tiers: FilterTier[] = [
      // Strict tiers: all constraints active
      {
        allowExperience: matchesExact,
        respectFirstWaveProtection: true,
        respectAnkaraReserve: true,
        respectSupportReserve: true,
        respectTasraReserve: true,
        respectSecondaryRoleAnkara: true,
        respectGroupAnkaraPresence: true,
        respectStandbyTeam: true,
        respectPoolRestriction: true,
        allowPartial: false,
      },
      {
        allowExperience: matchesWithNF,
        respectFirstWaveProtection: true,
        respectAnkaraReserve: true,
        respectSupportReserve: true,
        respectTasraReserve: true,
        respectSecondaryRoleAnkara: true,
        respectGroupAnkaraPresence: true,
        respectStandbyTeam: true,
        respectPoolRestriction: true,
        allowPartial: false,
      },
      {
        allowExperience: matchesWithNF,
        respectFirstWaveProtection: false,
        respectAnkaraReserve: true,
        respectSupportReserve: true,
        respectTasraReserve: true,
        respectSecondaryRoleAnkara: true,
        respectGroupAnkaraPresence: true,
        respectStandbyTeam: true,
        respectPoolRestriction: true,
        allowPartial: false,
      },
      {
        allowExperience: () => true,
        respectFirstWaveProtection: true,
        respectAnkaraReserve: true,
        respectSupportReserve: true,
        respectTasraReserve: true,
        respectSecondaryRoleAnkara: true,
        respectGroupAnkaraPresence: true,
        respectStandbyTeam: true,
        respectPoolRestriction: true,
        allowPartial: false,
      },
      {
        allowExperience: () => true,
        respectFirstWaveProtection: false,
        respectAnkaraReserve: true,
        respectSupportReserve: true,
        respectTasraReserve: true,
        respectSecondaryRoleAnkara: true,
        respectGroupAnkaraPresence: true,
        respectStandbyTeam: true,
        respectPoolRestriction: true,
        allowPartial: false,
      },
      // Prefer keeping whole blocks (e.g. 5-day support) intact over relaxing 1-day post-FMI reserve before partial splitting
      {
        allowExperience: matchesWithNF,
        respectFirstWaveProtection: false,
        respectAnkaraReserve: false,
        respectSupportReserve: true,
        respectTasraReserve: true,
        respectSecondaryRoleAnkara: true,
        respectGroupAnkaraPresence: true,
        respectStandbyTeam: true,
        respectPoolRestriction: true,
        allowPartial: false,
      },
      {
        allowExperience: () => true,
        respectFirstWaveProtection: false,
        respectAnkaraReserve: false,
        respectSupportReserve: true,
        respectTasraReserve: true,
        respectSecondaryRoleAnkara: true,
        respectGroupAnkaraPresence: true,
        respectStandbyTeam: true,
        respectPoolRestriction: true,
        allowPartial: false,
      },
      // Whole-block fallbacks before ANY 7-day aligned split (NEVER split mid-week off Thursday)
      {
        allowExperience: () => true,
        respectFirstWaveProtection: false,
        respectAnkaraReserve: false,
        respectSupportReserve: false,
        respectTasraReserve: true,
        respectSecondaryRoleAnkara: true,
        respectGroupAnkaraPresence: true,
        respectStandbyTeam: true,
        respectPoolRestriction: true,
        allowPartial: false,
      },
      {
        allowExperience: () => true,
        respectFirstWaveProtection: false,
        respectAnkaraReserve: false,
        respectSupportReserve: false,
        respectTasraReserve: false,
        respectSecondaryRoleAnkara: true,
        respectGroupAnkaraPresence: true,
        respectStandbyTeam: false,
        respectPoolRestriction: true,
        allowPartial: false,
      },
      {
        allowExperience: () => true,
        respectFirstWaveProtection: false,
        respectAnkaraReserve: false,
        respectSupportReserve: false,
        respectTasraReserve: false,
        respectSecondaryRoleAnkara: true,
        respectGroupAnkaraPresence: false,
        respectStandbyTeam: false,
        respectPoolRestriction: false,
        allowPartial: false,
      },
      // Emergency 7G-aligned (Thursday-to-Wednesday) fallback if whole 14G is impossible
      {
        allowExperience: matchesWithNF,
        respectFirstWaveProtection: false,
        respectAnkaraReserve: true,
        respectSupportReserve: true,
        respectTasraReserve: true,
        respectSecondaryRoleAnkara: true,
        respectGroupAnkaraPresence: true,
        respectStandbyTeam: true,
        respectPoolRestriction: true,
        allowPartial: true,
      },
      {
        allowExperience: () => true,
        respectFirstWaveProtection: false,
        respectAnkaraReserve: false,
        respectSupportReserve: false,
        respectTasraReserve: false,
        respectSecondaryRoleAnkara: true,
        respectGroupAnkaraPresence: false,
        respectStandbyTeam: false,
        respectPoolRestriction: false,
        allowPartial: true,
      },
    ];

    for (const tier of tiers) {
      // Ankara 1/2 Bekleme (AB1 / AB2) MUST NEVER split mid-week across 2 people
      if (block.isAnkaraStandby && tier.allowPartial) {
        continue;
      }
      // In Koşul 2, regional base pilots/techs must NEVER be placed on Ankara 1/2 Bekleme in blockQueue
      if (!tier.respectPoolRestriction && block.isAnkaraStandby && isBell429Kosul2) {
        continue;
      }

      const candidates: Array<{ person: Personnel; actualEnd: string; spanDays: number; score: number }> = [];

      for (const p of personnel) {
        if (studentPilotIdSet.has(p.id)) continue;
        if (department === 'TÜMÜ' && block.fleetUnit) {
          const pUnit = resolvePersonnelUnit(p);
          if (pUnit !== 'Diğer' && pUnit !== block.fleetUnit) {
            continue;
          }
        }
        if (!tier.allowExperience(p, block.category)) continue;

        const regionalHomeLocId =
          isBell429Kosul2 && personnelType === 'Pilot'
            ? homeLocIdByRegionalId.get(p.id)
            : undefined;
        if (
          regionalHomeLocId &&
          !block.isAnkaraStandby &&
          !block.isSupportDuty &&
          block.locationId !== regionalHomeLocId &&
          tier.respectPoolRestriction
        ) {
          continue;
        }

        if (
          (tier.respectPoolRestriction || (block.isAnkaraStandby && isBell429Kosul2)) &&
          block.allowedPool === 'ANKARA_ONLY' &&
          kosul2RegionalPilotIds.has(p.id)
        ) {
          continue;
        }

        if (
          tier.respectStandbyTeam &&
          block.isAnkaraStandby &&
          validStandbyIdSet.size > 0 &&
          !validStandbyIdSet.has(p.id)
        ) {
          continue;
        }

        if (violatesDbyFirstWeek(p.id, block.blockStart)) {
          continue;
        }

        if (
          tier.respectFirstWaveProtection &&
          conditions.protectSpecialRolesOnFirstShift &&
          block.isFirstWave &&
          !block.isAnkaraStandby &&
          !homeLocIdByRegionalId.has(p.id) &&
          !(isBell429Kosul2 && department === 'TÜMÜ' && personnelType === 'Pilot' && p.amirlik === 'Harekat Amirliği') &&
          (Number(p.workloadFactor) || 1.0) < 1.0
        ) {
          continue;
        }

        const blockHitsTasraMesaiInSecondHalf =
          Boolean(regionalHomeLocId) &&
          !block.isAnkaraStandby &&
          diffDaysInclusive(block.blockStart, block.blockEnd) >= 12 &&
          (() => {
            const tSet = tasraMesaiReserveByPerson.get(p.id);
            if (!tSet || tSet.size === 0) return false;
            const midDay = addDays(block.blockStart, 6);
            const hasFirstHalf = dateRange(block.blockStart, midDay).some(d => tSet.has(d));
            const hasSecondHalf = dateRange(addDays(midDay, 1), block.blockEnd).some(d => tSet.has(d));
            return !hasFirstHalf && hasSecondHalf;
          })();
        const tasraQuotaAlreadyUsed =
          Boolean(regionalHomeLocId) &&
          getTasraOffDaysBefore(p.id, block.blockStart) >= getPersonTasraStandbyTarget(p.id);
        const tasraAlreadyRested7 =
          Boolean(regionalHomeLocId) &&
          (tasraQuotaAlreadyUsed ||
            getPostFmiMesaiInfo(p.id, block.blockStart).freeStreakDays >= 7 ||
            blockHitsTasraMesaiInSecondHalf);
        const effectiveRespectTasra = tier.respectTasraReserve && !tasraAlreadyRested7;

        if (!tier.allowPartial) {
          if (hasExcuseConflict(p.id, block.blockStart, block.blockEnd)) {
            continue;
          }
          if (violatesDbyNoOverlap(p.id, block.blockStart, block.blockEnd)) {
            continue;
          }
          if (
            violatesHealthNoOverlap(
              p.id,
              block.blockStart,
              block.blockEnd,
              block.isAnkaraStandby,
              block.locationId
            )
          ) {
            continue;
          }
          if (
            !isFreeForRange(
              p.id,
              block.blockStart,
              block.blockEnd,
              tier.respectAnkaraReserve,
              tier.respectSupportReserve,
              effectiveRespectTasra,
              effectiveRespectTasra && !block.isAnkaraStandby
            )
          ) {
            continue;
          }
          const isMandatoryTasraHomeLocal =
            isBell429Kosul2 &&
            personnelType === 'Pilot' &&
            Boolean(regionalHomeLocId) &&
            !block.isAnkaraStandby &&
            !block.isSupportDuty &&
            block.locationId === regionalHomeLocId &&
            (() => {
              const cityPilots = kosul2PilotsByLocId.get(block.locationId) || [];
              const otherCityPilots = cityPilots.filter(cp => cp.id !== p.id);
              if (otherCityPilots.length === 0) return true;
              return dateRange(block.blockStart, block.blockEnd).some(d =>
                otherCityPilots.every(other =>
                  !assignments.some(
                    a =>
                      a.personnelId === other.id &&
                      a.type === 'GOREV' &&
                      a.locationId === block.locationId &&
                      a.startDate <= d &&
                      a.endDate >= d
                  )
                )
              );
            })();
          if (
            !isMandatoryTasraHomeLocal &&
            (tier.respectGroupAnkaraPresence || tier.respectSecondaryRoleAnkara) &&
            !preservesGroupAnkaraPresence(
              p.id,
              block,
              block.blockEnd,
              !tier.respectGroupAnkaraPresence
            )
          ) {
            continue;
          }
          candidates.push({
            person: p,
            actualEnd: block.blockEnd,
            spanDays: diffDaysInclusive(block.blockStart, block.blockEnd),
            score: scoreCandidate(p, block),
          });
        } else {
          let maxFreeEnd = getMaxFreeEndFrom(
            p.id,
            block.blockStart,
            block.blockEnd,
            tier.respectAnkaraReserve,
            tier.respectSupportReserve,
            effectiveRespectTasra,
            effectiveRespectTasra && !block.isAnkaraStandby
          );
          if (!maxFreeEnd) continue;
          const rawSpan = diffDaysInclusive(block.blockStart, maxFreeEnd);
          const blockSpan = diffDaysInclusive(block.blockStart, block.blockEnd);
          // Perşembe kuralı: Kısmi bölünmelerde dahi görev bitişi yalnızca tam 7 günlük haftaya yuvarlanır (asla 5G/9G/12G olmaz)
          if (maxFreeEnd < block.blockEnd) {
            const alignedWeeks = Math.floor(rawSpan / 7);
            if (alignedWeeks < 1) continue;
            maxFreeEnd = addDays(block.blockStart, alignedWeeks * 7 - 1);
          }
          if (hasExcuseConflict(p.id, block.blockStart, maxFreeEnd)) {
            continue;
          }
          if (violatesDbyNoOverlap(p.id, block.blockStart, maxFreeEnd)) {
            continue;
          }
          if (
            violatesHealthNoOverlap(
              p.id,
              block.blockStart,
              maxFreeEnd,
              block.isAnkaraStandby,
              block.locationId
            )
          ) {
            continue;
          }
          const spanDays = diffDaysInclusive(block.blockStart, maxFreeEnd);
          const remainderDays = maxFreeEnd < block.blockEnd ? blockSpan - spanDays : 0;
          const minChunkFloor = block.isAnkaraStandby ? 7 : Math.max(7, halfRotationDays);
          if (spanDays < Math.min(blockSpan, minChunkFloor)) {
            continue;
          }
          if (remainderDays > 0 && remainderDays < minChunkFloor) {
            continue;
          }
          const isMandatoryTasraHomeLocalP =
            isBell429Kosul2 &&
            personnelType === 'Pilot' &&
            Boolean(regionalHomeLocId) &&
            !block.isAnkaraStandby &&
            !block.isSupportDuty &&
            block.locationId === regionalHomeLocId &&
            (() => {
              const cityPilots = kosul2PilotsByLocId.get(block.locationId) || [];
              const otherCityPilots = cityPilots.filter(cp => cp.id !== p.id);
              if (otherCityPilots.length === 0) return true;
              return dateRange(block.blockStart, maxFreeEnd).some(d =>
                otherCityPilots.every(other =>
                  !assignments.some(
                    a =>
                      a.personnelId === other.id &&
                      a.type === 'GOREV' &&
                      a.locationId === block.locationId &&
                      a.startDate <= d &&
                      a.endDate >= d
                  )
                )
              );
            })();
          if (
            !isMandatoryTasraHomeLocalP &&
            (tier.respectGroupAnkaraPresence || tier.respectSecondaryRoleAnkara) &&
            !preservesGroupAnkaraPresence(
              p.id,
              block,
              maxFreeEnd,
              !tier.respectGroupAnkaraPresence
            )
          ) {
            continue;
          }
          candidates.push({
            person: p,
            actualEnd: maxFreeEnd,
            spanDays,
            score: scoreCandidate(p, block),
          });
        }
      }

      if (candidates.length > 0) {
        candidates.sort((a, b) => {
          if (tier.allowPartial && a.spanDays !== b.spanDays) {
            return b.spanDays - a.spanDays;
          }
          return a.score - b.score;
        });
        return { person: candidates[0].person, actualEnd: candidates[0].actualEnd };
      }
    }

    return null;
  };

  // 4. Process Chronological Shift Queue
  while (blockQueue.length > 0) {
    const block = blockQueue.shift()!;
    if (block.blockEnd < block.blockStart) continue;
    if (
      block.isAnkaraStandby &&
      diffDaysInclusive(block.blockStart, block.blockEnd) < 2 &&
      block.blockEnd < seasonEnd
    ) {
      continue;
    }

    // Lockstep Taşra AB/Off haftalarını İlk Hafta'da gerçekten 1 hafta (7G) açılış yapan pilota hizala
    if (
      !tasraLockstepSyncedAfterWeek1 &&
      isBell429Kosul2 &&
      personnelType === 'Pilot' &&
      block.blockStart > firstWeekEnd
    ) {
      tasraLockstepSyncedAfterWeek1 = true;
      kosul2PilotsByLocId.forEach((locPilots, locId) => {
        if (locPilots.length < 2) return;
        const shortOpener = locPilots.find(lp =>
          assignments.some(
            a =>
              a.personnelId === lp.id &&
              a.type === 'GOREV' &&
              a.locationId === locId &&
              a.startDate <= firstWeekEnd &&
              diffDaysInclusive(a.startDate, a.endDate) <= halfRotationDays
          )
        );
        if (shortOpener) {
          assignTasraOffWeeksForCity(locId, locPilots, shortOpener.id);
        }
      });
    }

    const chosen = pickCandidate(block);
    if (!chosen) {
      // Perşembe başlangıç kuralı asla esnetilemez; gün gün ileri kaydırma yapılmaz.
      continue;
    }

    const { person, actualEnd } = chosen;

    markRange(
      person.id,
      block.blockStart,
      actualEnd,
      block.isAnkaraStandby ? 'STANDBY_ANKARA' : 'GOREV'
    );
    assignments.push({
      id: crypto.randomUUID(),
      personnelId: person.id,
      locationId: block.locationId,
      startDate: block.blockStart,
      endDate: actualEnd,
      type: 'GOREV',
      isSupportDuty: block.isSupportDuty || undefined,
      note: block.isAnkaraStandby
        ? `${block.locationName} (Ankara İçi 7 Gün)`
        : block.isSupportDuty
        ? `${block.locationName} · Bell-429 Dış Görev Destekleme`
        : `${block.locationName} Görevi`,
    });

    const dutyDays = diffDaysInclusive(block.blockStart, actualEnd);
    if (block.isAnkaraStandby) {
      assignedStandbyDays.set(person.id, (assignedStandbyDays.get(person.id) || 0) + dutyDays);
      lastStandbyEndByPerson.set(person.id, actualEnd);
    } else if (block.isSupportDuty) {
      assignedSupportDays.set(person.id, (assignedSupportDays.get(person.id) || 0) + dutyDays);
      lastDutyEndByPerson.set(person.id, actualEnd);
    } else {
      assignedFieldDays.set(person.id, (assignedFieldDays.get(person.id) || 0) + dutyDays);
      assignedFieldPeriods.set(person.id, (assignedFieldPeriods.get(person.id) || 0) + 1);
      lastDutyEndByPerson.set(person.id, actualEnd);
      lastLocationByPerson.set(person.id, block.locationId);
    }

    const pVisits = locationVisits.get(person.id);
    if (pVisits) {
      pVisits.set(block.locationId, (pVisits.get(block.locationId) || 0) + 1);
    }

    // Place FMI rest & mandatory Ankara reserve only after field/support deployment (not Ankara standby)
    if (!block.isAnkaraStandby) {
      const dutyFmiDays = block.isSupportDuty && useTechSupport4DayFmi ? 4 : fmiDays;
      const joinMonday = Boolean(block.isSupportDuty && useTechSupport4DayFmi);
      placeFmiAfterDuty(person.id, actualEnd, dutyFmiDays);
      markAnkaraReserveAfterDuty(person.id, actualEnd, dutyFmiDays, joinMonday);
    }

    if (actualEnd < block.blockEnd) {
      const remainderStart = addDays(actualEnd, 1);
      if (remainderStart <= block.blockEnd) {
        blockQueue.push({
          ...block,
          blockStart: remainderStart,
          isFirstWave: false,
        });
        sortQueue();
      }
    }
  }

  onProgress?.({
    percent: 84,
    stage: '1.0 / 1.0 personel arasında eşit görev dağılımı optimize ediliyor...',
  });
  await yieldToUI(35);

  // 5. Post-Scheduling Equalization Pass for 1.0 / 1.0 Personnel (Field, Support, & Standby separately)
  if (equalizeStandard) {
    type EqDutyCategory = 'FIELD' | 'STANDBY' | 'SUPPORT';
    const isStandbyAssignment = (a: RosterAssignment): boolean =>
      Boolean(a.locationId && standbyLocationIds.has(a.locationId));

    const getAssignmentCategory = (a: RosterAssignment): EqDutyCategory => {
      if (isStandbyAssignment(a)) return 'STANDBY';
      if (a.isSupportDuty) return 'SUPPORT';
      return 'FIELD';
    };

    const getDutyFmiDays = (isStandby: boolean, isSupport: boolean): number => {
      if (isStandby) return 0;
      if (isSupport && useTechSupport4DayFmi) return 4;
      return fmiDays;
    };

    const getEffectiveMetric = (personId: string, cat: EqDutyCategory): number => {
      const p = personById.get(personId);
      const prev =
        cat === 'FIELD' && conditions.includePreviousDutyBalance && p
          ? Number(p.previousDutyDays) || 0
          : 0;
      const duty = assignments
        .filter(
          a =>
            a.personnelId === personId &&
            a.type === 'GOREV' &&
            getAssignmentCategory(a) === cat
        )
        .reduce((sum, a) => sum + diffDaysInclusive(a.startDate, a.endDate), 0);
      return duty + prev;
    };

    const rebuildOccupancyFor = (personId: string) => {
      const map = new Map<string, OccupancyKind>();
      const reserve = new Set<string>();
      const supReserve = new Set<string>();
      for (const a of assignments) {
        if (a.personnelId !== personId) continue;
        const isStandby = isStandbyAssignment(a);
        const isSupport = Boolean(a.isSupportDuty);
        const kind: OccupancyKind =
          a.type === 'FMI'
            ? 'FMI'
            : isStandby
            ? 'STANDBY_ANKARA'
            : 'GOREV';
        for (const day of dateRange(a.startDate, a.endDate)) {
          map.set(day, kind);
        }
        const durFmi = getDutyFmiDays(isStandby, isSupport);
        const joinMonday = !isStandby && isSupport && useTechSupport4DayFmi;
        if (
          kind === 'GOREV' &&
          !isStandby &&
          (joinMonday || (requireAnkaraAfterFmi && minAnkaraDaysAfterFmi > 0)) &&
          a.endDate < seasonEnd
        ) {
          const ankStart = addDays(a.endDate, durFmi + 1);
          if (ankStart <= seasonEnd) {
            const rawEnd = joinMonday
              ? getSupportMondayReserveEnd(ankStart)
              : addDays(ankStart, minAnkaraDaysAfterFmi - 1);
            const ankEnd = minDateStr(rawEnd, seasonEnd);
            const targetSet = joinMonday ? supReserve : reserve;
            for (const day of dateRange(ankStart, ankEnd)) {
              targetSet.add(day);
            }
          }
        }
      }
      occupancy.set(personId, map);
      ankaraReserve.set(personId, reserve);
      supportMondayReserve.set(personId, supReserve);
    };

    const canAcceptDutyRange = (
      personId: string,
      dutyStart: string,
      dutyEnd: string,
      dutyCategory: EqDutyCategory,
      ignoreAssignmentIds: Set<string>,
      targetLocationId?: string
    ): boolean => {
      const isStandbyDuty = dutyCategory === 'STANDBY';
      const isSupportDuty = dutyCategory === 'SUPPORT';
      if (studentPilotIdSet.has(personId)) {
        return false;
      }
      if (department === 'TÜMÜ' && targetLocationId) {
        const personObj = personById.get(personId);
        const locObj = locById.get(targetLocationId) || { id: targetLocationId };
        if (personObj) {
          const pUnit = resolvePersonnelUnit(personObj);
          const lUnit = resolveLocationFleetUnit(locObj, department);
          if (pUnit !== 'Diğer' && pUnit !== lUnit) {
            return false;
          }
        }
      }
      if (isStandbyDuty && validStandbyIdSet.size > 0 && !validStandbyIdSet.has(personId)) {
        return false;
      }
      if ((isStandbyDuty || isSupportDuty) && isBell429Kosul2 && kosul2RegionalPilotIds.has(personId)) {
        return false;
      }
      const regionalHomeLocId =
        isBell429Kosul2 && personnelType === 'Pilot'
          ? homeLocIdByRegionalId.get(personId)
          : undefined;
      if (
        regionalHomeLocId &&
        !isStandbyDuty &&
        !isSupportDuty &&
        targetLocationId &&
        targetLocationId !== regionalHomeLocId
      ) {
        return false;
      }
      const tasraReserve = tasraMesaiReserveByPerson.get(personId);
      if (tasraReserve) {
        for (const day of dateRange(dutyStart, dutyEnd)) {
          if (tasraReserve.has(day)) return false;
        }
      }
      const otherAssignments = assignments.filter(
        a => a.personnelId === personId && !ignoreAssignmentIds.has(a.id || '')
      );
      const busy = new Set<string>();
      const reserve = new Set<string>();

      for (const a of otherAssignments) {
        for (const day of dateRange(a.startDate, a.endDate)) {
          busy.add(day);
        }
        const isOtherStandby = isStandbyAssignment(a);
        const isOtherSupport = Boolean(a.isSupportDuty);
        const otherFmi = getDutyFmiDays(isOtherStandby, isOtherSupport);
        const otherJoinMon = !isOtherStandby && isOtherSupport && useTechSupport4DayFmi;
        if (
          a.type === 'GOREV' &&
          !isOtherStandby &&
          (otherJoinMon || (requireAnkaraAfterFmi && minAnkaraDaysAfterFmi > 0)) &&
          a.endDate < seasonEnd
        ) {
          const ankStart = addDays(a.endDate, otherFmi + 1);
          if (ankStart <= seasonEnd) {
            const rawEnd = otherJoinMon
              ? getSupportMondayReserveEnd(ankStart)
              : addDays(ankStart, minAnkaraDaysAfterFmi - 1);
            const ankEnd = minDateStr(rawEnd, seasonEnd);
            for (const day of dateRange(ankStart, ankEnd)) {
              reserve.add(day);
            }
          }
        }
      }

      if (hasExcuseConflict(personId, dutyStart, dutyEnd)) {
        return false;
      }
      if (violatesDbyFirstWeek(personId, dutyStart)) {
        return false;
      }
      if (enforceDbyNoOverlap && dbyIdSet.has(personId) && dbyIdSet.size >= 2) {
        for (const otherId of dbyIdSet) {
          if (otherId === personId) continue;
          for (const a of assignments) {
            if (a.personnelId !== otherId || a.type !== 'GOREV' || ignoreAssignmentIds.has(a.id || '')) continue;
            if (a.startDate <= dutyEnd && a.endDate >= dutyStart) return false;
          }
        }
      }
      if (
        violatesHealthNoOverlap(
          personId,
          dutyStart,
          dutyEnd,
          isStandbyDuty,
          targetLocationId,
          ignoreAssignmentIds
        )
      ) {
        return false;
      }

      for (const day of dateRange(dutyStart, dutyEnd)) {
        if (busy.has(day) || reserve.has(day)) return false;
      }

      const incomingFmi = getDutyFmiDays(isStandbyDuty, isSupportDuty);
      const incomingJoinMon = !isStandbyDuty && isSupportDuty && useTechSupport4DayFmi;

      if (!isStandbyDuty && incomingFmi > 0 && dutyEnd < seasonEnd) {
        const fmiStart = addDays(dutyEnd, 1);
        const fmiEnd = minDateStr(addDays(dutyEnd, incomingFmi), seasonEnd);
        for (const a of otherAssignments) {
          if (a.type === 'GOREV' || a.type === 'FMI') {
            if (a.startDate <= fmiEnd && a.endDate >= fmiStart) return false;
          }
        }
      }

      if (
        !isStandbyDuty &&
        (incomingJoinMon || (requireAnkaraAfterFmi && minAnkaraDaysAfterFmi > 0)) &&
        dutyEnd < seasonEnd
      ) {
        const ankStart = addDays(dutyEnd, incomingFmi + 1);
        if (ankStart <= seasonEnd) {
          const rawEnd = incomingJoinMon
            ? getSupportMondayReserveEnd(ankStart)
            : addDays(ankStart, minAnkaraDaysAfterFmi - 1);
          const ankEnd = minDateStr(rawEnd, seasonEnd);
          for (const a of otherAssignments) {
            if (a.type === 'GOREV' && a.startDate <= ankEnd && a.endDate >= ankStart) {
              return false;
            }
          }
        }
      }

      if (!isStandbyDuty) {
        if (!preservesSecondaryRoleAnkara(personId, dutyStart, dutyEnd, false, isSupportDuty)) {
          return false;
        }
        const customPartners = ankaraPartnersByPersonId.get(personId);
        if (customPartners && customPartners.length > 0) {
          const checkEnd =
            incomingFmi > 0 ? minDateStr(addDays(dutyEnd, incomingFmi), seasonEnd) : dutyEnd;
          for (const partnerId of customPartners) {
            for (const day of dateRange(dutyStart, checkEnd)) {
              if (!isPhysicallyInAnkaraMesai(partnerId, day)) return false;
            }
          }
        }
      }

      return true;
    };

    const removeFmiImmediatelyAfter = (
      personId: string,
      dutyEnd: string,
      customFmiDays = fmiDays
    ): RosterAssignment[] => {
      const span = Math.max(fmiDays, customFmiDays);
      if (span <= 0 || dutyEnd >= seasonEnd) return [];
      const fmiStart = addDays(dutyEnd, 1);
      const fmiMaxEnd = minDateStr(addDays(dutyEnd, span), seasonEnd);
      const removed: RosterAssignment[] = [];
      for (let i = assignments.length - 1; i >= 0; i--) {
        const a = assignments[i];
        if (
          a.personnelId === personId &&
          a.type === 'FMI' &&
          a.startDate >= fmiStart &&
          a.endDate <= fmiMaxEnd
        ) {
          removed.push(a);
          assignments.splice(i, 1);
        }
      }
      return removed;
    };

    const addFmiAfter = (personId: string, dutyEnd: string, customFmiDays = fmiDays) => {
      if (customFmiDays <= 0 || dutyEnd >= seasonEnd) return;
      const fmiStart = addDays(dutyEnd, 1);
      const fmiMaxEnd = minDateStr(addDays(dutyEnd, customFmiDays), seasonEnd);
      const personBusy = new Set<string>();
      for (const a of assignments) {
        if (a.personnelId === personId) {
          for (const day of dateRange(a.startDate, a.endDate)) personBusy.add(day);
        }
      }
      let segStart: string | null = null;
      let prevDay = '';
      for (const day of dateRange(fmiStart, fmiMaxEnd)) {
        if (!personBusy.has(day)) {
          if (!segStart) segStart = day;
          prevDay = day;
        } else if (segStart) {
          assignments.push({
            id: crypto.randomUUID(),
            personnelId: personId,
            startDate: segStart,
            endDate: prevDay,
            type: 'FMI',
            note: 'Görev Sonrası FMI Dinlenme',
          });
          segStart = null;
        }
      }
      if (segStart) {
        assignments.push({
          id: crypto.randomUUID(),
          personnelId: personId,
          startDate: segStart,
          endDate: prevDay,
          type: 'FMI',
          note: 'Görev Sonrası FMI Dinlenme',
        });
      }
    };

    // Group 1.0 / 1.0 plain-role personnel (excluding Koşul 2 dedicated base personnel & secondary roles)
    const fieldPools: Personnel[][] = [];
    const sharedPools: Personnel[][] = [];
    const allStandard = personnel.filter(
      p =>
        isStandardOneToOnePerson(p) &&
        STANDARD_PLAIN_ROLES.has(p.role) &&
        !kosul2RegionalPilotIds.has(p.id) &&
        !studentPilotIdSet.has(p.id) &&
        !(typeof p.targetDutyDays === 'number' && !isNaN(p.targetDutyDays)) &&
        !ankaraPartnersByPersonId.has(p.id)
    );

    const pushPoolsByFleet = (sourceList: Personnel[], targetArr: Personnel[][]) => {
      if (department !== 'TÜMÜ') {
        if (sourceList.length >= 2) targetArr.push(sourceList);
        return;
      }
      const byUnit = new Map<string, Personnel[]>();
      for (const p of sourceList) {
        const u = resolvePersonnelUnit(p);
        const bucket = byUnit.get(u) || [];
        bucket.push(p);
        byUnit.set(u, bucket);
      }
      byUnit.forEach(group => {
        if (group.length >= 2) targetArr.push(group);
      });
    };

    pushPoolsByFleet(allStandard, sharedPools);

    if (personnelType === 'Pilot' || !supportsNewSplit) {
      pushPoolsByFleet(allStandard, fieldPools);
    } else {
      const expStd = allStandard.filter(p => p.experience === 'Tecrübeli');
      const newStd = allStandard.filter(p => p.experience === 'Yeni');
      const nfStd = allStandard.filter(p => p.experience === 'N/F');
      pushPoolsByFleet(expStd, fieldPools);
      pushPoolsByFleet(newStd, fieldPools);
      pushPoolsByFleet(nfStd, fieldPools);
    }

    const runEqualizePass = (
      pools: Personnel[][],
      dutyCategory: EqDutyCategory,
      minAllowedGap: number
    ) => {
      const isStandbyOnly = dutyCategory === 'STANDBY';
      const isSupportOnly = dutyCategory === 'SUPPORT';
      const dutyFmi = getDutyFmiDays(isStandbyOnly, isSupportOnly);

      for (const pool of pools) {
        for (let iter = 0; iter < 150; iter++) {
          const metrics = pool
            .map(p => ({ person: p, days: getEffectiveMetric(p.id, dutyCategory) }))
            .sort((a, b) => b.days - a.days);

          const highest = metrics[0];
          const lowest = metrics[metrics.length - 1];
          const gap = highest.days - lowest.days;
          if (gap <= minAllowedGap) break;

          let improved = false;

          for (let hi = 0; hi < metrics.length && !improved; hi++) {
            const donor = metrics[hi];
            if (donor.days - lowest.days <= minAllowedGap) break;

            for (let lo = metrics.length - 1; lo > hi && !improved; lo--) {
              const recipient = metrics[lo];
              const pairGap = donor.days - recipient.days;
              if (pairGap <= minAllowedGap) continue;

              const donorDuties = assignments
                .filter(
                  a =>
                    a.personnelId === donor.person.id &&
                    a.type === 'GOREV' &&
                    !a.isFixed &&
                    getAssignmentCategory(a) === dutyCategory
                )
                .sort(
                  (a, b) =>
                    diffDaysInclusive(b.startDate, b.endDate) -
                    diffDaysInclusive(a.startDate, a.endDate)
                );
              const recipDuties = assignments
                .filter(
                  a =>
                    a.personnelId === recipient.person.id &&
                    a.type === 'GOREV' &&
                    !a.isFixed &&
                    getAssignmentCategory(a) === dutyCategory
                )
                .sort(
                  (a, b) =>
                    diffDaysInclusive(a.startDate, a.endDate) -
                    diffDaysInclusive(b.startDate, b.endDate)
                );

              // Whole-block transfer (especially effective for 7-day Ankara Bekleme & 5-day support blocks)
              for (const dDuty of donorDuties) {
                const dLen = diffDaysInclusive(dDuty.startDate, dDuty.endDate);
                if (dLen <= pairGap - 1 || ((isStandbyOnly || isSupportOnly) && dLen <= pairGap)) {
                  const dRemovedFmi = isStandbyOnly
                    ? []
                    : removeFmiImmediatelyAfter(donor.person.id, dDuty.endDate, dutyFmi);
                  const canTake = canAcceptDutyRange(
                    recipient.person.id,
                    dDuty.startDate,
                    dDuty.endDate,
                    dutyCategory,
                    new Set(),
                    dDuty.locationId
                  );
                  if (canTake) {
                    dDuty.personnelId = recipient.person.id;
                    if (!isStandbyOnly) addFmiAfter(recipient.person.id, dDuty.endDate, dutyFmi);
                    rebuildOccupancyFor(donor.person.id);
                    rebuildOccupancyFor(recipient.person.id);
                    improved = true;
                    break;
                  } else {
                    assignments.push(...dRemovedFmi);
                  }
                }
              }
              if (improved) break;

              // 1-for-1 block swap where donor block is longer than recipient block
              for (const dDuty of donorDuties) {
                const dLen = diffDaysInclusive(dDuty.startDate, dDuty.endDate);

                for (const rDuty of recipDuties) {
                  const rLen = diffDaysInclusive(rDuty.startDate, rDuty.endDate);
                  const diffLen = dLen - rLen;
                  if (diffLen <= 0 || diffLen >= pairGap) continue;

                  const dRemovedFmi = isStandbyOnly
                    ? []
                    : removeFmiImmediatelyAfter(donor.person.id, dDuty.endDate, dutyFmi);
                  const rRemovedFmi = isStandbyOnly
                    ? []
                    : removeFmiImmediatelyAfter(recipient.person.id, rDuty.endDate, dutyFmi);
                  const ignoreIds = new Set<string>([dDuty.id || '', rDuty.id || '']);

                  const dCanTakeR = canAcceptDutyRange(
                    donor.person.id,
                    rDuty.startDate,
                    rDuty.endDate,
                    dutyCategory,
                    ignoreIds,
                    rDuty.locationId
                  );
                  const rCanTakeD = canAcceptDutyRange(
                    recipient.person.id,
                    dDuty.startDate,
                    dDuty.endDate,
                    dutyCategory,
                    ignoreIds,
                    dDuty.locationId
                  );

                  if (dCanTakeR && rCanTakeD) {
                    dDuty.personnelId = recipient.person.id;
                    rDuty.personnelId = donor.person.id;
                    if (!isStandbyOnly) addFmiAfter(recipient.person.id, dDuty.endDate, dutyFmi);
                    if (!isStandbyOnly) addFmiAfter(donor.person.id, rDuty.endDate, dutyFmi);
                    rebuildOccupancyFor(donor.person.id);
                    rebuildOccupancyFor(recipient.person.id);
                    improved = true;
                    break;
                  } else {
                    assignments.push(...dRemovedFmi, ...rRemovedFmi);
                  }
                }
                if (improved) break;
              }
              if (improved) break;
            }
          }

          if (!improved) break;
        }
      }
    };

    // Pass 5A: Equalize external field duties
    runEqualizePass(fieldPools, 'FIELD', 4);
    // Pass 5C: Equalize Bell-429 Dış Görev Destekleme (5-day support duties)
    if (assignments.some(a => a.isSupportDuty)) {
      runEqualizePass(sharedPools, 'SUPPORT', 5);
    }

    // Pass 5D: Workload-Factor Proportionality Alignment within each fleet unit (Field)
    // Ensures higher workloadFactor staff (e.g. 0.9 Personel / 0.8 Ekip Planlama / 0.7 Kalite / 1.0 Pilot)
    // do not fall below lower-factor colleagues (e.g. 0.5 DBY) or dramatically lag their own proportional target.
    {
      const canRecipMatchExp = (locId: string | undefined, donor: Personnel, recipient: Personnel): boolean => {
        if (!supportsNewSplit) return true;
        if (!locId) return true;
        const locObj = locById.get(locId);
        if (!locObj || resolveLocationFleetUnit(locObj, department) !== 'AT-802' || locObj.requiredMixed) {
          return true;
        }
        return (
          donor.experience === recipient.experience ||
          donor.experience === 'N/F' ||
          recipient.experience === 'Tecrübeli'
        );
      };

      const unitBuckets = new Map<string, Personnel[]>();
      for (const p of personnel) {
        if ((isBell429Kosul2 && tasraIdSet.has(p.id)) || studentPilotIdSet.has(p.id)) continue;
        if (typeof p.targetDutyDays === 'number' && !isNaN(p.targetDutyDays) && p.targetDutyDays >= 0) continue;
        if ((Number(p.workloadFactor) || 0) <= 0) continue;
        const u = department === 'TÜMÜ' ? resolvePersonnelUnit(p) : department;
        if (!unitBuckets.has(u)) unitBuckets.set(u, []);
        unitBuckets.get(u)!.push(p);
      }

      for (const group of unitBuckets.values()) {
        if (group.length < 2) continue;
        for (let iter = 0; iter < 80; iter++) {
          let changed = false;
          const entries = group.map(p => ({
            p,
            factor: Number(p.workloadFactor) ?? 1.0,
            field: getEffectiveMetric(p.id, 'FIELD'),
            target: Math.max(1, proportionalFieldTargetById.get(p.id) ?? stats.baseDutyDays * (Number(p.workloadFactor) ?? 1.0)),
          }));

          const minFactor07Plus = entries
            .filter(e => e.factor >= 0.65)
            .reduce((m, e) => Math.min(m, e.field), Number.POSITIVE_INFINITY);

          // Build donor->recipient pairs sorted by severity (factor inversion first, then proportional ratio skew)
          const candPairs: Array<{ donor: (typeof entries)[0]; recip: (typeof entries)[0]; severity: number }> = [];
          for (const a of entries) {
            for (const b of entries) {
              if (a.p.id === b.p.id) continue;
              const ratioA = a.field / a.target;
              const ratioB = b.field / b.target;
              const factorInversion =
                a.factor + 0.05 < b.factor &&
                (dbyIdSet.has(a.p.id) ? a.field >= b.field : a.field > b.field - (b.factor - a.factor >= 0.15 ? 2 : 0));
              const dbyReliefTransfer =
                a.factor <= 0.55 &&
                b.factor >= 0.65 &&
                a.field >= minFactor07Plus &&
                b.field < b.target + 14;
              const targetSkew =
                (ratioA - ratioB >= 0.16 && a.field >= a.target && b.field < b.target - 4 && (a.factor <= b.factor + 0.01 || ratioB < 0.85)) ||
                (a.factor <= b.factor + 0.01 && a.field >= a.target + 6 && b.field <= b.target - 8 && (a.field - a.target) - (b.field - b.target) >= 14);
              if (!factorInversion && !dbyReliefTransfer && !targetSkew) continue;
              const severity =
                (factorInversion ? 2000 + (b.factor - a.factor) * 100 + (a.field - b.field) : 0) +
                (dbyReliefTransfer ? 1200 + (b.target - b.field) : 0) +
                Math.round((ratioA - ratioB) * 100) +
                (b.target - b.field);
              candPairs.push({ donor: a, recip: b, severity });
            }
          }
          candPairs.sort((x, y) => y.severity - x.severity);

          for (const { donor, recip } of candPairs) {
            const wouldCreateReverseInversion = (movedDays: number) =>
              donor.factor >= recip.factor + 0.05 && donor.field - movedDays < recip.field + movedDays;

            const donorDuties = assignments
              .filter(
                a =>
                  a.personnelId === donor.p.id &&
                  a.type === 'GOREV' &&
                  !a.isFixed &&
                  getAssignmentCategory(a) === 'FIELD'
              )
              .sort(
                (a, b) =>
                  diffDaysInclusive(a.startDate, a.endDate) - diffDaysInclusive(b.startDate, b.endDate)
              );
            const recipDuties = assignments
              .filter(
                a =>
                  a.personnelId === recip.p.id &&
                  a.type === 'GOREV' &&
                  !a.isFixed &&
                  getAssignmentCategory(a) === 'FIELD'
              )
              .sort(
                (a, b) =>
                  diffDaysInclusive(a.startDate, a.endDate) - diffDaysInclusive(b.startDate, b.endDate)
              );

            // 1) Whole-block transfer donor -> recip
            for (const dDuty of donorDuties) {
              const dLen = diffDaysInclusive(dDuty.startDate, dDuty.endDate);
              if (wouldCreateReverseInversion(dLen)) continue;
              if (!canRecipMatchExp(dDuty.locationId, donor.p, recip.p)) continue;
              const dRemovedFmi = removeFmiImmediatelyAfter(donor.p.id, dDuty.endDate, fmiDays);
              const canTake = canAcceptDutyRange(
                recip.p.id,
                dDuty.startDate,
                dDuty.endDate,
                'FIELD',
                new Set(),
                dDuty.locationId
              );
              if (canTake) {
                dDuty.personnelId = recip.p.id;
                addFmiAfter(recip.p.id, dDuty.endDate, fmiDays);
                rebuildOccupancyFor(donor.p.id);
                rebuildOccupancyFor(recip.p.id);
                changed = true;
                break;
              } else {
                assignments.push(...dRemovedFmi);
              }
            }
            if (changed) break;

            // 2) Long-for-short swap donor's long duty <-> recip's shorter duty
            for (const dDuty of [...donorDuties].reverse()) {
              const dLen = diffDaysInclusive(dDuty.startDate, dDuty.endDate);
              if (!canRecipMatchExp(dDuty.locationId, donor.p, recip.p)) continue;
              for (const rDuty of recipDuties) {
                const rLen = diffDaysInclusive(rDuty.startDate, rDuty.endDate);
                if (dLen - rLen < 3) continue;
                if (wouldCreateReverseInversion(dLen - rLen)) continue;
                if (!canRecipMatchExp(rDuty.locationId, recip.p, donor.p)) continue;
                const dRemovedFmi = removeFmiImmediatelyAfter(donor.p.id, dDuty.endDate, fmiDays);
                const rRemovedFmi = removeFmiImmediatelyAfter(recip.p.id, rDuty.endDate, fmiDays);
                const ignoreIds = new Set<string>([dDuty.id || '', rDuty.id || '']);
                const dCanTakeR = canAcceptDutyRange(
                  donor.p.id,
                  rDuty.startDate,
                  rDuty.endDate,
                  'FIELD',
                  ignoreIds,
                  rDuty.locationId
                );
                const rCanTakeD = canAcceptDutyRange(
                  recip.p.id,
                  dDuty.startDate,
                  dDuty.endDate,
                  'FIELD',
                  ignoreIds,
                  dDuty.locationId
                );
                if (dCanTakeR && rCanTakeD) {
                  dDuty.personnelId = recip.p.id;
                  rDuty.personnelId = donor.p.id;
                  addFmiAfter(recip.p.id, dDuty.endDate, fmiDays);
                  addFmiAfter(donor.p.id, rDuty.endDate, fmiDays);
                  rebuildOccupancyFor(donor.p.id);
                  rebuildOccupancyFor(recip.p.id);
                  changed = true;
                  break;
                } else {
                  assignments.push(...dRemovedFmi, ...rRemovedFmi);
                }
              }
              if (changed) break;
            }
            if (changed) break;
          }
          if (!changed) break;
        }
      }

      // Health-pair 2-step triangle rebalancer:
      // If a health-pair member (e.g. Sabri Aksoy, 0.9) is below target and blocked on other colleagues'
      // shifts because partner (Bora Koç, 1.0) holds overlapping field dates, swap partner's shift
      // with an over-target peer whose dates Sabri cannot take anyway, or hand partner's shift to Sabri.
      if (enforceBell429HealthNoOverlap && healthPairIdSet.size >= 2) {
        const pairList = personnel.filter(p => healthPairIdSet.has(p.id));
        for (let iter = 0; iter < 12; iter++) {
          let moved = false;
          for (const recip of pairList) {
            const recipTarget =
              proportionalFieldTargetById.get(recip.id) ??
              stats.baseDutyDays * (Number(recip.workloadFactor) || 1.0);
            const recipField = getEffectiveMetric(recip.id, 'FIELD');
            if (recipField >= Math.round(recipTarget) - 6) continue;
            const rUnit = department === 'TÜMÜ' ? resolvePersonnelUnit(recip) : department;

            for (const partner of pairList) {
              if (partner.id === recip.id) continue;
              const partnerDuties = assignments
                .filter(
                  a =>
                    a.personnelId === partner.id &&
                    a.type === 'GOREV' &&
                    !a.isFixed &&
                    getAssignmentCategory(a) === 'FIELD'
                )
                .sort(
                  (a, b) =>
                    diffDaysInclusive(a.startDate, a.endDate) -
                    diffDaysInclusive(b.startDate, b.endDate)
                );

              const peerDuties = assignments
                .filter(a => {
                  if (a.type !== 'GOREV' || a.isFixed || getAssignmentCategory(a) !== 'FIELD') {
                    return false;
                  }
                  if (a.personnelId === partner.id || a.personnelId === recip.id) return false;
                  const peer = personById.get(a.personnelId);
                  if (!peer || tasraIdSet.has(peer.id) || studentPilotIdSet.has(peer.id)) return false;
                  if (department === 'TÜMÜ' && resolvePersonnelUnit(peer) !== rUnit) return false;
                  if ((Number(peer.workloadFactor) || 1.0) < (Number(recip.workloadFactor) || 1.0)) return false;
                  return getEffectiveMetric(peer.id, 'FIELD') > recipField + 10;
                })
                .sort(
                  (a, b) =>
                    getEffectiveMetric(b.personnelId, 'FIELD') -
                    getEffectiveMetric(a.personnelId, 'FIELD')
                );

              for (const bDuty of partnerDuties) {
                const bLen = diffDaysInclusive(bDuty.startDate, bDuty.endDate);
                for (const sDuty of peerDuties) {
                  const sLen = diffDaysInclusive(sDuty.startDate, sDuty.endDate);
                  if (Math.abs(bLen - sLen) > 7) continue;
                  const peerId = sDuty.personnelId;
                  const bRem = removeFmiImmediatelyAfter(partner.id, bDuty.endDate, fmiDays);
                  const sRem = removeFmiImmediatelyAfter(peerId, sDuty.endDate, fmiDays);
                  const ign = new Set<string>([bDuty.id || '', sDuty.id || '']);

                  const partnerTakesS = canAcceptDutyRange(
                    partner.id,
                    sDuty.startDate,
                    sDuty.endDate,
                    'FIELD',
                    ign,
                    sDuty.locationId
                  );
                  const recipTakesB = canAcceptDutyRange(
                    recip.id,
                    bDuty.startDate,
                    bDuty.endDate,
                    'FIELD',
                    ign,
                    bDuty.locationId
                  );
                  if (partnerTakesS && recipTakesB) {
                    bDuty.personnelId = recip.id;
                    sDuty.personnelId = partner.id;
                    addFmiAfter(recip.id, bDuty.endDate, fmiDays);
                    addFmiAfter(partner.id, sDuty.endDate, fmiDays);
                    rebuildOccupancyFor(partner.id);
                    rebuildOccupancyFor(recip.id);
                    rebuildOccupancyFor(peerId);
                    moved = true;
                    break;
                  } else {
                    assignments.push(...bRem, ...sRem);
                  }
                }
                if (moved) break;
              }
              if (moved) break;
            }
            if (moved) break;
          }
          if (!moved) break;
        }
      }
    }
  }

  // 5B. Schedule Ankara 1 & Ankara 2 Bekleme strictly AFTER all field duties, FMI, and equalization are finalized.
  // Pick ONLY from personnel who are already free in Ankara for that entire standby week:
  //   1) Prefer secondary-role / office-heavy personnel (higher Ankara presence, lower field workload factor)
  //      so field-duty personnel are not unnecessarily consumed by Ankara standby.
  //   2) Prefer personnel who have recently returned from FMI into Ankara mesai.
  //   3) Prefer personnel with more free Ankara days across the season, rotating evenly within the same group.
  if (standbyBlockQueue.length > 0) {
    onProgress?.({
      percent: 91,
      stage: 'Ankara 1/2 Bekleme haftaları Ankara’da müsait personelden atanıyor...',
    });
    await yieldToUI(25);

    const seasonDutyDaysList = dateRange(firstDutyStart, seasonEnd);
    const totalDutyWindowDays = Math.max(1, seasonDutyDaysList.length);
    const freeAnkaraDaysByPerson = new Map<string, number>();
    for (const p of personnel) {
      const pMap = occupancy.get(p.id);
      let freeCount = 0;
      for (const d of seasonDutyDaysList) {
        const kind = pMap?.get(d);
        if (!kind || kind === 'STANDBY_ANKARA') freeCount += 1;
      }
      freeAnkaraDaysByPerson.set(p.id, freeCount);
    }

    const lastFieldReturnDayByPerson = new Map<string, string[]>();
    for (const a of assignments) {
      if (a.type !== 'GOREV') continue;
      if (a.locationId && standbyLocationIds.has(a.locationId)) continue;
      const dutyFmi = a.isSupportDuty && useTechSupport4DayFmi ? 4 : fmiDays;
      const returnDay = addDays(a.endDate, dutyFmi + 1);
      const list = lastFieldReturnDayByPerson.get(a.personnelId) || [];
      list.push(returnDay);
      lastFieldReturnDayByPerson.set(a.personnelId, list);
    }

    const getPersonStandbyTarget = (p: Personnel): number => {
      if (tasraIdSet.has(p.id) && enforceTasra28DayStandby) {
        return getPersonTasraStandbyTarget(p.id);
      }
      const roleTrim = (p.role || '').trim();
      if (roleTrim === 'Daire Başkan Yardımcısı') {
        return Math.max(28, Math.round(idealStandbyDays * 0.85));
      }
      const isBell429PilotPool =
        (department === 'TÜMÜ' || department === 'Bell-429') && personnelType === 'Pilot';
      if (isBell429PilotPool && p.amirlik === 'Personel Amirliği') {
        if (department === 'TÜMÜ') return isKosul2RegionalMode ? 42 : 35;
        return isKosul2RegionalMode ? 49 : 42;
      }
      if (
        isKosul2RegionalMode &&
        isBell429PilotPool &&
        (p.amirlik === 'Kalite Amirliği' || p.amirlik === 'Ekip Planlama Amirliği')
      ) {
        return department === 'TÜMÜ' ? 35 : 42;
      }
      // İkincil görevlilerde Ankara mesaisini korumak için bekleme yükünü dengeli/düşük tut
      const isSecondaryOrOffice =
        !STANDARD_PLAIN_ROLES.has(roleTrim) ||
        (Number(p.ankaraFactor) || 1.0) > 1.0 ||
        (Number(p.workloadFactor) ?? 1.0) < 1.0;
      if (isSecondaryOrOffice) {
        return Math.max(7, Math.round(idealStandbyDays * 0.9));
      }
      return Math.max(7, Math.round(idealStandbyDays * 1.45));
    };

    const isKosul2RegionalMode = isBell429Kosul2;
    const hasRecentKosul2PostFmiReturn = (personId: string, blockStart: string): boolean => {
      if (!isKosul2RegionalMode || !kosul2RegionalPilotIds.has(personId)) return false;
      const returns = lastFieldReturnDayByPerson.get(personId) || [];
      return returns.some(retDay => {
        if (retDay > blockStart) return false;
        const daysSinceReturn = diffDaysInclusive(retDay, blockStart) - 1;
        return daysSinceReturn >= 0 && daysSinceReturn <= 6;
      });
    };

    const hasAdjacentFreeWeekBeforeOrAfter = (personId: string, blockStart: string, blockEnd: string): boolean => {
      const pMap = occupancy.get(personId);
      if (!pMap) return false;
      const prevWeekStart = addDays(blockStart, -7);
      const prevWeekEnd = addDays(blockStart, -1);
      const nextWeekStart = addDays(blockEnd, 1);
      const nextWeekEnd = addDays(blockEnd, 7);
      const prevFreeCount =
        prevWeekStart >= firstDutyStart
          ? dateRange(prevWeekStart, prevWeekEnd).filter(d => !pMap.has(d)).length
          : 0;
      const nextFreeCount =
        nextWeekEnd <= seasonEnd
          ? dateRange(nextWeekStart, nextWeekEnd).filter(d => !pMap.has(d)).length
          : 0;
      return prevFreeCount >= 6 || nextFreeCount >= 6;
    };

    const hasFieldDutyNextWeek = (personId: string, blockEnd: string): boolean => {
      if (blockEnd >= seasonEnd) return false;
      const pMap = occupancy.get(personId);
      if (!pMap) return false;
      const nwStart = addDays(blockEnd, 1);
      const nwEnd = minDateStr(addDays(blockEnd, 7), seasonEnd);
      for (const d of dateRange(nwStart, nwEnd)) {
        if (pMap.get(d) === 'GOREV') return true;
      }
      return false;
    };

    const scoreStandbyCandidate = (p: Personnel, block: PendingShiftBlock): number => {
      const roleTrim = (p.role || '').trim();
      const isDby = roleTrim === 'Daire Başkan Yardımcısı';
      const isTasra = tasraIdSet.has(p.id) && enforceTasra28DayStandby;
      const isSecondaryOrOffice =
        !STANDARD_PLAIN_ROLES.has(roleTrim) ||
        (Number(p.ankaraFactor) || 1.0) > 1.0 ||
        (Number(p.workloadFactor) ?? 1.0) < 1.0;

      const currentStandby = assignedStandbyDays.get(p.id) || 0;
      const personTarget = getPersonStandbyTarget(p);
      // Primary factor: keep every person proportionally balanced around the average standby load
      const standbyRatio = personTarget > 0 ? (currentStandby / personTarget) * 3.0 : 100.0;
      const overTargetPenalty =
        !isTasra && currentStandby >= Math.ceil(personTarget / 7) * 7 + 7 ? 16.0 : 0;

      // Bir sonraki haftasında dış görevi olmayan personellere öncelik ver
      const hasFieldNext = hasFieldDutyNextWeek(p.id, block.blockEnd);
      const nextWeekFieldPriorityScore = isTasra
        ? hasFieldNext
          ? 4.0
          : -2.0
        : hasFieldNext
        ? 14.0
        : -6.0;

      // Bell-429 Taşra ekipleri: kişi bazlı Ankara bekleme hedefi (varsayılan 28G)
      // Eğer bu bekleme haftası ardışık 2 haftalık (>14G) boşluğu bölecekse ekstra güçlü öncelik ver
      const tasraBreaks14DayMesai =
        isTasra &&
        currentStandby < personTarget &&
        hasAdjacentFreeWeekBeforeOrAfter(p.id, block.blockStart, block.blockEnd)
          ? -35.0
          : 0;
      const tasraOnScheduledOffWeekBonus =
        isTasra &&
        currentStandby < personTarget &&
        tasraOffReserveByPerson.get(p.id)?.has(block.blockStart)
          ? -35.0
          : 0;
      const tasraUnder28Bonus = isTasra && currentStandby < personTarget ? -20.0 : 0;

      // Ankara'da mesaide olan başka pilot varsa Daire Başkan Yardımcılarına bekleme yazma
      const dbyAvoidStandbyPenalty =
        isDby && personnelType === 'Pilot' ? 400.0 : 0;
      const healthStandbyOverlapPenalty = hasHealthStandbyOverlap(
        p.id,
        block.blockStart,
        block.blockEnd
      )
        ? 14.0
        : 0;
      // Soft cap so Daire Başkan Yardımcısı stays balanced (~28-42 days)
      const dbySoftCapDays = Math.max(28, Math.ceil((idealStandbyDays * 1.2) / 7) * 7);
      const dbyCapPenalty = isDby && currentStandby >= dbySoftCapDays ? 5.0 : 0;

      // Keep Personel Amirliği & Kalite/Ekip Planlama standby balanced across TÜMÜ and standalone Bell-429
      const isBell429PilotPool =
        (department === 'TÜMÜ' || department === 'Bell-429') && personnelType === 'Pilot';
      const personelCapDays =
        department === 'TÜMÜ'
          ? isKosul2RegionalMode
            ? 49
            : 35
          : isKosul2RegionalMode
          ? 56
          : 42;
      const personelCapPenalty =
        !(isTasra && currentStandby < personTarget) &&
        isBell429PilotPool &&
        p.amirlik === 'Personel Amirliği' &&
        currentStandby >= personelCapDays
          ? 6.0
          : 0;
      const amirlikStandbyCapDays = department === 'TÜMÜ' ? 35 : 49;
      const amirlikStandbyCapPenalty =
        !(isTasra && currentStandby < personTarget) &&
        isKosul2RegionalMode &&
        isBell429PilotPool &&
        (p.amirlik === 'Kalite Amirliği' || p.amirlik === 'Ekip Planlama Amirliği') &&
        currentStandby >= amirlikStandbyCapDays
          ? 6.0
          : 0;

      // Gentle tie-breaker bonuses (do not overwhelm proportional balance)
      const secondaryBonus = isSecondaryOrOffice && !isDby ? -0.25 : 0;

      const seasonProgress = Math.min(1, Math.max(0, diffDaysInclusive(firstDutyStart, block.blockStart) / totalDutyWindowDays));
      const targetPeriods = Math.max(1, Math.round(personTarget / 7));
      const expectedStandbySoFar = Math.min(personTarget, Math.floor(seasonProgress * targetPeriods) * 7 + 7);
      const tasraPacingPenalty =
        isTasra &&
        personnelType === 'Pilot' &&
        !tasraOffReserveByPerson.get(p.id)?.has(block.blockStart) &&
        currentStandby >= expectedStandbySoFar &&
        currentStandby < personTarget
          ? 14.0
          : 0;
      const kosul2ImmediateStandbyBonus = hasRecentKosul2PostFmiReturn(p.id, block.blockStart)
        ? isTasra && currentStandby >= personTarget
          ? 0
          : personnelType !== 'Pilot'
          ? -18.0
          : isTasra
          ? -6.0
          : 0
        : 0;

      let merkezMesaiSpacingPenalty = 0;
      if (personnelType === 'Pilot' && !isTasra) {
        const sbMesaiInfo = getPostFmiMesaiInfo(p.id, block.blockStart);
        if (sbMesaiInfo.endedWith === 'FMI' && sbMesaiInfo.freeStreakDays < 7) {
          merkezMesaiSpacingPenalty = 0.45 * ((7 - sbMesaiInfo.freeStreakDays) / 7);
        }
      }

      const returns = lastFieldReturnDayByPerson.get(p.id) || [];
      const recentlyReturned = returns.some(retDay => {
        if (retDay > block.blockStart) return false;
        const daysSinceReturn = diffDaysInclusive(retDay, block.blockStart) - 1;
        return daysSinceReturn >= 0 && daysSinceReturn <= 28;
      });
      const fmiReturnBonus = recentlyReturned ? -0.2 : 0;

      const freeRatio = (freeAnkaraDaysByPerson.get(p.id) || 0) / totalDutyWindowDays;
      const ankaraPresenceBonus = -freeRatio * 0.15;

      const lastSbEnd = lastStandbyEndByPerson.get(p.id);
      const sbIdleDays = lastSbEnd ? diffDaysInclusive(lastSbEnd, block.blockStart) : 500;
      const restScore = -Math.min(sbIdleDays, 500) * 0.002;
      const orderScore = (p.orderNo || 999) * 0.00001;

      return (
        dbyAvoidStandbyPenalty +
        healthStandbyOverlapPenalty +
        tasraBreaks14DayMesai +
        tasraOnScheduledOffWeekBonus +
        tasraPacingPenalty +
        kosul2ImmediateStandbyBonus +
        tasraUnder28Bonus +
        nextWeekFieldPriorityScore +
        overTargetPenalty +
        merkezMesaiSpacingPenalty +
        standbyRatio +
        dbyCapPenalty +
        personelCapPenalty +
        amirlikStandbyCapPenalty +
        secondaryBonus +
        fmiReturnBonus +
        ankaraPresenceBonus +
        restScore +
        orderScore
      );
    };

    const standbyTiers: Array<{
      respectStandbyTeam: boolean;
      respectAnkaraReserve: boolean;
      respectSupportReserve: boolean;
      respectPoolRestriction: boolean;
      respectAmirlikStandbyCap: boolean;
      respectTasraMesaiReserve: boolean;
    }> = [
      { respectStandbyTeam: true, respectAnkaraReserve: true, respectSupportReserve: true, respectPoolRestriction: true, respectAmirlikStandbyCap: true, respectTasraMesaiReserve: true },
      { respectStandbyTeam: true, respectAnkaraReserve: false, respectSupportReserve: true, respectPoolRestriction: true, respectAmirlikStandbyCap: true, respectTasraMesaiReserve: true },
      { respectStandbyTeam: true, respectAnkaraReserve: false, respectSupportReserve: false, respectPoolRestriction: true, respectAmirlikStandbyCap: true, respectTasraMesaiReserve: true },
      { respectStandbyTeam: false, respectAnkaraReserve: false, respectSupportReserve: true, respectPoolRestriction: true, respectAmirlikStandbyCap: true, respectTasraMesaiReserve: true },
      { respectStandbyTeam: false, respectAnkaraReserve: false, respectSupportReserve: false, respectPoolRestriction: true, respectAmirlikStandbyCap: true, respectTasraMesaiReserve: true },
      { respectStandbyTeam: false, respectAnkaraReserve: false, respectSupportReserve: false, respectPoolRestriction: true, respectAmirlikStandbyCap: false, respectTasraMesaiReserve: true },
      { respectStandbyTeam: false, respectAnkaraReserve: false, respectSupportReserve: false, respectPoolRestriction: true, respectAmirlikStandbyCap: false, respectTasraMesaiReserve: false },
    ];

    standbyBlockQueue.sort((a, b) => {
      if (a.blockStart !== b.blockStart) return a.blockStart.localeCompare(b.blockStart);
      return a.locationOrder - b.locationOrder;
    });

    const canTasraTakeStandbyBlock = (personId: string, blockStart: string, blockEnd: string): boolean => {
      if (!enforceTasra28DayStandby || !tasraIdSet.has(personId)) return true;
      const targetSb = getPersonTasraStandbyTarget(personId);
      if (targetSb <= 0) return false;
      const blockLen = diffDaysInclusive(blockStart, blockEnd);
      if (blockLen > 7) return false;
      if (targetSb % 7 === 0 && blockLen < 7) return false;
      const already = assignedStandbyDays.get(personId) || 0;
      if (already + blockLen > targetSb) return false;
      // Ardışık olmayan bekleme haftaları (en az 7 gün ara)
      for (const a of assignments) {
        if (a.personnelId !== personId || a.type !== 'GOREV') continue;
        if (!a.locationId || !standbyLocationIds.has(a.locationId)) continue;
        const aEndMs = parseDateUTC(a.endDate).getTime();
        const bStartMs = parseDateUTC(blockStart).getTime();
        const bEndMs = parseDateUTC(blockEnd).getTime();
        const aStartMs = parseDateUTC(a.startDate).getTime();
        const gapAfter = Math.round((bStartMs - aEndMs) / 86400000) - 1;
        const gapBefore = Math.round((aStartMs - bEndMs) / 86400000) - 1;
        if (gapAfter >= -blockLen && gapAfter < 7 && bStartMs >= aStartMs) return false;
        if (gapBefore >= -blockLen && gapBefore < 7 && aStartMs >= bStartMs) return false;
      }
      return true;
    };

    const unfilledStandbyBlocks: PendingShiftBlock[] = [];

    for (const block of standbyBlockQueue) {
      if (block.blockEnd < block.blockStart) continue;
      if (diffDaysInclusive(block.blockStart, block.blockEnd) < 2 && block.blockEnd < seasonEnd) {
        continue;
      }

      let chosen: Personnel | null = null;
      // Koşul 2 bölge personeli önceliği:
      // - Pilotlar için: ayrılmış 2×7G Ankara Mesai haftaları dışında kalan müsait haftalarda 28G (4×7) tamamlanır
      // - Teknisyenler için: FMI dönüşü sonrası ilk Perşembe bekleme haftasına yerleşir
      if (isKosul2RegionalMode && personnelType !== 'Pilot') {
        const postFmiKosul2Candidates: Array<{ person: Personnel; score: number }> = [];
        for (const p of personnel) {
          if (studentPilotIdSet.has(p.id)) continue;
          if (department !== 'Bell-429' && resolvePersonnelUnit(p) !== 'Bell-429') continue;
          if (!hasRecentKosul2PostFmiReturn(p.id, block.blockStart)) continue;
          if (hasExcuseConflict(p.id, block.blockStart, block.blockEnd)) continue;
          if (violatesDbyFirstWeek(p.id, block.blockStart)) continue;
          if (violatesDbyNoOverlap(p.id, block.blockStart, block.blockEnd)) continue;
          if (violatesHealthNoOverlap(p.id, block.blockStart, block.blockEnd, true, block.locationId)) continue;
          if (!canTasraTakeStandbyBlock(p.id, block.blockStart, block.blockEnd)) continue;
          if (!isFreeForRange(p.id, block.blockStart, block.blockEnd, false, false, true)) continue;
          postFmiKosul2Candidates.push({ person: p, score: scoreStandbyCandidate(p, block) });
        }
        if (postFmiKosul2Candidates.length > 0) {
          postFmiKosul2Candidates.sort((a, b) => a.score - b.score);
          chosen = postFmiKosul2Candidates[0].person;
        }
      }

      if (!chosen) {
        const allowDbyStages = personnelType === 'Pilot' ? [false, true] : [true];
        outerDbyStage: for (const allowDby of allowDbyStages) {
          for (const tier of standbyTiers) {
            const candidates: Array<{ person: Personnel; score: number }> = [];
            for (const p of personnel) {
              if (studentPilotIdSet.has(p.id)) continue;
              if (!allowDby && dbyIdSet.has(p.id)) continue;
              // Ankara 1/2 Bekleme YALNIZCA Bell-429 birimine özgüdür
              if (department !== 'Bell-429' && resolvePersonnelUnit(p) !== 'Bell-429') continue;
              if (hasExcuseConflict(p.id, block.blockStart, block.blockEnd)) continue;
              if (violatesDbyFirstWeek(p.id, block.blockStart)) continue;
              if (violatesDbyNoOverlap(p.id, block.blockStart, block.blockEnd)) continue;
              if (violatesHealthNoOverlap(p.id, block.blockStart, block.blockEnd, true, block.locationId)) continue;
              if (
                tier.respectPoolRestriction &&
                !canTasraTakeStandbyBlock(p.id, block.blockStart, block.blockEnd)
              ) {
                continue;
              }
              if (
                tier.respectAmirlikStandbyCap &&
                (department === 'TÜMÜ' || department === 'Bell-429') &&
                personnelType === 'Pilot' &&
                p.amirlik === 'Personel Amirliği' &&
                (assignedStandbyDays.get(p.id) || 0) >=
                  (department === 'TÜMÜ'
                    ? isKosul2RegionalMode
                      ? 49
                      : 35
                    : isKosul2RegionalMode
                    ? 56
                    : 42)
              ) {
                continue;
              }
              if (
                tier.respectAmirlikStandbyCap &&
                isKosul2RegionalMode &&
                (department === 'TÜMÜ' || department === 'Bell-429') &&
                personnelType === 'Pilot' &&
                (p.amirlik === 'Kalite Amirliği' || p.amirlik === 'Ekip Planlama Amirliği') &&
                (assignedStandbyDays.get(p.id) || 0) >= (department === 'TÜMÜ' ? 35 : 49)
              ) {
                continue;
              }
              if (
                isKosul2RegionalMode &&
                personnelType !== 'Pilot' &&
                tier.respectPoolRestriction &&
                kosul2RegionalPilotIds.has(p.id)
              ) {
                // Koşul 2 bölge teknisyeni yalnızca FMI dönüşü sonrası ilk Perşembe bekleme haftasına girer
                continue;
              }
              if (
                tier.respectStandbyTeam &&
                validStandbyIdSet.size > 0 &&
                !validStandbyIdSet.has(p.id)
              ) {
                continue;
              }
              if (
                !isFreeForRange(
                  p.id,
                  block.blockStart,
                  block.blockEnd,
                  tier.respectAnkaraReserve,
                  tier.respectSupportReserve,
                  tier.respectTasraMesaiReserve
                )
              ) {
                continue;
              }
              candidates.push({ person: p, score: scoreStandbyCandidate(p, block) });
            }
            if (candidates.length > 0) {
              candidates.sort((a, b) => a.score - b.score);
              chosen = candidates[0].person;
              break outerDbyStage;
            }
          }
        }
      }

      if (!chosen) {
        unfilledStandbyBlocks.push(block);
        continue;
      }

      markRange(chosen.id, block.blockStart, block.blockEnd, 'STANDBY_ANKARA');
      assignments.push({
        id: crypto.randomUUID(),
        personnelId: chosen.id,
        locationId: block.locationId,
        startDate: block.blockStart,
        endDate: block.blockEnd,
        type: 'GOREV',
        note: `${block.locationName} (Ankara İçi 7 Gün)`,
      });
      const sbDays = diffDaysInclusive(block.blockStart, block.blockEnd);
      assignedStandbyDays.set(chosen.id, (assignedStandbyDays.get(chosen.id) || 0) + sbDays);
      lastStandbyEndByPerson.set(chosen.id, block.blockEnd);
      const pVisits = locationVisits.get(chosen.id);
      if (pVisits) {
        pVisits.set(block.locationId, (pVisits.get(block.locationId) || 0) + 1);
      }
    }

    // Pass A: Boşta kalan AB1/AB2 haftalarını 2 adımlı takas veya DBY/mazeret uyumlu son çare ile doldur
    const isPersonFreeExcept = (personId: string, start: string, end: string): boolean => {
      const pMap = occupancy.get(personId);
      if (!pMap) return false;
      return dateRange(start, end).every(d => !pMap.has(d));
    };
    const clearRangeOccupancy = (personId: string, start: string, end: string) => {
      const pMap = occupancy.get(personId);
      if (!pMap) return;
      for (const d of dateRange(start, end)) {
        if (pMap.get(d) === 'STANDBY_ANKARA') pMap.delete(d);
      }
    };
    const tasraHasAdjacentStandby = (
      personId: string,
      blockStart: string,
      blockEnd: string,
      ignoreAssignmentId?: string
    ): boolean => {
      if (!enforceTasra28DayStandby || !tasraIdSet.has(personId)) return false;
      const bStartMs = parseDateUTC(blockStart).getTime();
      const bEndMs = parseDateUTC(blockEnd).getTime();
      const blockLen = diffDaysInclusive(blockStart, blockEnd);
      for (const a of assignments) {
        if (a.id === ignoreAssignmentId) continue;
        if (a.personnelId !== personId || a.type !== 'GOREV') continue;
        if (!a.locationId || !standbyLocationIds.has(a.locationId)) continue;
        const aStartMs = parseDateUTC(a.startDate).getTime();
        const aEndMs = parseDateUTC(a.endDate).getTime();
        const gapAfter = Math.round((bStartMs - aEndMs) / 86400000) - 1;
        const gapBefore = Math.round((aStartMs - bEndMs) / 86400000) - 1;
        if (gapAfter >= -blockLen && gapAfter < 7 && bStartMs >= aStartMs) return true;
        if (gapBefore >= -blockLen && gapBefore < 7 && aStartMs >= bStartMs) return true;
      }
      return false;
    };

    const bell429StandbyPool = personnel.filter(
      p => !studentPilotIdSet.has(p.id) && (department === 'Bell-429' || resolvePersonnelUnit(p) === 'Bell-429')
    );

    if ((department === 'Bell-429' || department === 'TÜMÜ') && unfilledStandbyBlocks.length > 0) {
      // AB1 bloklarını AB2'den önce doldur (ör. teknisyen havuzunda kapasite dar olduğunda AB1 eksiksiz kalsın)
      unfilledStandbyBlocks.sort((a, b) => {
        const aIs1 = a.locationId === 'reg-ankara-1-bekleme' ? 0 : 1;
        const bIs1 = b.locationId === 'reg-ankara-1-bekleme' ? 0 : 1;
        if (aIs1 !== bIs1) return aIs1 - bIs1;
        return a.blockStart.localeCompare(b.blockStart);
      });

      for (const block of unfilledStandbyBlocks) {
        let filled = false;
        // 1) 2-adımlı takas: existingA sahibi X'i block'a taşı, existingA'ya müsait Q koy
        const standbyAssignments = assignments.filter(
          a => a.type === 'GOREV' && a.locationId && standbyLocationIds.has(a.locationId)
        );
        outerSwap: for (const ex of standbyAssignments) {
          if (ex.startDate === block.blockStart && ex.endDate === block.blockEnd) continue;
          const xPerson = bell429StandbyPool.find(p => p.id === ex.personnelId);
          if (!xPerson) continue;
          if (!isPersonFreeExcept(xPerson.id, block.blockStart, block.blockEnd)) continue;
          if (hasExcuseConflict(xPerson.id, block.blockStart, block.blockEnd)) continue;
          if (violatesDbyFirstWeek(xPerson.id, block.blockStart)) continue;
          if (violatesDbyNoOverlap(xPerson.id, block.blockStart, block.blockEnd)) continue;
          if (violatesHealthNoOverlap(xPerson.id, block.blockStart, block.blockEnd, true, block.locationId, new Set([ex.id || '']))) continue;
          if (tasraHasAdjacentStandby(xPerson.id, block.blockStart, block.blockEnd, ex.id)) continue;

          // ex'i X'ten temizleyip Q adayını ara
          const qCandidates = bell429StandbyPool
            .filter(q => q.id !== xPerson.id)
            .filter(q => isPersonFreeExcept(q.id, ex.startDate, ex.endDate))
            .filter(q => !hasExcuseConflict(q.id, ex.startDate, ex.endDate))
            .filter(q => !violatesDbyFirstWeek(q.id, ex.startDate))
            .filter(q => !violatesDbyNoOverlap(q.id, ex.startDate, ex.endDate))
            .filter(q => !violatesHealthNoOverlap(q.id, ex.startDate, ex.endDate, true, ex.locationId, new Set([ex.id || ''])))
            .filter(q => canTasraTakeStandbyBlock(q.id, ex.startDate, ex.endDate))
            .sort((a, b) => {
              const aDby = personnelType === 'Pilot' && dbyIdSet.has(a.id) ? 1 : 0;
              const bDby = personnelType === 'Pilot' && dbyIdSet.has(b.id) ? 1 : 0;
              if (aDby !== bDby) return aDby - bDby;
              const aTasraNeed = tasraIdSet.has(a.id) && (assignedStandbyDays.get(a.id) || 0) < getPersonTasraStandbyTarget(a.id) ? -100 : 0;
              const bTasraNeed = tasraIdSet.has(b.id) && (assignedStandbyDays.get(b.id) || 0) < getPersonTasraStandbyTarget(b.id) ? -100 : 0;
              if (aTasraNeed !== bTasraNeed) return aTasraNeed - bTasraNeed;
              const aNext = hasFieldDutyNextWeek(a.id, ex.endDate) ? 1 : 0;
              const bNext = hasFieldDutyNextWeek(b.id, ex.endDate) ? 1 : 0;
              if (aNext !== bNext) return aNext - bNext;
              return (assignedStandbyDays.get(a.id) || 0) - (assignedStandbyDays.get(b.id) || 0);
            });

          if (qCandidates.length > 0) {
            const qPerson = qCandidates[0];
            clearRangeOccupancy(xPerson.id, ex.startDate, ex.endDate);
            markRange(qPerson.id, ex.startDate, ex.endDate, 'STANDBY_ANKARA');
            const exLen = diffDaysInclusive(ex.startDate, ex.endDate);
            assignedStandbyDays.set(xPerson.id, Math.max(0, (assignedStandbyDays.get(xPerson.id) || 0) - exLen));
            assignedStandbyDays.set(qPerson.id, (assignedStandbyDays.get(qPerson.id) || 0) + exLen);
            ex.personnelId = qPerson.id;

            markRange(xPerson.id, block.blockStart, block.blockEnd, 'STANDBY_ANKARA');
            assignments.push({
              id: crypto.randomUUID(),
              personnelId: xPerson.id,
              locationId: block.locationId,
              startDate: block.blockStart,
              endDate: block.blockEnd,
              type: 'GOREV',
              note: `${block.locationName} (Ankara İçi 7 Gün)`,
            });
            const sbLen = diffDaysInclusive(block.blockStart, block.blockEnd);
            assignedStandbyDays.set(xPerson.id, (assignedStandbyDays.get(xPerson.id) || 0) + sbLen);
            filled = true;
            break outerSwap;
          }
        }

        // 2) Son çare: 28G/ardışıklık sınırını aşmadan DBY/mazeret/sağlık uyumlu adayları sırayla dene
        if (!filled) {
          const validFallbacks = bell429StandbyPool
            .filter(p => isPersonFreeExcept(p.id, block.blockStart, block.blockEnd))
            .filter(p => !hasExcuseConflict(p.id, block.blockStart, block.blockEnd))
            .filter(p => !violatesDbyFirstWeek(p.id, block.blockStart))
            .filter(p => !violatesDbyNoOverlap(p.id, block.blockStart, block.blockEnd))
            .filter(p => !violatesHealthNoOverlap(p.id, block.blockStart, block.blockEnd, true, block.locationId));

          const strictTasraSafe = validFallbacks.filter(
            p => !tasraIdSet.has(p.id) || canTasraTakeStandbyBlock(p.id, block.blockStart, block.blockEnd)
          );
          const nonTasraOnly = validFallbacks.filter(p => !tasraIdSet.has(p.id));
          const fallbackPool =
            strictTasraSafe.length > 0
              ? strictTasraSafe
              : nonTasraOnly.length > 0
              ? nonTasraOnly
              : validFallbacks;

          const fallback = fallbackPool.sort((a, b) => {
            const aDby = personnelType === 'Pilot' && dbyIdSet.has(a.id) ? 1 : 0;
            const bDby = personnelType === 'Pilot' && dbyIdSet.has(b.id) ? 1 : 0;
            if (aDby !== bDby) return aDby - bDby;
            const aUnder = tasraIdSet.has(a.id) && (assignedStandbyDays.get(a.id) || 0) < getPersonTasraStandbyTarget(a.id) ? -50 : 0;
            const bUnder = tasraIdSet.has(b.id) && (assignedStandbyDays.get(b.id) || 0) < getPersonTasraStandbyTarget(b.id) ? -50 : 0;
            if (aUnder !== bUnder) return aUnder - bUnder;
            const aNext = hasFieldDutyNextWeek(a.id, block.blockEnd) ? 1 : 0;
            const bNext = hasFieldDutyNextWeek(b.id, block.blockEnd) ? 1 : 0;
            if (aNext !== bNext) return aNext - bNext;
            return (assignedStandbyDays.get(a.id) || 0) - (assignedStandbyDays.get(b.id) || 0);
          })[0];
          if (fallback) {
            markRange(fallback.id, block.blockStart, block.blockEnd, 'STANDBY_ANKARA');
            assignments.push({
              id: crypto.randomUUID(),
              personnelId: fallback.id,
              locationId: block.locationId,
              startDate: block.blockStart,
              endDate: block.blockEnd,
              type: 'GOREV',
              note: `${block.locationName} (Ankara İçi 7 Gün)`,
            });
            const sbLen = diffDaysInclusive(block.blockStart, block.blockEnd);
            assignedStandbyDays.set(fallback.id, (assignedStandbyDays.get(fallback.id) || 0) + sbLen);
          }
        }
      }
    }

    // Pass B: Koşul 2 Taşra pilotlarında >=12 günlük ardışık Ankara Mesai bloklarını
    // mevcut bir bekleme haftasını merkez pilotla takas ederek 7G'lik parçalara böl
    if (isKosul2RegionalMode && personnelType === 'Pilot') {
      const getFreeStreaks = (personId: string): Array<{ start: string; end: string; len: number }> => {
        const pMap = occupancy.get(personId);
        const streaks: Array<{ start: string; end: string; len: number }> = [];
        let curStart: string | null = null;
        let curEnd: string | null = null;
        let curLen = 0;
        for (const d of seasonDutyDaysList) {
          if (!pMap?.has(d)) {
            if (!curStart) curStart = d;
            curEnd = d;
            curLen += 1;
          } else {
            if (curStart && curEnd && curLen > 0) streaks.push({ start: curStart, end: curEnd, len: curLen });
            curStart = null;
            curEnd = null;
            curLen = 0;
          }
        }
        if (curStart && curEnd && curLen > 0) streaks.push({ start: curStart, end: curEnd, len: curLen });
        return streaks;
      };
      const localFreeStreakAround = (
        personId: string,
        targetStart: string,
        targetEnd: string,
        alsoClearStart?: string,
        alsoClearEnd?: string
      ): number => {
        const pMap = occupancy.get(personId);
        let len = diffDaysInclusive(targetStart, targetEnd);
        for (let i = 1; i <= 30; i++) {
          const d = addDays(targetStart, -i);
          if (d < firstDutyStart) break;
          const cleared = alsoClearStart && alsoClearEnd && d >= alsoClearStart && d <= alsoClearEnd;
          if (!pMap?.has(d) || cleared) len += 1;
          else break;
        }
        for (let i = 1; i <= 30; i++) {
          const d = addDays(targetEnd, i);
          if (d > seasonEnd) break;
          const cleared = alsoClearStart && alsoClearEnd && d >= alsoClearStart && d <= alsoClearEnd;
          if (!pMap?.has(d) || cleared) len += 1;
          else break;
        }
        return len;
      };

      for (const tPerson of bell429StandbyPool.filter(p => tasraIdSet.has(p.id))) {
        for (let iter = 0; iter < 4; iter++) {
          const longStreak = getFreeStreaks(tPerson.id).find(s => s.len >= 12);
          if (!longStreak) break;

          const tStandbys = assignments.filter(
            a => a.personnelId === tPerson.id && a.type === 'GOREV' && a.locationId && standbyLocationIds.has(a.locationId)
          );
          const candidateGapAssignments = assignments
            .filter(
              a =>
                a.type === 'GOREV' &&
                a.locationId &&
                standbyLocationIds.has(a.locationId) &&
                a.personnelId !== tPerson.id &&
                a.startDate >= longStreak.start &&
                a.endDate <= longStreak.end
            )
            // Prefer swapping with non-Taşra pilots first
            .sort((a, b) => Number(tasraIdSet.has(a.personnelId)) - Number(tasraIdSet.has(b.personnelId)));

          let swapped = false;
          for (const aGap of candidateGapAssignments) {
            if (hasExcuseConflict(tPerson.id, aGap.startDate, aGap.endDate)) continue;
            if (violatesDbyFirstWeek(tPerson.id, aGap.startDate)) continue;
            if (violatesDbyNoOverlap(tPerson.id, aGap.startDate, aGap.endDate)) continue;
            if (violatesHealthNoOverlap(tPerson.id, aGap.startDate, aGap.endDate, true, aGap.locationId)) continue;
            const mPerson = bell429StandbyPool.find(p => p.id === aGap.personnelId);
            if (!mPerson) continue;
            const mIsTasra = tasraIdSet.has(mPerson.id);

            for (const aOld of tStandbys) {
              if (tasraHasAdjacentStandby(tPerson.id, aGap.startDate, aGap.endDate, aOld.id)) continue;
              if (localFreeStreakAround(tPerson.id, aOld.startDate, aOld.endDate, aOld.startDate, aOld.endDate) >= 12) continue;
              if (!isPersonFreeExcept(mPerson.id, aOld.startDate, aOld.endDate)) continue;
              if (hasExcuseConflict(mPerson.id, aOld.startDate, aOld.endDate)) continue;
              if (violatesDbyFirstWeek(mPerson.id, aOld.startDate)) continue;
              if (violatesDbyNoOverlap(mPerson.id, aOld.startDate, aOld.endDate)) continue;
              if (violatesHealthNoOverlap(mPerson.id, aOld.startDate, aOld.endDate, true, aOld.locationId)) continue;
              if (mIsTasra) {
                if (tasraHasAdjacentStandby(mPerson.id, aOld.startDate, aOld.endDate, aGap.id)) continue;
                if (localFreeStreakAround(mPerson.id, aGap.startDate, aGap.endDate, aGap.startDate, aGap.endDate) >= 12) continue;
              }

              // Perform swap cleanly
              clearRangeOccupancy(tPerson.id, aOld.startDate, aOld.endDate);
              clearRangeOccupancy(mPerson.id, aGap.startDate, aGap.endDate);
              markRange(tPerson.id, aGap.startDate, aGap.endDate, 'STANDBY_ANKARA');
              markRange(mPerson.id, aOld.startDate, aOld.endDate, 'STANDBY_ANKARA');
              aOld.personnelId = mPerson.id;
              aGap.personnelId = tPerson.id;
              swapped = true;
              break;
            }
            if (swapped) break;
          }
          if (!swapped) break;
        }
      }

      // Pass C: hedefinin altında kalan Taşra pilotu varsa, en yüksek beklemeli merkez pilotundan müsait ve ardışık olmayan 1 hafta devral
      for (const tPerson of bell429StandbyPool.filter(p => tasraIdSet.has(p.id))) {
        const tTargetSb = getPersonTasraStandbyTarget(tPerson.id);
        for (let iter = 0; iter < Math.max(4, Math.ceil(tTargetSb / 7)); iter++) {
          const curSb = assignedStandbyDays.get(tPerson.id) || 0;
          if (curSb >= tTargetSb) break;
          const donorAssignments = assignments
            .filter(
              a =>
                a.type === 'GOREV' &&
                a.locationId &&
                standbyLocationIds.has(a.locationId) &&
                !tasraIdSet.has(a.personnelId)
            )
            .sort((a, b) => (assignedStandbyDays.get(b.personnelId) || 0) - (assignedStandbyDays.get(a.personnelId) || 0));

          let took = false;
          for (const aDon of donorAssignments) {
            const len = diffDaysInclusive(aDon.startDate, aDon.endDate);
            if (curSb + len > tTargetSb) continue;
            if (!isPersonFreeExcept(tPerson.id, aDon.startDate, aDon.endDate)) continue;
            if (hasExcuseConflict(tPerson.id, aDon.startDate, aDon.endDate)) continue;
            if (violatesDbyFirstWeek(tPerson.id, aDon.startDate)) continue;
            if (violatesDbyNoOverlap(tPerson.id, aDon.startDate, aDon.endDate)) continue;
            if (tasraHasAdjacentStandby(tPerson.id, aDon.startDate, aDon.endDate)) continue;
            const dPersonId = aDon.personnelId;
            if ((assignedStandbyDays.get(dPersonId) || 0) - len < 21) continue;

            clearRangeOccupancy(dPersonId, aDon.startDate, aDon.endDate);
            markRange(tPerson.id, aDon.startDate, aDon.endDate, 'STANDBY_ANKARA');
            aDon.personnelId = tPerson.id;
            assignedStandbyDays.set(dPersonId, Math.max(0, (assignedStandbyDays.get(dPersonId) || 0) - len));
            assignedStandbyDays.set(tPerson.id, curSb + len);
            took = true;
            break;
          }
          if (!took) {
            // If a free week is blocked by an adjacent own standby week, try sliding that adjacent standby week by 1 week via a swap
            const tStandbys = assignments.filter(
              a =>
                a.personnelId === tPerson.id &&
                a.type === 'GOREV' &&
                a.locationId &&
                standbyLocationIds.has(a.locationId)
            );
            slideLoop: for (const aDon of donorAssignments) {
              const len = diffDaysInclusive(aDon.startDate, aDon.endDate);
              if (curSb + len > tTargetSb) continue;
              if (!isPersonFreeExcept(tPerson.id, aDon.startDate, aDon.endDate)) continue;
              if (hasExcuseConflict(tPerson.id, aDon.startDate, aDon.endDate)) continue;
              if (violatesDbyFirstWeek(tPerson.id, aDon.startDate)) continue;
              if (violatesDbyNoOverlap(tPerson.id, aDon.startDate, aDon.endDate)) continue;
              const dPersonId = aDon.personnelId;
              if ((assignedStandbyDays.get(dPersonId) || 0) - len < 21) continue;

              // Find the single own standby week adjacent to aDon
              const adjacentOwn = tStandbys.filter(ts => {
                const gapAfter = Math.round((parseDateUTC(aDon.startDate).getTime() - parseDateUTC(ts.endDate).getTime()) / 86400000) - 1;
                const gapBefore = Math.round((parseDateUTC(ts.startDate).getTime() - parseDateUTC(aDon.endDate).getTime()) / 86400000) - 1;
                return (gapAfter >= 0 && gapAfter < 7) || (gapBefore >= 0 && gapBefore < 7);
              });
              if (adjacentOwn.length !== 1) continue;
              const aOwn = adjacentOwn[0];
              if (tasraHasAdjacentStandby(tPerson.id, aDon.startDate, aDon.endDate, aOwn.id)) continue;

              // Try swapping aOwn with another non-Taşra pilot's week aSlide where tPerson is free
              const slideTargets = assignments.filter(
                a =>
                  a.type === 'GOREV' &&
                  a.locationId &&
                  standbyLocationIds.has(a.locationId) &&
                  !tasraIdSet.has(a.personnelId) &&
                  a.id !== aDon.id &&
                  isPersonFreeExcept(tPerson.id, a.startDate, a.endDate) &&
                  !hasExcuseConflict(tPerson.id, a.startDate, a.endDate) &&
                  !violatesDbyFirstWeek(tPerson.id, a.startDate) &&
                  !violatesDbyNoOverlap(tPerson.id, a.startDate, a.endDate) &&
                  isPersonFreeExcept(a.personnelId, aOwn.startDate, aOwn.endDate) &&
                  !hasExcuseConflict(a.personnelId, aOwn.startDate, aOwn.endDate) &&
                  !violatesDbyFirstWeek(a.personnelId, aOwn.startDate) &&
                  !violatesDbyNoOverlap(a.personnelId, aOwn.startDate, aOwn.endDate)
              );
              for (const aSlide of slideTargets) {
                // Verify aSlide is non-adjacent to both aDon and all other tStandbys (excluding aOwn)
                const gapToDon1 = Math.round((parseDateUTC(aSlide.startDate).getTime() - parseDateUTC(aDon.endDate).getTime()) / 86400000) - 1;
                const gapToDon2 = Math.round((parseDateUTC(aDon.startDate).getTime() - parseDateUTC(aSlide.endDate).getTime()) / 86400000) - 1;
                if ((gapToDon1 >= -len && gapToDon1 < 7 && aSlide.startDate >= aDon.startDate) ||
                    (gapToDon2 >= -len && gapToDon2 < 7 && aDon.startDate >= aSlide.startDate)) {
                  continue;
                }
                if (tasraHasAdjacentStandby(tPerson.id, aSlide.startDate, aSlide.endDate, aOwn.id)) continue;

                const sPersonId = aSlide.personnelId;
                clearRangeOccupancy(tPerson.id, aOwn.startDate, aOwn.endDate);
                clearRangeOccupancy(sPersonId, aSlide.startDate, aSlide.endDate);
                markRange(sPersonId, aOwn.startDate, aOwn.endDate, 'STANDBY_ANKARA');
                markRange(tPerson.id, aSlide.startDate, aSlide.endDate, 'STANDBY_ANKARA');
                aOwn.personnelId = sPersonId;
                aSlide.personnelId = tPerson.id;

                clearRangeOccupancy(dPersonId, aDon.startDate, aDon.endDate);
                markRange(tPerson.id, aDon.startDate, aDon.endDate, 'STANDBY_ANKARA');
                aDon.personnelId = tPerson.id;
                assignedStandbyDays.set(dPersonId, Math.max(0, (assignedStandbyDays.get(dPersonId) || 0) - len));
                assignedStandbyDays.set(tPerson.id, curSb + len);
                took = true;
                break slideLoop;
              }
            }
          }
          if (!took) break;
        }
      }
    }

    // Pass D: Fair 7-day Ankara Mesai break equalization across non-Taşra personnel within each fleet unit.
    // Ensures nobody is stuck with 0 breaks of >=7G while same-unit colleagues have multiple >=7G breaks,
    // by reassigning a 7G Ankara Bekleme week to a free colleague who retains >=1 break of >=7G.
    {
      const allSeasonDates = dateRange(seasonStart, seasonEnd);
      const countLongMesaiStreaks = (
        personId: string,
        minLen = 7
      ): { count: number; totalDays: number; maxLen: number } => {
        const pMap = occupancy.get(personId);
        let run = 0;
        let count = 0;
        let totalDays = 0;
        let maxLen = 0;
        for (const d of allSeasonDates) {
          if (!pMap?.has(d)) {
            run += 1;
          } else {
            if (run >= minLen) {
              count += 1;
              totalDays += run;
              if (run > maxLen) maxLen = run;
            }
            run = 0;
          }
        }
        if (run >= minLen) {
          count += 1;
          totalDays += run;
          if (run > maxLen) maxLen = run;
        }
        return { count, totalDays, maxLen };
      };

      const isFairnessTransferSafe = (
        fromId: string,
        toId: string,
        start: string,
        end: string
      ): boolean => {
        const fromP = personById.get(fromId);
        const toP = personById.get(toId);
        if (!fromP || !toP) return false;
        if (tasraIdSet.has(fromId) || tasraIdSet.has(toId)) return false;
        if (studentPilotIdSet.has(toId)) return false;
        if (department === 'TÜMÜ' && resolvePersonnelUnit(fromP) !== resolvePersonnelUnit(toP)) {
          return false;
        }
        if (!isPersonFreeExcept(toId, start, end)) return false;
        if (hasExcuseConflict(toId, start, end)) return false;
        if (violatesDbyFirstWeek(toId, start)) return false;
        if (violatesDbyNoOverlap(toId, start, end)) return false;
        if (violatesHealthNoOverlap(toId, start, end, true, undefined)) return false;
        return true;
      };

      // Stage 0 (Pilot): Ankara'da mesaide olan başka uygun pilot varsa DBY üzerindeki beklemeyi o pilota aktar
      if (personnelType === 'Pilot') {
        const dbyStandbys = assignments
          .filter(
            a =>
              a.type === 'GOREV' &&
              !a.isFixed &&
              a.locationId &&
              standbyLocationIds.has(a.locationId) &&
              dbyIdSet.has(a.personnelId)
          )
          .slice();
        for (const sbWeek of dbyStandbys) {
          const dbyId = sbWeek.personnelId;
          const len = diffDaysInclusive(sbWeek.startDate, sbWeek.endDate);
          const freeCandidates = personnel
            .filter(
              p =>
                !dbyIdSet.has(p.id) &&
                !studentPilotIdSet.has(p.id) &&
                (department === 'Bell-429' || resolvePersonnelUnit(p) === 'Bell-429') &&
                isPersonFreeExcept(p.id, sbWeek.startDate, sbWeek.endDate) &&
                !hasExcuseConflict(p.id, sbWeek.startDate, sbWeek.endDate) &&
                !violatesDbyFirstWeek(p.id, sbWeek.startDate) &&
                !violatesDbyNoOverlap(p.id, sbWeek.startDate, sbWeek.endDate) &&
                !violatesHealthNoOverlap(p.id, sbWeek.startDate, sbWeek.endDate, true, sbWeek.locationId) &&
                (!tasraIdSet.has(p.id) || canTasraTakeStandbyBlock(p.id, sbWeek.startDate, sbWeek.endDate))
            )
            .sort((a, b) => {
              const aHealthOv = hasHealthStandbyOverlap(a.id, sbWeek.startDate, sbWeek.endDate) ? 1 : 0;
              const bHealthOv = hasHealthStandbyOverlap(b.id, sbWeek.startDate, sbWeek.endDate) ? 1 : 0;
              if (aHealthOv !== bHealthOv) return aHealthOv - bHealthOv;
              const aNext = hasFieldDutyNextWeek(a.id, sbWeek.endDate) ? 1 : 0;
              const bNext = hasFieldDutyNextWeek(b.id, sbWeek.endDate) ? 1 : 0;
              if (aNext !== bNext) return aNext - bNext;
              return (assignedStandbyDays.get(a.id) || 0) - (assignedStandbyDays.get(b.id) || 0);
            });
          if (freeCandidates.length > 0) {
            const rec = freeCandidates[0];
            clearRangeOccupancy(dbyId, sbWeek.startDate, sbWeek.endDate);
            markRange(rec.id, sbWeek.startDate, sbWeek.endDate, 'STANDBY_ANKARA');
            sbWeek.personnelId = rec.id;
            assignedStandbyDays.set(dbyId, Math.max(0, (assignedStandbyDays.get(dbyId) || 0) - len));
            assignedStandbyDays.set(rec.id, (assignedStandbyDays.get(rec.id) || 0) + len);
          }
        }
      }

      // Stage 1: Eliminate zero-7G non-Taşra personnel whenever a same-unit non-Taşra colleague
      // with >=2 breaks (or >=14G mesai streak) can absorb 1 standby week.
      for (let iter = 0; iter < 40; iter++) {
        let moved = false;
        const zeroList = personnel
          .filter(
            p =>
              !tasraIdSet.has(p.id) &&
              !studentPilotIdSet.has(p.id) &&
              (assignedStandbyDays.get(p.id) || 0) >= 7
          )
          .map(p => ({
            p,
            st: countLongMesaiStreaks(p.id, 7),
            sb: assignedStandbyDays.get(p.id) || 0,
          }))
          .filter(x => x.st.count === 0)
          .sort((a, b) => b.sb - a.sb);

        if (zeroList.length === 0) break;

        for (const needy of zeroList) {
          const needyStandbys = assignments
            .filter(
              a =>
                a.personnelId === needy.p.id &&
                a.type === 'GOREV' &&
                !a.isFixed &&
                a.locationId &&
                standbyLocationIds.has(a.locationId)
            )
            .sort(
              (a, b) =>
                Number(hasFieldDutyNextWeek(b.personnelId, b.endDate)) -
                  Number(hasFieldDutyNextWeek(a.personnelId, a.endDate)) ||
                diffDaysInclusive(b.startDate, b.endDate) -
                  diffDaysInclusive(a.startDate, a.endDate)
            );

          const recipients = personnel
            .filter(
              p =>
                p.id !== needy.p.id &&
                !tasraIdSet.has(p.id) &&
                !studentPilotIdSet.has(p.id) &&
                !(personnelType === 'Pilot' && dbyIdSet.has(p.id)) &&
                (department !== 'TÜMÜ' || resolvePersonnelUnit(p) === resolvePersonnelUnit(needy.p))
            )
            .map(p => ({
              p,
              st: countLongMesaiStreaks(p.id, 7),
              sb: assignedStandbyDays.get(p.id) || 0,
              isDby: dbyIdSet.has(p.id),
            }))
            .filter(x => x.st.count >= 2 || x.st.maxLen >= 14)
            .sort((a, b) => {
              const aDbyOver = a.isDby && a.sb >= 42 ? 1 : 0;
              const bDbyOver = b.isDby && b.sb >= 42 ? 1 : 0;
              if (aDbyOver !== bDbyOver) return aDbyOver - bDbyOver;
              if (b.st.count !== a.st.count) return b.st.count - a.st.count;
              if (b.st.totalDays !== a.st.totalDays) return b.st.totalDays - a.st.totalDays;
              return a.sb - b.sb;
            });

          for (const rec of recipients) {
            if (moved) break;
            for (const sbWeek of needyStandbys) {
              if (hasFieldDutyNextWeek(rec.p.id, sbWeek.endDate) && !hasFieldDutyNextWeek(needy.p.id, sbWeek.endDate)) {
                continue;
              }
              const len = diffDaysInclusive(sbWeek.startDate, sbWeek.endDate);
              if (len < 7) continue;
              if (!isFairnessTransferSafe(needy.p.id, rec.p.id, sbWeek.startDate, sbWeek.endDate)) {
                continue;
              }
              clearRangeOccupancy(needy.p.id, sbWeek.startDate, sbWeek.endDate);
              markRange(rec.p.id, sbWeek.startDate, sbWeek.endDate, 'STANDBY_ANKARA');

              const needyAfter = countLongMesaiStreaks(needy.p.id, 7);
              const recAfter = countLongMesaiStreaks(rec.p.id, 7);

              if (needyAfter.count >= 1 && recAfter.count >= 1) {
                sbWeek.personnelId = rec.p.id;
                assignedStandbyDays.set(
                  needy.p.id,
                  Math.max(0, (assignedStandbyDays.get(needy.p.id) || 0) - len)
                );
                assignedStandbyDays.set(rec.p.id, (assignedStandbyDays.get(rec.p.id) || 0) + len);
                moved = true;
                break;
              }
              clearRangeOccupancy(rec.p.id, sbWeek.startDate, sbWeek.endDate);
              markRange(needy.p.id, sbWeek.startDate, sbWeek.endDate, 'STANDBY_ANKARA');
            }
          }
          if (moved) break;
        }
        if (!moved) break;
      }

      // Stage 2: Smooth extreme >=7G break disparities among non-Taşra same-unit personnel
      // (difference >= 3 breaks and recipient stays >= low's new count).
      for (let iter = 0; iter < 20; iter++) {
        let moved = false;
        const unitGroups = new Map<string, Personnel[]>();
        for (const p of personnel) {
          if (tasraIdSet.has(p.id) || studentPilotIdSet.has(p.id)) continue;
          const u = department === 'TÜMÜ' ? resolvePersonnelUnit(p) : department;
          if (!unitGroups.has(u)) unitGroups.set(u, []);
          unitGroups.get(u)!.push(p);
        }

        for (const group of unitGroups.values()) {
          const stats = group
            .map(p => ({
              p,
              st: countLongMesaiStreaks(p.id, 7),
              sb: assignedStandbyDays.get(p.id) || 0,
            }))
            .sort((a, b) => a.st.count - b.st.count || b.sb - a.sb);
          if (stats.length < 2) continue;

          const low = stats[0];
          if (low.sb < 7) continue;
          const needyStandbys = assignments
            .filter(
              a =>
                a.personnelId === low.p.id &&
                a.type === 'GOREV' &&
                !a.isFixed &&
                a.locationId &&
                standbyLocationIds.has(a.locationId)
            )
            .sort(
              (a, b) =>
                diffDaysInclusive(b.startDate, b.endDate) -
                diffDaysInclusive(a.startDate, a.endDate)
            );

          for (let hi = stats.length - 1; hi > 0 && !moved; hi--) {
            const high = stats[hi];
            if (high.st.count - low.st.count < 3) break;
            if (personnelType === 'Pilot' && dbyIdSet.has(high.p.id)) continue;
            if (dbyIdSet.has(high.p.id) && high.sb >= 42) continue;

            for (const sbWeek of needyStandbys) {
              const len = diffDaysInclusive(sbWeek.startDate, sbWeek.endDate);
              if (len < 7) continue;
              if (!isFairnessTransferSafe(low.p.id, high.p.id, sbWeek.startDate, sbWeek.endDate)) {
                continue;
              }
              clearRangeOccupancy(low.p.id, sbWeek.startDate, sbWeek.endDate);
              markRange(high.p.id, sbWeek.startDate, sbWeek.endDate, 'STANDBY_ANKARA');

              const lowAfter = countLongMesaiStreaks(low.p.id, 7);
              const highAfter = countLongMesaiStreaks(high.p.id, 7);

              if (lowAfter.count > low.st.count && highAfter.count >= lowAfter.count) {
                sbWeek.personnelId = high.p.id;
                assignedStandbyDays.set(
                  low.p.id,
                  Math.max(0, (assignedStandbyDays.get(low.p.id) || 0) - len)
                );
                assignedStandbyDays.set(high.p.id, (assignedStandbyDays.get(high.p.id) || 0) + len);
                moved = true;
                break;
              }
              clearRangeOccupancy(high.p.id, sbWeek.startDate, sbWeek.endDate);
              markRange(low.p.id, sbWeek.startDate, sbWeek.endDate, 'STANDBY_ANKARA');
            }
          }
          if (moved) break;
        }
        if (!moved) break;
      }
    }
  }

  // Pass E2: Same-Amirlik / Same-Unit Field Duty & Standby Equalizer (non-Taşra, non-DBY)
  // Prevents numerical skew between peers in the same amirlik (e.g. SABRİ vs ERSEN in Personel)
  // and fixes extreme AB/G skew in standalone Bell-429 while preserving exact slot counts and all 4 Amirlik norms.
  {
    const eqDates = dateRange(seasonStart, seasonEnd);
    const rebuildEqFmi = (personId: string) => {
      for (let i = assignments.length - 1; i >= 0; i--) {
        if (assignments[i].personnelId === personId && assignments[i].type === 'FMI') {
          assignments.splice(i, 1);
        }
      }
      const pMap = occupancy.get(personId);
      if (!pMap) return;
      pMap.clear();
      const myDuties = assignments
        .filter(a => a.personnelId === personId && a.type === 'GOREV')
        .sort((a, b) => a.startDate.localeCompare(b.startDate));
      for (const a of myDuties) {
        const isSb = Boolean(a.locationId && standbyLocationIds.has(a.locationId));
        markRange(personId, a.startDate, a.endDate, isSb ? 'STANDBY_ANKARA' : 'GOREV');
      }
      const fieldDuties = myDuties.filter(
        a => !(a.locationId && standbyLocationIds.has(a.locationId))
      );
      for (let i = 0; i < fieldDuties.length; i++) {
        const cur = fieldDuties[i];
        const next = fieldDuties[i + 1];
        if (next && addDays(cur.endDate, 1) === next.startDate) continue;
        const dFmi = cur.isSupportDuty && useTechSupport4DayFmi ? 4 : fmiDays;
        if (dFmi <= 0 || cur.endDate >= seasonEnd) continue;
        const fStart = addDays(cur.endDate, 1);
        const fEnd = minDateStr(addDays(fStart, dFmi - 1), seasonEnd);
        assignments.push({
          id: crypto.randomUUID(),
          personnelId: personId,
          startDate: fStart,
          endDate: fEnd,
          type: 'FMI',
          note: 'FMI Dinlenme',
        });
        markRange(personId, fStart, fEnd, 'FMI');
      }
    };

    const getCounts = (personId: string) => {
      let g = 0;
      let sb = 0;
      let mes = 0;
      const pMap = occupancy.get(personId);
      for (const d of eqDates) {
        const k = pMap?.get(d);
        if (k === 'GOREV') g += 1;
        else if (k === 'STANDBY_ANKARA') sb += 1;
        else if (!k) mes += 1;
      }
      return { g, sb, mes };
    };

    const isEqClean = (personId: string): boolean => {
      const myDuties = assignments
        .filter(a => a.personnelId === personId && a.type === 'GOREV')
        .sort((a, b) => a.startDate.localeCompare(b.startDate));
      let prevEnd = '';
      for (const a of myDuties) {
        if (prevEnd && a.startDate <= prevEnd) return false;
        if (hasExcuseConflict(personId, a.startDate, a.endDate)) return false;
        if (violatesDbyNoOverlap(personId, a.startDate, a.endDate)) return false;
        const aIsSb = Boolean(a.locationId && standbyLocationIds.has(a.locationId));
        if (violatesHealthNoOverlap(personId, a.startDate, a.endDate, aIsSb, a.locationId, new Set([a.id || '']))) {
          return false;
        }
        prevEnd = a.endDate;
      }
      const fieldDuties = myDuties.filter(
        a => !(a.locationId && standbyLocationIds.has(a.locationId))
      );
      let sStart = '';
      let sEnd = '';
      let sSup = false;
      const chk = () => {
        if (!sStart) return true;
        if (diffDaysInclusive(sStart, sEnd) > rotationDays) return false;
        const rf = sSup && useTechSupport4DayFmi ? 4 : fmiDays;
        if (rf > 0 && sEnd < seasonEnd) {
          const fs = addDays(sEnd, 1);
          const fe = minDateStr(addDays(fs, rf - 1), seasonEnd);
          for (const d of myDuties) {
            if (d.startDate <= fe && d.endDate >= fs) return false;
          }
        }
        return true;
      };
      for (const a of fieldDuties) {
        if (sEnd && addDays(sEnd, 1) === a.startDate) {
          sEnd = a.endDate;
          sSup = sSup || Boolean(a.isSupportDuty);
        } else {
          if (!chk()) return false;
          sStart = a.startDate;
          sEnd = a.endDate;
          sSup = Boolean(a.isSupportDuty);
        }
      }
      return chk();
    };

    const countSeasonUncovered = (members: Personnel[]): number => {
      let unc = 0;
      for (const d of allSeasonDatesForAmirlik) {
        if (!members.some(m => isPhysicallyInAnkaraMesai(m.id, d))) unc += 1;
      }
      return unc;
    };

    const allFourAmirliksOk = (days: string[]): boolean => {
      if (!enforceAmirlikNorm) return true;
      const list = [
        'Harekat Amirliği',
        'Ekip Planlama Amirliği',
        'Personel Amirliği',
        'Kalite Amirliği',
      ];
      for (const am of list) {
        const mems = amirlikMembersByKey.get(am) || [];
        const budget = b60BudgetByAmirlik.get(am) || 0;
        if (mems.length < 2) continue;
        if (
          department !== 'TÜMÜ' &&
          budget <= 0 &&
          mems.filter(m => !tasraIdSet.has(m.id) && !dbyIdSet.has(m.id)).length < 2
        ) {
          continue;
        }
        let hasGap = false;
        for (const d of days) {
          if (!mems.some(m => isPhysicallyInAnkaraMesai(m.id, d))) {
            if (budget <= 0) return false;
            hasGap = true;
            break;
          }
        }
        if (hasGap && countSeasonUncovered(mems) > budget) return false;
      }
      if (enforceSecondaryAnkara) {
        for (const roleKey of ['Harekat', 'Ekip Planlama', 'Personel', 'Kalite']) {
          const rMems = secondaryMembersByRole.get(roleKey) || [];
          const roleBudget = b60BudgetByRole.get(roleKey) || 0;
          if (rMems.length < 2) continue;
          if (
            department !== 'TÜMÜ' &&
            roleBudget <= 0 &&
            rMems.filter(m => !tasraIdSet.has(m.id) && !dbyIdSet.has(m.id)).length < 2
          ) {
            continue;
          }
          let hasGap = false;
          for (const d of days) {
            if (!rMems.some(m => isPhysicallyInAnkaraMesai(m.id, d))) {
              if (roleBudget <= 0) return false;
              hasGap = true;
              break;
            }
          }
          if (hasGap && countSeasonUncovered(rMems) > roleBudget) return false;
        }
      }
      return true;
    };

    const snap2 = (aId: string, bId: string) =>
      assignments.filter(a => a.personnelId === aId || a.personnelId === bId).map(a => ({ ...a }));
    const restore2 = (aId: string, bId: string, snap: RosterAssignment[]) => {
      for (let i = assignments.length - 1; i >= 0; i--) {
        if (assignments[i].personnelId === aId || assignments[i].personnelId === bId) {
          assignments.splice(i, 1);
        }
      }
      assignments.push(...snap);
      rebuildEqFmi(aId);
      rebuildEqFmi(bId);
    };

    // Build peer groups: (a) same amirlik + same unit + same workloadFactor (non-Taşra, non-DBY)
    const peerGroups = new Map<string, Personnel[]>();
    for (const p of personnel) {
      if (tasraIdSet.has(p.id) || dbyIdSet.has(p.id) || studentPilotIdSet.has(p.id)) continue;
      if (!p.amirlik) continue;
      const u = department === 'TÜMÜ' ? resolvePersonnelUnit(p) : department;
      const key = `${p.amirlik}|${u}|${Number(p.workloadFactor).toFixed(1)}`;
      if (!peerGroups.has(key)) peerGroups.set(key, []);
      peerGroups.get(key)!.push(p);
    }

    const equalizePairList = (pairs: Array<[Personnel, Personnel]>, gThresh: number, sbThresh: number) => {
      for (let iter = 0; iter < 16; iter++) {
        let changed = false;
        for (const [pA, pB] of pairs) {
          const cA = getCounts(pA.id);
          const cB = getCounts(pB.id);
          // 1) Duty transfer (high G -> low G)
          if (Math.abs(cA.g - cB.g) >= gThresh) {
            const high = cA.g > cB.g ? pA : pB;
            const low = cA.g > cB.g ? pB : pA;
            const hDuties = assignments
              .filter(
                a =>
                  a.personnelId === high.id &&
                  a.type === 'GOREV' &&
                  !a.isFixed &&
                  !(a.locationId && standbyLocationIds.has(a.locationId))
              )
              .sort(
                (a, b) =>
                  diffDaysInclusive(a.startDate, a.endDate) -
                  diffDaysInclusive(b.startDate, b.endDate)
              );
            for (const dAssign of hDuties) {
              const len = diffDaysInclusive(dAssign.startDate, dAssign.endDate);
              if (len > Math.abs(cA.g - cB.g) - 1) continue;
              const snap = snap2(high.id, low.id);
              const rf = dAssign.isSupportDuty && useTechSupport4DayFmi ? 4 : fmiDays;
              const chkDays = dateRange(dAssign.startDate, minDateStr(addDays(dAssign.endDate, rf), seasonEnd));
              const targetIdx = assignments.findIndex(x => x.id === dAssign.id);
              if (targetIdx === -1) continue;
              assignments[targetIdx] = { ...assignments[targetIdx], personnelId: low.id };
              rebuildEqFmi(high.id);
              rebuildEqFmi(low.id);
              if (isEqClean(high.id) && isEqClean(low.id) && allFourAmirliksOk(chkDays)) {
                changed = true;
                break;
              }
              restore2(high.id, low.id, snap);
            }
          }
          if (changed) break;

          // 2) Standby transfer (high AB -> low AB)
          const cA2 = getCounts(pA.id);
          const cB2 = getCounts(pB.id);
          if (Math.abs(cA2.sb - cB2.sb) >= sbThresh) {
            const highSb = cA2.sb > cB2.sb ? pA : pB;
            const lowSb = cA2.sb > cB2.sb ? pB : pA;
            const sList = assignments.filter(
              a =>
                a.personnelId === highSb.id &&
                a.type === 'GOREV' &&
                !a.isFixed &&
                a.locationId &&
                standbyLocationIds.has(a.locationId)
            );
            for (const sbAssign of sList) {
              const snap = snap2(highSb.id, lowSb.id);
              const chkDays = dateRange(sbAssign.startDate, sbAssign.endDate);
              const targetIdx = assignments.findIndex(x => x.id === sbAssign.id);
              if (targetIdx === -1) continue;
              assignments[targetIdx] = { ...assignments[targetIdx], personnelId: lowSb.id };
              rebuildEqFmi(highSb.id);
              rebuildEqFmi(lowSb.id);
              if (isEqClean(highSb.id) && isEqClean(lowSb.id) && allFourAmirliksOk(chkDays)) {
                changed = true;
                break;
              }
              restore2(highSb.id, lowSb.id, snap);
            }
          }
          if (changed) break;
        }
        if (!changed) break;
      }
    };

    const sameAmirlikPairs: Array<[Personnel, Personnel]> = [];
    peerGroups.forEach(group => {
      if (group.length < 2) return;
      for (let i = 0; i < group.length; i++) {
        for (let j = i + 1; j < group.length; j++) {
          sameAmirlikPairs.push([group[i], group[j]]);
        }
      }
    });
    if (sameAmirlikPairs.length > 0) {
      equalizePairList(sameAmirlikPairs, 14, 14);
    }

    // Also smooth extreme AB/G skew between Bell-429 Merkez Amirlik pilots and STD pilots (only when gap >= 28G)
    if ((department === 'TÜMÜ' || department === 'Bell-429') && personnelType === 'Pilot') {
      const b429MerkezAmirlik = personnel.filter(
        p =>
          resolvePersonnelUnit(p) === 'Bell-429' &&
          !tasraIdSet.has(p.id) &&
          !dbyIdSet.has(p.id) &&
          !studentPilotIdSet.has(p.id) &&
          Boolean(p.amirlik)
      );
      const b429MerkezStd = personnel.filter(
        p =>
          resolvePersonnelUnit(p) === 'Bell-429' &&
          !tasraIdSet.has(p.id) &&
          !dbyIdSet.has(p.id) &&
          !studentPilotIdSet.has(p.id) &&
          !p.amirlik
      );
      const crossPairs: Array<[Personnel, Personnel]> = [];
      for (const a of b429MerkezAmirlik) {
        for (const s of b429MerkezStd) {
          crossPairs.push([a, s]);
        }
      }
      if (crossPairs.length > 0) {
        equalizePairList(crossPairs, 28, 28);
      }
    }
  }

  // Pass F: Consolidate fragmented small Ankara Mesai gaps (e.g. 2+2+2+2) into contiguous
  // annual-leave blocks (preferring 7G, then 6G, 5G, 4G). Prioritizes Koşul 2 Taşra pilots
  // first, then any remaining personnel in the pool with max contiguous mesai < 7G.
  // Every move only reassigns exact days at the same locationId so daily slot counts stay exact.
  {
    const allSeasonDatesF = dateRange(seasonStart, seasonEnd);

    const rebuildFmiAndOccFor = (personId: string) => {
      // Remove existing FMI for person
      for (let i = assignments.length - 1; i >= 0; i--) {
        if (assignments[i].personnelId === personId && assignments[i].type === 'FMI') {
          assignments.splice(i, 1);
        }
      }
      const pMap = occupancy.get(personId);
      if (!pMap) return;
      pMap.clear();
      const myDuties = assignments
        .filter(a => a.personnelId === personId && a.type === 'GOREV')
        .sort((a, b) => a.startDate.localeCompare(b.startDate));
      for (const a of myDuties) {
        const isSb = Boolean(a.locationId && standbyLocationIds.has(a.locationId));
        markRange(personId, a.startDate, a.endDate, isSb ? 'STANDBY_ANKARA' : 'GOREV');
      }
      // Coalesce contiguous field duties mentally when placing FMI after each field shift end
      const fieldDuties = myDuties.filter(
        a => !(a.locationId && standbyLocationIds.has(a.locationId))
      );
      for (let i = 0; i < fieldDuties.length; i++) {
        const cur = fieldDuties[i];
        const next = fieldDuties[i + 1];
        if (next && addDays(cur.endDate, 1) === next.startDate) {
          // Contiguous same/merged duty segment: only place FMI at end of merged streak
          continue;
        }
        const dFmi = cur.isSupportDuty && useTechSupport4DayFmi ? 4 : fmiDays;
        if (dFmi <= 0 || cur.endDate >= seasonEnd) continue;
        const fStart = addDays(cur.endDate, 1);
        const fEnd = minDateStr(addDays(fStart, dFmi - 1), seasonEnd);
        assignments.push({
          id: crypto.randomUUID(),
          personnelId: personId,
          startDate: fStart,
          endDate: fEnd,
          type: 'FMI',
          note: 'FMI Dinlenme',
        });
        markRange(personId, fStart, fEnd, 'FMI');
      }
    };

    const getMesaiRuns = (personId: string): Array<{ start: string; end: string; len: number }> => {
      const pMap = occupancy.get(personId);
      const runs: Array<{ start: string; end: string; len: number }> = [];
      let s: string | null = null;
      let prev = '';
      for (const d of allSeasonDatesF) {
        if (!pMap?.has(d)) {
          if (!s) s = d;
          prev = d;
        } else if (s) {
          runs.push({ start: s, end: prev, len: diffDaysInclusive(s, prev) });
          s = null;
        }
      }
      if (s) runs.push({ start: s, end: prev, len: diffDaysInclusive(s, prev) });
      return runs;
    };

    const isPersonScheduleClean = (personId: string): boolean => {
      const myDuties = assignments
        .filter(a => a.personnelId === personId && a.type === 'GOREV')
        .sort((a, b) => a.startDate.localeCompare(b.startDate));
      // 1) No duty overlap & valid duration (field <= rotationDays, no 1-2G isolated field stub)
      let prevEnd = '';
      for (let i = 0; i < myDuties.length; i++) {
        const a = myDuties[i];
        if (prevEnd && a.startDate <= prevEnd) return false;
        if (!a.isFixed && violatesDbyFirstWeek(personId, a.startDate)) return false;
        if (hasExcuseConflict(personId, a.startDate, a.endDate)) return false;
        if (violatesDbyNoOverlap(personId, a.startDate, a.endDate)) return false;
        const aIsSb = Boolean(a.locationId && standbyLocationIds.has(a.locationId));
        if (violatesHealthNoOverlap(personId, a.startDate, a.endDate, aIsSb, a.locationId, new Set([a.id || '']))) {
          return false;
        }
        prevEnd = a.endDate;
      }
      // 2) Check merged field duty streaks: <= rotationDays and required FMI gap immediately after
      const fieldDuties = myDuties.filter(
        a => !(a.locationId && standbyLocationIds.has(a.locationId))
      );
      let sStart = '';
      let sEnd = '';
      let sSupport = false;
      const checkStreak = () => {
        if (!sStart) return true;
        const streakLen = diffDaysInclusive(sStart, sEnd);
        if (streakLen > rotationDays) return false;
        if (streakLen < 3 && sStart > firstDutyStart && sEnd < seasonEnd) return false;
        const reqFmi = sSupport && useTechSupport4DayFmi ? 4 : fmiDays;
        if (reqFmi > 0 && sEnd < seasonEnd) {
          const fStart = addDays(sEnd, 1);
          const fEnd = minDateStr(addDays(fStart, reqFmi - 1), seasonEnd);
          for (const d of myDuties) {
            if (d.startDate <= fEnd && d.endDate >= fStart) return false;
          }
        }
        return true;
      };
      for (const a of fieldDuties) {
        if (sEnd && addDays(sEnd, 1) === a.startDate) {
          sEnd = a.endDate;
          sSupport = sSupport || Boolean(a.isSupportDuty);
        } else {
          if (!checkStreak()) return false;
          sStart = a.startDate;
          sEnd = a.endDate;
          sSupport = Boolean(a.isSupportDuty);
        }
      }
      if (!checkStreak()) return false;
      return true;
    };

    const countAmirlikUncoveredAllSeason = (members: Personnel[]): number => {
      let unc = 0;
      for (const d of allSeasonDatesForAmirlik) {
        if (!members.some(m => isPhysicallyInAnkaraMesai(m.id, d))) unc += 1;
      }
      return unc;
    };

    const preservesMandatoryAmirliksOn = (days: string[]): boolean => {
      if (!enforceAmirlikNorm) return true;
      const mandatory = [
        'Harekat Amirliği',
        'Ekip Planlama Amirliği',
        'Personel Amirliği',
        'Kalite Amirliği',
      ];
      for (const amName of mandatory) {
        const members = amirlikMembersByKey.get(amName) || [];
        const budget = b60BudgetByAmirlik.get(amName) || 0;
        if (members.length < 2) continue;
        if (
          department !== 'TÜMÜ' &&
          budget <= 0 &&
          members.filter(m => !tasraIdSet.has(m.id) && !dbyIdSet.has(m.id)).length < 2
        ) {
          continue;
        }
        let hasGap = false;
        for (const d of days) {
          if (!members.some(m => isPhysicallyInAnkaraMesai(m.id, d))) {
            if (budget <= 0) return false;
            hasGap = true;
            break;
          }
        }
        if (hasGap && countAmirlikUncoveredAllSeason(members) > budget) return false;
      }
      if (enforceSecondaryAnkara) {
        for (const roleKey of ['Harekat', 'Ekip Planlama', 'Personel', 'Kalite']) {
          const rMems = secondaryMembersByRole.get(roleKey) || [];
          const roleBudget = b60BudgetByRole.get(roleKey) || 0;
          if (rMems.length < 2) continue;
          if (
            department !== 'TÜMÜ' &&
            roleBudget <= 0 &&
            rMems.filter(m => !tasraIdSet.has(m.id) && !dbyIdSet.has(m.id)).length < 2
          ) {
            continue;
          }
          let hasGap = false;
          for (const d of days) {
            if (!rMems.some(m => isPhysicallyInAnkaraMesai(m.id, d))) {
              if (roleBudget <= 0) return false;
              hasGap = true;
              break;
            }
          }
          if (hasGap && countAmirlikUncoveredAllSeason(rMems) > roleBudget) return false;
        }
      }
      return true;
    };

    // Helper: Snapshot assignments for rollback
    const snapshotPersonAssignments = (idA: string, idB: string) =>
      assignments
        .filter(a => a.personnelId === idA || a.personnelId === idB)
        .map(a => ({ ...a }));

    const restorePersonAssignments = (idA: string, idB: string, snap: RosterAssignment[]) => {
      for (let i = assignments.length - 1; i >= 0; i--) {
        if (assignments[i].personnelId === idA || assignments[i].personnelId === idB) {
          assignments.splice(i, 1);
        }
      }
      assignments.push(...snap);
      rebuildFmiAndOccFor(idA);
      rebuildFmiAndOccFor(idB);
    };

    // Helper: Transfer exact slice [sliceStart..sliceEnd] of assignment `src` from `src.personnelId` to `toId`
    const applyDutySliceTransfer = (
      srcId: string,
      sliceStart: string,
      sliceEnd: string,
      toId: string
    ): boolean => {
      const idx = assignments.findIndex(a => a.id === srcId);
      if (idx === -1) return false;
      const orig = assignments[idx];
      if (sliceStart < orig.startDate || sliceEnd > orig.endDate || sliceStart > sliceEnd) {
        return false;
      }
      assignments.splice(idx, 1);
      if (orig.startDate < sliceStart) {
        assignments.push({
          ...orig,
          id: crypto.randomUUID(),
          endDate: addDays(sliceStart, -1),
        });
      }
      if (sliceEnd < orig.endDate) {
        assignments.push({
          ...orig,
          id: crypto.randomUUID(),
          startDate: addDays(sliceEnd, 1),
        });
      }
      assignments.push({
        ...orig,
        id: crypto.randomUUID(),
        personnelId: toId,
        startDate: sliceStart,
        endDate: sliceEnd,
      });
      return true;
    };

    // Priority order handled below in 3 fair rounds: Taşra 1st block -> Non-Taşra 1st block -> Taşra 2nd block
    const tryConsolidateOneBlock = (
      target: Personnel,
      goalLen: number,
      maxAllowedMesForTasra: number,
      excludeStartEnd?: Set<string>
    ): boolean => {
      const isTargetTasra = tasraIdSet.has(target.id);
      const tUnit = resolvePersonnelUnit(target);
      const curRuns = getMesaiRuns(target.id);
      const fieldDuties = assignments
        .filter(
          a =>
            a.personnelId === target.id &&
            a.type === 'GOREV' &&
            !a.isFixed &&
            !(a.locationId && standbyLocationIds.has(a.locationId))
        )
        .sort((a, b) => a.startDate.localeCompare(b.startDate));

      type CandidateSlice = {
        a: RosterAssignment;
        sliceStart: string;
        sliceEnd: string;
        k: number;
        checkEndAfter: string;
        priority: number; // 0 = expands existing gap, 1 = standalone block inside/of duty
      };

      const candidateSlices: CandidateSlice[] = [];

      const tasraHomeCoverageOkForCity = (locId: string, checkStart: string, checkEnd: string): boolean => {
        if (!isBell429Kosul2 || personnelType !== 'Pilot') return true;
        const cityPilots = kosul2PilotsByLocId.get(locId) || [];
        if (cityPilots.length < 2) return true;
        const cStart = maxDateStr(checkStart, firstDutyStart);
        const cEnd = minDateStr(checkEnd, seasonEnd);
        for (const d of dateRange(cStart, cEnd)) {
          const hasLocalHome = cityPilots.some(cp =>
            assignments.some(
              a =>
                a.personnelId === cp.id &&
                a.type === 'GOREV' &&
                a.locationId === locId &&
                a.startDate <= d &&
                a.endDate >= d
            )
          );
          if (!hasLocalHome) return false;
        }
        return true;
      };

      const targetHomeLocId = isTargetTasra ? homeLocIdByRegionalId.get(target.id) : undefined;

      for (const a of fieldDuties) {
        // Perşembe kuralı ve saha periyot bütünlüğü:
        // Saha görevleri asla 5G/9G/12G veya Perşembe dışı bir güne bölünmez;
        // Pass F yalnızca tam vardiya (14G veya mevcut açılış 7G) devriyle boşlukları birleştirir.
        if (a.startDate <= firstWeekEnd) continue;
        if (parseDateUTC(a.startDate).getUTCDay() !== dutyStartDayOfWeek) continue;
        const dutyLen = diffDaysInclusive(a.startDate, a.endDate);
        const reqFmi = a.isSupportDuty && useTechSupport4DayFmi ? 4 : fmiDays;
        if (dutyLen >= 7 && (dutyLen === rotationDays || dutyLen === 7)) {
          const adjBefore = curRuns.some(r => addDays(r.end, 1) === a.startDate && !excludeStartEnd?.has(r.start));
          const adjAfter = curRuns.some(r => r.start === addDays(addDays(a.endDate, reqFmi), 1) && !excludeStartEnd?.has(r.start));
          candidateSlices.push({
            a,
            sliceStart: a.startDate,
            sliceEnd: a.endDate,
            k: dutyLen,
            checkEndAfter: addDays(a.endDate, reqFmi),
            priority: adjBefore || adjAfter ? 0 : 1,
          });
        }
      }

      if (candidateSlices.length === 0) return false;
      candidateSlices.sort((x, y) => x.priority - y.priority || x.k - y.k);

      const getCurrentFieldDaysF = (personId: string): number =>
        assignments
          .filter(
            a =>
              a.personnelId === personId &&
              a.type === 'GOREV' &&
              !(a.locationId && standbyLocationIds.has(a.locationId))
          )
          .reduce((s, a) => s + diffDaysInclusive(a.startDate, a.endDate), 0);

      // Rank donor colleagues: same-unit, lowest target completion ratio & high free mesai.
      // Never dump slices onto 0.5 DBYs when they are already at/above proportional target.
      const unitMinHigherFactorField = new Map<string, number>();
      for (const p of personnel) {
        if (tasraIdSet.has(p.id) || studentPilotIdSet.has(p.id) || dbyIdSet.has(p.id)) continue;
        if ((Number(p.workloadFactor) || 0) < 0.65) continue;
        const u = department === 'TÜMÜ' ? resolvePersonnelUnit(p) : department;
        const curF = getCurrentFieldDaysF(p.id);
        const prevMin = unitMinHigherFactorField.get(u);
        if (prevMin === undefined || curF < prevMin) {
          unitMinHigherFactorField.set(u, curF);
        }
      }

      const donors = personnel
        .filter(q => {
          if (q.id === target.id || studentPilotIdSet.has(q.id)) return false;
          if (department === 'TÜMÜ' && resolvePersonnelUnit(q) !== tUnit) return false;
          if (tasraIdSet.has(q.id)) {
            return personnelType === 'Uçuş Teknisyeni' && !isTargetTasra;
          }
          return true;
        })
        .map(q => {
          const qRuns = getMesaiRuns(q.id);
          const qTotalMes = qRuns.reduce((s, r) => s + r.len, 0);
          const qMax = Math.max(0, ...qRuns.map(r => r.len));
          const qIsTasra = tasraIdSet.has(q.id);
          const qField = getCurrentFieldDaysF(q.id);
          const qTarget = Math.max(
            1,
            proportionalFieldTargetById.get(q.id) ?? stats.baseDutyDays * (Number(q.workloadFactor) || 1.0)
          );
          const qRatio = qField / qTarget;
          return { q, qTotalMes, qMax, qIsTasra, qField, qTarget, qRatio };
        })
        .filter(x => {
          if (x.qIsTasra) return x.qTotalMes >= 26 && x.qMax >= 9;
          if (!(x.qTotalMes >= 16 && x.qMax >= 7)) return false;
          if (dbyIdSet.has(x.q.id)) {
            const unitFloor = unitMinHigherFactorField.get(tUnit) ?? 999;
            if (x.qField >= Math.round(x.qTarget * 1.1) || x.qField >= unitFloor - 4) {
              return false;
            }
          }
          return true;
        })
        .sort(
          (a, b) =>
            Number(a.qIsTasra) - Number(b.qIsTasra) ||
            Number(dbyIdSet.has(a.q.id)) - Number(dbyIdSet.has(b.q.id)) ||
            Math.round(a.qRatio * 10) - Math.round(b.qRatio * 10) ||
            b.qTotalMes - a.qTotalMes ||
            b.qMax - a.qMax
        );

      const prevQualCount = curRuns.filter(r => r.len >= goalLen).length;

      for (const sl of candidateSlices) {
        if (violatesDbyFirstWeek(target.id, sl.sliceStart)) continue;
        const sliceDays = dateRange(sl.sliceStart, sl.sliceEnd);
        for (const dInfo of donors) {
          const qId = dInfo.q.id;
          if (violatesDbyFirstWeek(qId, sl.sliceStart)) continue;
          const qMap = occupancy.get(qId);
          let qFree = true;
          for (const d of sliceDays) {
            if (qMap?.has(d)) {
              qFree = false;
              break;
            }
          }
          if (!qFree) continue;

          const snap = snapshotPersonAssignments(target.id, qId);
          const checkDays = dateRange(sl.sliceStart, minDateStr(sl.checkEndAfter, seasonEnd));

          if (!sl.a.id || !applyDutySliceTransfer(sl.a.id, sl.sliceStart, sl.sliceEnd, qId)) {
            restorePersonAssignments(target.id, qId, snap);
            continue;
          }
          rebuildFmiAndOccFor(target.id);
          rebuildFmiAndOccFor(qId);

          const newTargetRuns = getMesaiRuns(target.id);
          const newTargetMax = Math.max(0, ...newTargetRuns.map(r => r.len));
          const newTargetQualCount = newTargetRuns.filter(r => r.len >= goalLen).length;
          const newQMax = Math.max(0, ...getMesaiRuns(qId).map(r => r.len));

          const targetImproved = excludeStartEnd
            ? newTargetQualCount > prevQualCount
            : newTargetMax >= goalLen;

          if (
            targetImproved &&
            newQMax >= Math.min(7, dInfo.qMax) &&
            isPersonScheduleClean(target.id) &&
            isPersonScheduleClean(qId) &&
            preservesMandatoryAmirliksOn(checkDays) &&
            (!targetHomeLocId ||
              tasraHomeCoverageOkForCity(targetHomeLocId, sl.a.startDate, sl.checkEndAfter))
          ) {
            const newTargetMes = newTargetRuns.reduce((s, r) => s + r.len, 0);
            if (!isTargetTasra || newTargetMes <= maxAllowedMesForTasra) {
              return true;
            }
          }
          restorePersonAssignments(target.id, qId, snap);
        }
      }
      return false;
    };

    const tasraTargets = personnel.filter(p => !studentPilotIdSet.has(p.id) && tasraIdSet.has(p.id));
    const nonTasraTargets = personnel.filter(p => !studentPilotIdSet.has(p.id) && !tasraIdSet.has(p.id));
    const targetGoals = [7, 6, 5, 4];

    // Round 1A: Give every Koşul 2 Taşra pilot their FIRST contiguous block before anyone takes a 2nd block
    for (const target of tasraTargets) {
      const curMax = Math.max(0, ...getMesaiRuns(target.id).map(r => r.len));
      if (curMax >= 7) continue;
      let done = false;
      // Prefer keeping total MES <= 21G first (gap-expansion 2+5=7G)
      for (const goalLen of targetGoals) {
        if (curMax >= goalLen) {
          done = true;
          break;
        }
        if (tryConsolidateOneBlock(target, goalLen, 21)) {
          done = true;
          break;
        }
      }
      // If a standalone 7G/6G block is the only feasible way off 2G/4G/5G (e.g. 16+7=23G), allow up to 23G
      if (!done) {
        for (const goalLen of [7, 6]) {
          if (curMax >= goalLen) break;
          if (tryConsolidateOneBlock(target, goalLen, 23)) break;
        }
      }
    }

    // Round 1B: Give every remaining non-Taşra person in the pool their best contiguous block (7 -> 6 -> 5 -> 4G)
    for (const target of nonTasraTargets) {
      const curMax = Math.max(0, ...getMesaiRuns(target.id).map(r => r.len));
      if (curMax >= 7) continue;
      for (const goalLen of targetGoals) {
        if (curMax >= goalLen) break;
        if (tryConsolidateOneBlock(target, goalLen, 21)) break;
      }
    }

    // Round 2: Second contiguous block for Koşul 2 Taşra pilots (aiming for 7G+7G style when feasible within <= 26G MES)
    for (const target of tasraTargets) {
      const runsAfterFirst = getMesaiRuns(target.id);
      const totalMesNow = runsAfterFirst.reduce((s, r) => s + r.len, 0);
      const alreadyTwoGood = runsAfterFirst.filter(r => r.len >= 7).length >= 2;
      if (!alreadyTwoGood && totalMesNow <= 21) {
        const existingLongStarts = new Set(
          runsAfterFirst.filter(r => r.len >= 4).map(r => r.start)
        );
        for (const goalLen of targetGoals) {
          if (tryConsolidateOneBlock(target, goalLen, 26, existingLongStarts)) break;
        }
      }
    }

    // Post-Pass-F Taşra 28G Bekleme Top-Up & Sağlık Çifti Bekleme Ayrımı:
    // Pass F mesai bloklarını birleştirdikten sonra ortaya çıkan temiz 7G boşluklarda 28G altında kalmış
    // Koşul 2 Taşra pilotlarına eksik bekleme haftasını devreder.
    if (isBell429Kosul2 && personnelType === 'Pilot' && enforceTasra28DayStandby) {
      const countSbDays = (personId: string): number =>
        assignments
          .filter(
            a =>
              a.personnelId === personId &&
              a.type === 'GOREV' &&
              a.locationId &&
              standbyLocationIds.has(a.locationId)
          )
          .reduce((s, a) => s + diffDaysInclusive(a.startDate, a.endDate), 0);

      const hasAdjSb = (personId: string, bStart: string, bEnd: string, ignoreId?: string): boolean => {
        const bS = parseDateUTC(bStart).getTime();
        const bE = parseDateUTC(bEnd).getTime();
        const bLen = diffDaysInclusive(bStart, bEnd);
        for (const a of assignments) {
          if (a.id === ignoreId) continue;
          if (a.personnelId !== personId || a.type !== 'GOREV') continue;
          if (!a.locationId || !standbyLocationIds.has(a.locationId)) continue;
          const aS = parseDateUTC(a.startDate).getTime();
          const aE = parseDateUTC(a.endDate).getTime();
          const gA = Math.round((bS - aE) / 86400000) - 1;
          const gB = Math.round((aS - bE) / 86400000) - 1;
          if (gA >= -bLen && gA < 7 && bS >= aS) return true;
          if (gB >= -bLen && gB < 7 && aS >= bS) return true;
        }
        return false;
      };

      const isFreeRangeClean = (personId: string, start: string, end: string): boolean => {
        const pMap = occupancy.get(personId);
        if (!pMap) return false;
        return dateRange(start, end).every(d => !pMap.has(d));
      };

      const tasraHomeOkPost = (locId: string | undefined, checkStart: string, checkEnd: string): boolean => {
        if (!locId || !isBell429Kosul2 || personnelType !== 'Pilot') return true;
        const cityPilots = kosul2PilotsByLocId.get(locId) || [];
        if (cityPilots.length < 2) return true;
        const cStart = maxDateStr(checkStart, firstDutyStart);
        const cEnd = minDateStr(checkEnd, seasonEnd);
        for (const d of dateRange(cStart, cEnd)) {
          const hasLocal = cityPilots.some(cp =>
            assignments.some(
              a =>
                a.personnelId === cp.id &&
                a.type === 'GOREV' &&
                a.locationId === locId &&
                a.startDate <= d &&
                a.endDate >= d
            )
          );
          if (!hasLocal) return false;
        }
        return true;
      };

      const countFieldDaysPost = (personId: string): number =>
        assignments
          .filter(
            a =>
              a.personnelId === personId &&
              a.type === 'GOREV' &&
              !(a.locationId && standbyLocationIds.has(a.locationId))
          )
          .reduce((s, a) => s + diffDaysInclusive(a.startDate, a.endDate), 0);

      for (const tPerson of tasraTargets) {
        const tTargetSb = getPersonTasraStandbyTarget(tPerson.id);
        // Hedef 7'nin katıysa, sezon başı/sonu <7G kısmi bekleme parçalarını merkez pilota devredip tam 7G hafta alınabilmesini sağla
        if (tTargetSb > 0 && tTargetSb % 7 === 0) {
          const shortSbs = assignments.filter(
            a =>
              a.personnelId === tPerson.id &&
              a.type === 'GOREV' &&
              !a.isFixed &&
              a.locationId &&
              standbyLocationIds.has(a.locationId) &&
              diffDaysInclusive(a.startDate, a.endDate) < 7
          );
          for (const ssb of shortSbs) {
            const mRecip = personnel
              .filter(
                q =>
                  !tasraIdSet.has(q.id) &&
                  !dbyIdSet.has(q.id) &&
                  !studentPilotIdSet.has(q.id) &&
                  (department === 'Bell-429' || resolvePersonnelUnit(q) === 'Bell-429') &&
                  isFreeRangeClean(q.id, ssb.startDate, ssb.endDate) &&
                  !hasExcuseConflict(q.id, ssb.startDate, ssb.endDate) &&
                  !violatesHealthNoOverlap(q.id, ssb.startDate, ssb.endDate, true, ssb.locationId)
              )
              .sort((a, b) => countSbDays(a.id) - countSbDays(b.id))[0];
            if (!mRecip) continue;
            const snap = snapshotPersonAssignments(tPerson.id, mRecip.id);
            ssb.personnelId = mRecip.id;
            rebuildFmiAndOccFor(tPerson.id);
            rebuildFmiAndOccFor(mRecip.id);
            if (!preservesMandatoryAmirliksOn(dateRange(ssb.startDate, ssb.endDate))) {
              restorePersonAssignments(tPerson.id, mRecip.id, snap);
            }
          }
        }
        for (let iter = 0; iter < Math.max(4, Math.ceil(tTargetSb / 7) + 2); iter++) {
          const curSb = countSbDays(tPerson.id);
          if (curSb >= tTargetSb) break;
          const donorsSb = assignments
            .filter(
              a =>
                a.type === 'GOREV' &&
                !a.isFixed &&
                a.locationId &&
                standbyLocationIds.has(a.locationId) &&
                !tasraIdSet.has(a.personnelId)
            )
            .sort((a, b) => countSbDays(b.personnelId) - countSbDays(a.personnelId));
          let fixedOne = false;
          // Adım 1: Temiz boş haftaya doğrudan bekleme devral (önce donor >= 21G, yetmezse donor >= 7G)
          for (const minDonorRemaining of [21, 7]) {
            for (const aDon of donorsSb) {
              const len = diffDaysInclusive(aDon.startDate, aDon.endDate);
              if (tTargetSb % 7 === 0 && len < 7) continue;
              if (curSb + len > tTargetSb) continue;
              if (countSbDays(aDon.personnelId) - len < minDonorRemaining) continue;
              if (!isFreeRangeClean(tPerson.id, aDon.startDate, aDon.endDate)) continue;
              if (hasExcuseConflict(tPerson.id, aDon.startDate, aDon.endDate)) continue;
              if (violatesDbyFirstWeek(tPerson.id, aDon.startDate)) continue;
              if (violatesDbyNoOverlap(tPerson.id, aDon.startDate, aDon.endDate)) continue;
              if (violatesHealthNoOverlap(tPerson.id, aDon.startDate, aDon.endDate, true, aDon.locationId)) continue;
              if (hasAdjSb(tPerson.id, aDon.startDate, aDon.endDate)) continue;
              const dId = aDon.personnelId;
              const snap = snapshotPersonAssignments(dId, tPerson.id);
              aDon.personnelId = tPerson.id;
              rebuildFmiAndOccFor(dId);
              rebuildFmiAndOccFor(tPerson.id);
              if (isPersonScheduleClean(tPerson.id) && preservesMandatoryAmirliksOn(dateRange(aDon.startDate, aDon.endDate))) {
                fixedOne = true;
                break;
              }
              restorePersonAssignments(dId, tPerson.id, snap);
            }
            if (fixedOne) break;
          }
          if (fixedOne) continue;

          // Adım 2: Ardışıklık nedeniyle bloke olan boş hafta için tPerson'un mevcut bir beklemesini kaydırıp 2'li takas yap
          const mySbs = assignments.filter(
            a =>
              a.personnelId === tPerson.id &&
              a.type === 'GOREV' &&
              !a.isFixed &&
              a.locationId &&
              standbyLocationIds.has(a.locationId)
          );
          step2Loop: for (const mySb of mySbs) {
            const swapPeers = personnel
              .filter(
                q =>
                  !tasraIdSet.has(q.id) &&
                  !dbyIdSet.has(q.id) &&
                  !studentPilotIdSet.has(q.id) &&
                  (department === 'Bell-429' || resolvePersonnelUnit(q) === 'Bell-429') &&
                  isFreeRangeClean(q.id, mySb.startDate, mySb.endDate) &&
                  !hasExcuseConflict(q.id, mySb.startDate, mySb.endDate) &&
                  !violatesHealthNoOverlap(q.id, mySb.startDate, mySb.endDate, true, mySb.locationId)
              )
              .sort((a, b) => countSbDays(a.id) - countSbDays(b.id));
            if (swapPeers.length === 0) continue;
            const qPeer = swapPeers[0];
            for (const candA of donorsSb) {
              if (candA.id === mySb.id) continue;
              if (candA.startDate === mySb.startDate && candA.endDate === mySb.endDate) continue;
              const lenA = diffDaysInclusive(candA.startDate, candA.endDate);
              if (tTargetSb % 7 === 0 && lenA < 7) continue;
              if (curSb - diffDaysInclusive(mySb.startDate, mySb.endDate) + lenA > tTargetSb) continue;
              if (!isFreeRangeClean(tPerson.id, candA.startDate, candA.endDate)) continue;
              if (hasExcuseConflict(tPerson.id, candA.startDate, candA.endDate)) continue;
              if (hasAdjSb(tPerson.id, candA.startDate, candA.endDate, mySb.id)) continue;
              // Ayrıca candA dışında kalan tPerson için ikinci bir boş hafta da açılabilir mi?
              for (const candB of donorsSb) {
                if (candB.id === candA.id || candB.id === mySb.id) continue;
                const lenB = diffDaysInclusive(candB.startDate, candB.endDate);
                if (tTargetSb % 7 === 0 && lenB < 7) continue;
                if (curSb - diffDaysInclusive(mySb.startDate, mySb.endDate) + lenA + lenB > tTargetSb) continue;
                if (!isFreeRangeClean(tPerson.id, candB.startDate, candB.endDate)) continue;
                if (hasExcuseConflict(tPerson.id, candB.startDate, candB.endDate)) continue;
                // candA ve candB kendi aralarında ardışık olmamalı
                const gAB = Math.round((parseDateUTC(candB.startDate).getTime() - parseDateUTC(candA.endDate).getTime()) / 86400000) - 1;
                const gBA = Math.round((parseDateUTC(candA.startDate).getTime() - parseDateUTC(candB.endDate).getTime()) / 86400000) - 1;
                if ((candB.startDate >= candA.startDate && gAB < 7) || (candA.startDate >= candB.startDate && gBA < 7)) continue;
                if (hasAdjSb(tPerson.id, candB.startDate, candB.endDate, mySb.id)) continue;

                const touched = Array.from(new Set([tPerson.id, qPeer.id, candA.personnelId, candB.personnelId]));
                const saved = assignments.filter(x => touched.includes(x.personnelId)).map(x => ({ ...x }));
                mySb.personnelId = qPeer.id;
                candA.personnelId = tPerson.id;
                candB.personnelId = tPerson.id;
                touched.forEach(rebuildFmiAndOccFor);
                const chkD = [...dateRange(mySb.startDate, mySb.endDate), ...dateRange(candA.startDate, candA.endDate), ...dateRange(candB.startDate, candB.endDate)];
                if (touched.every(isPersonScheduleClean) && preservesMandatoryAmirliksOn(chkD)) {
                  fixedOne = true;
                  break step2Loop;
                }
                for (let k = assignments.length - 1; k >= 0; k--) {
                  if (touched.includes(assignments[k].personnelId)) assignments.splice(k, 1);
                }
                assignments.push(...saved);
                touched.forEach(rebuildFmiAndOccFor);
              }
            }
          }
          if (fixedOne) continue;

          // Adım 3: Aşırı saha yükü nedeniyle hedef beklemeye yer kalmayan Taşra pilotundan 1 saha vardiyasını
          // eksik merkez pilota devredip açılan haftaya 1 bekleme haftası yerleştir (önce 14G > firstWeekEnd, yetmezse 7G/açılış dahil)
          const tDuties = assignments
            .filter(
              a =>
                a.personnelId === tPerson.id &&
                a.type === 'GOREV' &&
                !a.isFixed &&
                !(a.locationId && standbyLocationIds.has(a.locationId)) &&
                diffDaysInclusive(a.startDate, a.endDate) >= 7
            )
            .sort((a, b) => {
              const aPref = a.startDate > firstWeekEnd && diffDaysInclusive(a.startDate, a.endDate) === rotationDays ? 0 : 1;
              const bPref = b.startDate > firstWeekEnd && diffDaysInclusive(b.startDate, b.endDate) === rotationDays ? 0 : 1;
              if (aPref !== bPref) return aPref - bPref;
              return a.startDate.localeCompare(b.startDate);
            });
          const centerTargets = personnel
            .filter(
              q =>
                !tasraIdSet.has(q.id) &&
                !dbyIdSet.has(q.id) &&
                !studentPilotIdSet.has(q.id) &&
                (department === 'Bell-429' || resolvePersonnelUnit(q) === 'Bell-429')
            )
            .sort((a, b) => {
              const aRatio = countFieldDaysPost(a.id) / Math.max(1, Number(a.workloadFactor) || 1);
              const bRatio = countFieldDaysPost(b.id) / Math.max(1, Number(b.workloadFactor) || 1);
              return aRatio - bRatio;
            });

          const homeLocCheck = homeLocIdByRegionalId.get(tPerson.id);
          const tryStep3 = (requireHomeOk: boolean): boolean => {
            for (const td of tDuties) {
              const rf = td.isSupportDuty && useTechSupport4DayFmi ? 4 : fmiDays;
              const dutyWinEnd = minDateStr(addDays(td.endDate, rf), seasonEnd);
              const dutyWinDays = dateRange(td.startDate, dutyWinEnd);
              if (
                requireHomeOk &&
                (!tasraHomeOkPost(td.locationId, td.startDate, dutyWinEnd) ||
                  (homeLocCheck && !tasraHomeOkPost(homeLocCheck, td.startDate, dutyWinEnd)))
              ) {
                continue;
              }
              for (const mPeer of centerTargets) {
                if (hasExcuseConflict(mPeer.id, td.startDate, dutyWinEnd)) continue;
                if (violatesHealthNoOverlap(mPeer.id, td.startDate, dutyWinEnd, false, td.locationId)) continue;
                // mPeer'in sadece STANDBY_ANKARA blokları çakışıyorsa onları geçici olarak diğer merkez/taşra personele kaydır
                const mMap = occupancy.get(mPeer.id);
                let blockedByHard = false;
                for (const d of dutyWinDays) {
                  const occKind = mMap?.get(d);
                  if (occKind && occKind !== 'STANDBY_ANKARA') {
                    blockedByHard = true;
                    break;
                  }
                }
                if (blockedByHard) continue;
                const blockingSbs = assignments
                  .filter(
                    a =>
                      a.personnelId === mPeer.id &&
                      a.type === 'GOREV' &&
                      a.locationId &&
                      standbyLocationIds.has(a.locationId) &&
                      a.startDate <= dutyWinEnd &&
                      a.endDate >= td.startDate
                  )
                  .sort((a, b) => {
                    const aAdj = hasAdjSb(tPerson.id, a.startDate, a.endDate) ? 1 : 0;
                    const bAdj = hasAdjSb(tPerson.id, b.startDate, b.endDate) ? 1 : 0;
                    return aAdj - bAdj || a.startDate.localeCompare(b.startDate);
                  });
                if (blockingSbs.some(b => b.isFixed)) continue;

                const touchedIds = new Set<string>([tPerson.id, mPeer.id]);
                const snapBase = assignments.map(x => ({ ...x }));

                const tdIdx = assignments.findIndex(x => x.id === td.id);
                if (tdIdx === -1) continue;
                assignments[tdIdx] = { ...assignments[tdIdx], personnelId: mPeer.id };

                let sbMoveOk = true;
                for (const bsb of blockingSbs) {
                  const lenB = diffDaysInclusive(bsb.startDate, bsb.endDate);
                  // Önce tPerson bu bsb'yi alabiliyorsa doğrudan tPerson'a ver!
                  if (
                    !(tTargetSb % 7 === 0 && lenB < 7) &&
                    countSbDays(tPerson.id) + lenB <= tTargetSb &&
                    !hasExcuseConflict(tPerson.id, bsb.startDate, bsb.endDate) &&
                    !violatesHealthNoOverlap(tPerson.id, bsb.startDate, bsb.endDate, true, bsb.locationId) &&
                    !hasAdjSb(tPerson.id, bsb.startDate, bsb.endDate)
                  ) {
                    bsb.personnelId = tPerson.id;
                    continue;
                  }
                  const altRecip = personnel
                    .filter(
                      r =>
                        r.id !== mPeer.id &&
                        r.id !== tPerson.id &&
                        !studentPilotIdSet.has(r.id) &&
                        (department === 'Bell-429' || resolvePersonnelUnit(r) === 'Bell-429') &&
                        !dbyIdSet.has(r.id) &&
                        isFreeRangeClean(r.id, bsb.startDate, bsb.endDate) &&
                        !hasExcuseConflict(r.id, bsb.startDate, bsb.endDate) &&
                        !violatesHealthNoOverlap(r.id, bsb.startDate, bsb.endDate, true, bsb.locationId) &&
                        (!tasraIdSet.has(r.id) || (countSbDays(r.id) + lenB <= getPersonTasraStandbyTarget(r.id) && !hasAdjSb(r.id, bsb.startDate, bsb.endDate)))
                    )
                    .sort((a, b) => countSbDays(a.id) - countSbDays(b.id))[0];
                  if (!altRecip) {
                    sbMoveOk = false;
                    break;
                  }
                  touchedIds.add(altRecip.id);
                  bsb.personnelId = altRecip.id;
                }

                if (sbMoveOk) {
                  Array.from(touchedIds).forEach(rebuildFmiAndOccFor);
                  // Eğer tPerson hala hedefin altındaysa açılan hafta üzerinden diğer beklemelerden devral
                  if (countSbDays(tPerson.id) < tTargetSb) {
                    const extraDon = assignments
                      .filter(
                        a =>
                          a.type === 'GOREV' &&
                          !a.isFixed &&
                          a.locationId &&
                          standbyLocationIds.has(a.locationId) &&
                          !tasraIdSet.has(a.personnelId)
                      )
                      .sort((a, b) => countSbDays(b.personnelId) - countSbDays(a.personnelId))
                      .find(
                        a =>
                          !(tTargetSb % 7 === 0 && diffDaysInclusive(a.startDate, a.endDate) < 7) &&
                          countSbDays(tPerson.id) + diffDaysInclusive(a.startDate, a.endDate) <= tTargetSb &&
                          isFreeRangeClean(tPerson.id, a.startDate, a.endDate) &&
                          !hasExcuseConflict(tPerson.id, a.startDate, a.endDate) &&
                          !violatesHealthNoOverlap(tPerson.id, a.startDate, a.endDate, true, a.locationId) &&
                          !hasAdjSb(tPerson.id, a.startDate, a.endDate)
                      );
                    if (extraDon) {
                      touchedIds.add(extraDon.personnelId);
                      extraDon.personnelId = tPerson.id;
                      rebuildFmiAndOccFor(tPerson.id);
                    }
                  }
                  Array.from(touchedIds).forEach(rebuildFmiAndOccFor);
                  if (
                    countSbDays(tPerson.id) >= curSb + 7 &&
                    Array.from(touchedIds).every(isPersonScheduleClean) &&
                    preservesMandatoryAmirliksOn(dutyWinDays)
                  ) {
                    return true;
                  }
                }

                assignments.splice(0, assignments.length, ...snapBase);
                Array.from(touchedIds).forEach(rebuildFmiAndOccFor);
              }
            }
            return false;
          };

          if (tryStep3(true) || tryStep3(false)) {
            fixedOne = true;
          }
          if (!fixedOne) break;
        }
      }
    }

    // Pass H: Final Post-Consolidation Workload-Factor Proportionality Safeguard
    // Guarantees within each fleet unit that lower workloadFactor staff (especially 0.5 DBY) do not
    // carry more external field duty days than higher workloadFactor colleagues, and resolves extreme shortfalls
    // while strictly preserving all 4 Amirlik norms, health no-overlap, DBY rules, FMI, and >=7G Mesai blocks.
    {
      const getFieldTotal = (personId: string): number =>
        assignments
          .filter(
            a =>
              a.personnelId === personId &&
              a.type === 'GOREV' &&
              !(a.locationId && standbyLocationIds.has(a.locationId))
          )
          .reduce((s, a) => s + diffDaysInclusive(a.startDate, a.endDate), 0);

      const hasLongMesai = (personId: string): boolean => {
        const r = getMesaiRuns(personId);
        return r.some(x => x.len >= 7);
      };

      const canMatchExpH = (locId: string | undefined, donor: Personnel, recip: Personnel): boolean => {
        if (!supportsNewSplit || !locId) return true;
        const locObj = locById.get(locId);
        if (!locObj || resolveLocationFleetUnit(locObj, department) !== 'AT-802' || locObj.requiredMixed) {
          return true;
        }
        return (
          donor.experience === recip.experience ||
          donor.experience === 'N/F' ||
          recip.experience === 'Tecrübeli'
        );
      };

      const unitMapH = new Map<string, Personnel[]>();
      for (const p of personnel) {
        if ((isBell429Kosul2 && tasraIdSet.has(p.id)) || studentPilotIdSet.has(p.id)) continue;
        if (typeof p.targetDutyDays === 'number' && !isNaN(p.targetDutyDays) && p.targetDutyDays >= 0) continue;
        if ((Number(p.workloadFactor) || 0) <= 0) continue;
        const u = department === 'TÜMÜ' ? resolvePersonnelUnit(p) : department;
        if (!unitMapH.has(u)) unitMapH.set(u, []);
        unitMapH.get(u)!.push(p);
      }

      for (const group of unitMapH.values()) {
        if (group.length < 2) continue;
        for (let iter = 0; iter < 50; iter++) {
          let moved = false;
          const entries = group.map(p => ({
            p,
            factor: Number(p.workloadFactor) ?? 1.0,
            field: getFieldTotal(p.id),
            target: Math.max(1, proportionalFieldTargetById.get(p.id) ?? stats.baseDutyDays * (Number(p.workloadFactor) ?? 1.0)),
          }));

          const min07PlusField = entries
            .filter(e => e.factor >= 0.65)
            .reduce((m, e) => Math.min(m, e.field), Number.POSITIVE_INFINITY);

          const pairs: Array<{ donor: (typeof entries)[0]; recip: (typeof entries)[0]; sev: number }> = [];
          for (const a of entries) {
            for (const b of entries) {
              if (a.p.id === b.p.id) continue;
              const ratioA = a.field / a.target;
              const ratioB = b.field / b.target;
              const inv =
                a.factor + 0.05 < b.factor &&
                (dbyIdSet.has(a.p.id) ? a.field >= b.field : a.field > b.field + 2);
              const dbyRelief =
                a.factor <= 0.55 &&
                b.factor >= 0.65 &&
                a.field >= min07PlusField &&
                b.field < b.target + 14;
              const skew =
                (ratioA - ratioB >= 0.16 && a.field >= a.target && b.field < b.target - 4 && (a.factor <= b.factor + 0.01 || ratioB < 0.85)) ||
                (a.factor <= b.factor + 0.01 && a.field >= a.target + 8 && b.field <= b.target - 10 && (a.field - a.target) - (b.field - b.target) >= 16);
              if (!inv && !dbyRelief && !skew) continue;
              pairs.push({
                donor: a,
                recip: b,
                sev:
                  (inv ? 2000 + (b.factor - a.factor) * 100 + (a.field - b.field) : 0) +
                  (dbyRelief ? 1200 + (b.target - b.field) : 0) +
                  Math.round((ratioA - ratioB) * 100) +
                  (a.field - b.field),
              });
            }
          }
          pairs.sort((x, y) => y.sev - x.sev);

          for (const { donor, recip } of pairs) {
            const wouldInvertH = (movedDays: number) =>
              donor.factor >= recip.factor + 0.05 && donor.field - movedDays < recip.field + movedDays;
            const recipHad7 = hasLongMesai(recip.p.id);
            const donorDuties = assignments
              .filter(
                a =>
                  a.personnelId === donor.p.id &&
                  a.type === 'GOREV' &&
                  !a.isFixed &&
                  a.startDate > firstWeekEnd &&
                  !(a.locationId && standbyLocationIds.has(a.locationId))
              )
              .sort(
                (a, b) =>
                  diffDaysInclusive(a.startDate, a.endDate) - diffDaysInclusive(b.startDate, b.endDate)
              );
            const recipDuties = assignments
              .filter(
                a =>
                  a.personnelId === recip.p.id &&
                  a.type === 'GOREV' &&
                  !a.isFixed &&
                  a.startDate > firstWeekEnd &&
                  !(a.locationId && standbyLocationIds.has(a.locationId))
              )
              .sort(
                (a, b) =>
                  diffDaysInclusive(a.startDate, a.endDate) - diffDaysInclusive(b.startDate, b.endDate)
              );

            // 1) Whole-block transfer (and if blocked solely by STANDBY_ANKARA on recip, relocate those standby weeks cleanly)
            for (const dDuty of donorDuties) {
              const dLen = diffDaysInclusive(dDuty.startDate, dDuty.endDate);
              if (wouldInvertH(dLen)) continue;
              if (!canMatchExpH(dDuty.locationId, donor.p, recip.p)) continue;
              const reqFmi = dDuty.isSupportDuty && useTechSupport4DayFmi ? 4 : fmiDays;
              const winEnd = minDateStr(addDays(dDuty.endDate, reqFmi), seasonEnd);
              const checkDays = dateRange(dDuty.startDate, winEnd);
              const snap = snapshotPersonAssignments(donor.p.id, recip.p.id);
              const idx = assignments.findIndex(x => x.id === dDuty.id);
              if (idx === -1) continue;
              assignments[idx] = { ...assignments[idx], personnelId: recip.p.id };
              rebuildFmiAndOccFor(donor.p.id);
              rebuildFmiAndOccFor(recip.p.id);
              if (
                isPersonScheduleClean(donor.p.id) &&
                isPersonScheduleClean(recip.p.id) &&
                preservesMandatoryAmirliksOn(checkDays) &&
                (!recipHad7 || hasLongMesai(recip.p.id))
              ) {
                moved = true;
                break;
              }
              restorePersonAssignments(donor.p.id, recip.p.id, snap);

              // 1b) If recip has non-fixed STANDBY_ANKARA blocks overlapping dDuty+FMI, relocate them onto donor or a free non-DBY peer
              const overlappingSbs = assignments.filter(
                a =>
                  a.personnelId === recip.p.id &&
                  a.type === 'GOREV' &&
                  !a.isFixed &&
                  a.locationId &&
                  standbyLocationIds.has(a.locationId) &&
                  a.startDate <= winEnd &&
                  a.endDate >= dDuty.startDate
              );
              if (overlappingSbs.length > 0 && (donor.factor + 0.05 < recip.factor || donor.field - recip.field >= 14)) {
                const snapFull = assignments.map(x => ({ ...x }));
                const touchedH = new Set<string>([donor.p.id, recip.p.id]);
                const idx2 = assignments.findIndex(x => x.id === dDuty.id);
                if (idx2 !== -1) {
                  assignments[idx2] = { ...assignments[idx2], personnelId: recip.p.id };
                  let allSbMoved = true;
                  for (const sb of overlappingSbs) {
                    const sbDays = dateRange(sb.startDate, sb.endDate);
                    // Prefer donor first (since donor freed dDuty), then other Bell-429 non-DBY Center pilots
                    const altPool = [
                      donor.p,
                      ...personnel.filter(
                        q =>
                          q.id !== donor.p.id &&
                          q.id !== recip.p.id &&
                          !tasraIdSet.has(q.id) &&
                          !studentPilotIdSet.has(q.id) &&
                          (department === 'Bell-429' || resolvePersonnelUnit(q) === 'Bell-429')
                      ),
                    ].sort((a, b) => Number(dbyIdSet.has(a.id)) - Number(dbyIdSet.has(b.id)));
                    const chosenAlt = altPool.find(q => {
                      const qMap = occupancy.get(q.id);
                      if (q.id !== donor.p.id && (!qMap || !sbDays.every(d => !qMap.has(d)))) return false;
                      if (hasExcuseConflict(q.id, sb.startDate, sb.endDate)) return false;
                      if (violatesDbyFirstWeek(q.id, sb.startDate)) return false;
                      if (violatesDbyNoOverlap(q.id, sb.startDate, sb.endDate)) return false;
                      if (violatesHealthNoOverlap(q.id, sb.startDate, sb.endDate, true, sb.locationId, new Set([sb.id || '']))) return false;
                      return true;
                    });
                    if (!chosenAlt) {
                      allSbMoved = false;
                      break;
                    }
                    touchedH.add(chosenAlt.id);
                    sb.personnelId = chosenAlt.id;
                  }
                  if (allSbMoved) {
                    Array.from(touchedH).forEach(rebuildFmiAndOccFor);
                    if (
                      Array.from(touchedH).every(isPersonScheduleClean) &&
                      preservesMandatoryAmirliksOn(checkDays) &&
                      (!recipHad7 || hasLongMesai(recip.p.id))
                    ) {
                      moved = true;
                      break;
                    }
                  }
                }
                assignments.splice(0, assignments.length, ...snapFull);
                Array.from(touchedH).forEach(rebuildFmiAndOccFor);
              }
            }
            if (moved) break;

            // 2) Long-for-short swap
            for (const dDuty of [...donorDuties].reverse()) {
              const dLen = diffDaysInclusive(dDuty.startDate, dDuty.endDate);
              if (!canMatchExpH(dDuty.locationId, donor.p, recip.p)) continue;
              for (const rDuty of recipDuties) {
                const rLen = diffDaysInclusive(rDuty.startDate, rDuty.endDate);
                if (dLen - rLen < 3) continue;
                if (wouldInvertH(dLen - rLen)) continue;
                if (!canMatchExpH(rDuty.locationId, recip.p, donor.p)) continue;
                const reqFmiD = dDuty.isSupportDuty && useTechSupport4DayFmi ? 4 : fmiDays;
                const reqFmiR = rDuty.isSupportDuty && useTechSupport4DayFmi ? 4 : fmiDays;
                const chkD = dateRange(dDuty.startDate, minDateStr(addDays(dDuty.endDate, reqFmiD), seasonEnd));
                const chkR = dateRange(rDuty.startDate, minDateStr(addDays(rDuty.endDate, reqFmiR), seasonEnd));
                const snap = snapshotPersonAssignments(donor.p.id, recip.p.id);
                const idxD = assignments.findIndex(x => x.id === dDuty.id);
                const idxR = assignments.findIndex(x => x.id === rDuty.id);
                if (idxD === -1 || idxR === -1) continue;
                assignments[idxD] = { ...assignments[idxD], personnelId: recip.p.id };
                assignments[idxR] = { ...assignments[idxR], personnelId: donor.p.id };
                rebuildFmiAndOccFor(donor.p.id);
                rebuildFmiAndOccFor(recip.p.id);
                if (
                  isPersonScheduleClean(donor.p.id) &&
                  isPersonScheduleClean(recip.p.id) &&
                  preservesMandatoryAmirliksOn([...chkD, ...chkR]) &&
                  (!recipHad7 || hasLongMesai(recip.p.id))
                ) {
                  moved = true;
                  break;
                }
                restorePersonAssignments(donor.p.id, recip.p.id, snap);
              }
              if (moved) break;
            }
            if (moved) break;
          }
          if (!moved) break;
        }
      }
    }

    // DBY Bekleme Rahatlatma (Pass H sonrası): Ankara'da mesaide uygun DBY dışı pilot varsa DBY'ye bekleme yazma
    if (personnelType === 'Pilot' && (department === 'TÜMÜ' || department === 'Bell-429') && dbyIdSet.size > 0) {
      const countSbDby = (pid: string) =>
        assignments
          .filter(a => a.personnelId === pid && a.type === 'GOREV' && a.locationId && standbyLocationIds.has(a.locationId))
          .reduce((s, a) => s + diffDaysInclusive(a.startDate, a.endDate), 0);
      const hasAdjSbDby = (personId: string, bStart: string, bEnd: string): boolean => {
        if (!tasraIdSet.has(personId)) return false;
        const bS = parseDateUTC(bStart).getTime();
        const bE = parseDateUTC(bEnd).getTime();
        const bLen = diffDaysInclusive(bStart, bEnd);
        for (const a of assignments) {
          if (a.personnelId !== personId || a.type !== 'GOREV') continue;
          if (!a.locationId || !standbyLocationIds.has(a.locationId)) continue;
          const aS = parseDateUTC(a.startDate).getTime();
          const aE = parseDateUTC(a.endDate).getTime();
          const gA = Math.round((bS - aE) / 86400000) - 1;
          const gB = Math.round((aS - bE) / 86400000) - 1;
          if (gA >= -bLen && gA < 7 && bS >= aS) return true;
          if (gB >= -bLen && gB < 7 && aS >= bS) return true;
        }
        return false;
      };
      const dbySbs = assignments.filter(
        a =>
          dbyIdSet.has(a.personnelId) &&
          a.type === 'GOREV' &&
          !a.isFixed &&
          a.locationId &&
          standbyLocationIds.has(a.locationId)
      );
      const b429NonDbyPilots = personnel.filter(
        p =>
          !dbyIdSet.has(p.id) &&
          !studentPilotIdSet.has(p.id) &&
          (department === 'Bell-429' || resolvePersonnelUnit(p) === 'Bell-429')
      );
      for (const sb of dbySbs) {
        const len = diffDaysInclusive(sb.startDate, sb.endDate);
        const sbNextField = (pid: string) => {
          const nwStart = addDays(sb.endDate, 1);
          const nwEnd = addDays(nwStart, 6);
          return assignments.some(
            a =>
              a.personnelId === pid &&
              a.type === 'GOREV' &&
              !(a.locationId && standbyLocationIds.has(a.locationId)) &&
              a.startDate <= nwEnd &&
              a.endDate >= nwStart
          )
            ? 1
            : 0;
        };
        const candidates = b429NonDbyPilots
          .filter(q => {
            if (tasraIdSet.has(q.id)) {
              const tTarget = getPersonTasraStandbyTarget(q.id);
              if (tTarget % 7 === 0 && len < 7) return false;
              if (countSbDby(q.id) + len > tTarget) return false;
              if (hasAdjSbDby(q.id, sb.startDate, sb.endDate)) return false;
            }
            const qMap = occupancy.get(q.id);
            if (!qMap || !dateRange(sb.startDate, sb.endDate).every(d => !qMap.has(d))) return false;
            if (hasExcuseConflict(q.id, sb.startDate, sb.endDate)) return false;
            if (violatesHealthNoOverlap(q.id, sb.startDate, sb.endDate, true, sb.locationId)) return false;
            return true;
          })
          .sort(
            (a, b) =>
              Number(tasraIdSet.has(a.id)) - Number(tasraIdSet.has(b.id)) ||
              sbNextField(a.id) - sbNextField(b.id) ||
              countSbDby(a.id) - countSbDby(b.id)
          );
        for (const q of candidates) {
          const oldId = sb.personnelId;
          const snap = snapshotPersonAssignments(oldId, q.id);
          sb.personnelId = q.id;
          rebuildFmiAndOccFor(oldId);
          rebuildFmiAndOccFor(q.id);
          if (isPersonScheduleClean(q.id) && preservesMandatoryAmirliksOn(dateRange(sb.startDate, sb.endDate))) {
            break;
          }
          restorePersonAssignments(oldId, q.id, snap);
        }
      }
    }
    // Pass F2: Exact Taşra Standby Equality (Pilot & Teknisyen: no under, no over) + Cross-Fleet Secondary/Amirlik Field Equalization (DBY hariç) + Taşra Field Spread Guard
    {
      const countSbF2 = (pid: string): number =>
        assignments
          .filter(a => a.personnelId === pid && a.type === 'GOREV' && a.locationId && standbyLocationIds.has(a.locationId))
          .reduce((s, a) => s + diffDaysInclusive(a.startDate, a.endDate), 0);
      const countFieldF2 = (pid: string): number =>
        assignments
          .filter(a => a.personnelId === pid && a.type === 'GOREV' && !(a.locationId && standbyLocationIds.has(a.locationId)))
          .reduce((s, a) => s + diffDaysInclusive(a.startDate, a.endDate), 0);
      const isFreeF2 = (pid: string, s: string, e: string): boolean => {
        const pMap = occupancy.get(pid);
        if (!pMap) return false;
        return dateRange(s, e).every(d => !pMap.has(d));
      };
      const hasAdjSbF2 = (pid: string, bStart: string, bEnd: string, ignoreId?: string): boolean => {
        const bS = parseDateUTC(bStart).getTime();
        const bE = parseDateUTC(bEnd).getTime();
        const bLen = diffDaysInclusive(bStart, bEnd);
        for (const a of assignments) {
          if (a.id === ignoreId) continue;
          if (a.personnelId !== pid || a.type !== 'GOREV') continue;
          if (!a.locationId || !standbyLocationIds.has(a.locationId)) continue;
          const aS = parseDateUTC(a.startDate).getTime();
          const aE = parseDateUTC(a.endDate).getTime();
          const gA = Math.round((bS - aE) / 86400000) - 1;
          const gB = Math.round((aS - bE) / 86400000) - 1;
          if (gA >= -bLen && gA < 7 && bS >= aS) return true;
          if (gB >= -bLen && gB < 7 && aS >= bS) return true;
        }
        return false;
      };
      const tasraHomeOkF2 = (locId: string | undefined, checkStart: string, checkEnd: string): boolean => {
        if (!locId || !isBell429Kosul2 || personnelType !== 'Pilot') return true;
        const cityPilots = kosul2PilotsByLocId.get(locId) || [];
        if (cityPilots.length < 2) return true;
        const cStart = maxDateStr(checkStart, firstDutyStart);
        const cEnd = minDateStr(checkEnd, seasonEnd);
        for (const d of dateRange(cStart, cEnd)) {
          const hasLocal = cityPilots.some(cp =>
            assignments.some(
              a =>
                a.personnelId === cp.id &&
                a.type === 'GOREV' &&
                a.locationId === locId &&
                a.startDate <= d &&
                a.endDate >= d
            )
          );
          if (!hasLocal) return false;
        }
        return true;
      };

      // 1) Kesin Taşra Bekleme Eşitliği (Pilot ve Uçuş Teknisyeni dahil — ne altında ne üstünde):
      if (enforceTasra28DayStandby) {
        const allTasraF2 = personnel.filter(p => !studentPilotIdSet.has(p.id) && tasraIdSet.has(p.id));
        const nonTasraB429 = personnel.filter(
          q =>
            !tasraIdSet.has(q.id) &&
            !studentPilotIdSet.has(q.id) &&
            (department === 'Bell-429' || resolvePersonnelUnit(q) === 'Bell-429')
        );

        // 1a) Üst sınır düzeltme (cur > target): doğrudan devir, olmazsa 3'lü faz takası (sb + tpFd <-> qFd)
        for (const tp of allTasraF2) {
          const target = getPersonTasraStandbyTarget(tp.id);
          for (let iter = 0; iter < 20; iter++) {
            const cur = countSbF2(tp.id);
            if (cur <= target) break;
            const excess = cur - target;
            const mySbs = assignments
              .filter(
                a =>
                  a.personnelId === tp.id &&
                  a.type === 'GOREV' &&
                  !a.isFixed &&
                  a.locationId &&
                  standbyLocationIds.has(a.locationId)
              )
              .sort((a, b) => {
                const la = diffDaysInclusive(a.startDate, a.endDate);
                const lb = diffDaysInclusive(b.startDate, b.endDate);
                const aExact = la === excess ? 0 : la <= excess ? 1 : 2;
                const bExact = lb === excess ? 0 : lb <= excess ? 1 : 2;
                return aExact - bExact || Math.abs(la - excess) - Math.abs(lb - excess);
              });
            let trimmed = false;
            // Direct handoff to free non-Taşra peer
            for (const sbSnap of mySbs) {
              const sbId = sbSnap.id;
              const len = diffDaysInclusive(sbSnap.startDate, sbSnap.endDate);
              if (cur - len < target && mySbs.some(x => diffDaysInclusive(x.startDate, x.endDate) <= excess)) {
                continue;
              }
              const recipPool = nonTasraB429
                .filter(
                  q =>
                    isFreeF2(q.id, sbSnap.startDate, sbSnap.endDate) &&
                    !hasExcuseConflict(q.id, sbSnap.startDate, sbSnap.endDate) &&
                    !violatesHealthNoOverlap(q.id, sbSnap.startDate, sbSnap.endDate, true, sbSnap.locationId)
                )
                .sort(
                  (a, b) =>
                    Number(dbyIdSet.has(a.id)) - Number(dbyIdSet.has(b.id)) ||
                    countSbF2(a.id) - countSbF2(b.id)
                );
              for (const requireClean of [true, false]) {
                for (const q of recipPool) {
                  const liveSb = assignments.find(a => a.id === sbId);
                  if (!liveSb || liveSb.personnelId !== tp.id) break;
                  const snap = snapshotPersonAssignments(tp.id, q.id);
                  liveSb.personnelId = q.id;
                  rebuildFmiAndOccFor(tp.id);
                  rebuildFmiAndOccFor(q.id);
                  const okAmir = preservesMandatoryAmirliksOn(dateRange(sbSnap.startDate, sbSnap.endDate));
                  const okClean = !requireClean || isPersonScheduleClean(q.id);
                  if (okAmir && okClean) {
                    trimmed = true;
                    break;
                  }
                  restorePersonAssignments(tp.id, q.id, snap);
                }
                if (trimmed) break;
              }
              if (trimmed) break;
            }
            if (trimmed) continue;

            // Phase-shift 3-way swap: tp (sb [s,e] + tpFd [e+1,e+14]) <-> q (qFd [s,s+13])
            // (and mirror: tp (tpFd [s-14,s-1] + sb [s,e]) <-> q (qFd [s-7,e]))
            const myFds = assignments.filter(
              a =>
                a.personnelId === tp.id &&
                a.type === 'GOREV' &&
                !a.isFixed &&
                !(a.locationId && standbyLocationIds.has(a.locationId))
            );
            swapTrimLoop: for (const sbSnap of mySbs) {
              const sbId = sbSnap.id;
              const len = diffDaysInclusive(sbSnap.startDate, sbSnap.endDate);
              if (len !== 7 || cur - len < target) continue;
              const adjFds = myFds.filter(
                fd => fd.startDate === addDays(sbSnap.endDate, 1) || fd.endDate === addDays(sbSnap.startDate, -1)
              );
              const qCandidates = [...nonTasraB429].sort(
                (a, b) =>
                  Number(dbyIdSet.has(a.id)) - Number(dbyIdSet.has(b.id)) ||
                  countSbF2(a.id) - countSbF2(b.id)
              );
              for (const tpFdSnap of adjFds) {
                const tpFdId = tpFdSnap.id;
                const isAfter = tpFdSnap.startDate === addDays(sbSnap.endDate, 1);
                const qStartTarget = isAfter ? sbSnap.startDate : addDays(sbSnap.startDate, -7);
                const qEndTarget = isAfter ? addDays(sbSnap.startDate, 13) : sbSnap.endDate;
                const checkDays = dateRange(
                  minDateStr(sbSnap.startDate, minDateStr(tpFdSnap.startDate, qStartTarget)),
                  maxDateStr(sbSnap.endDate, maxDateStr(tpFdSnap.endDate, qEndTarget))
                );
                for (const q of qCandidates) {
                  const liveSb = assignments.find(a => a.id === sbId);
                  const liveTpFd = assignments.find(a => a.id === tpFdId);
                  const liveQFd = assignments.find(
                    a =>
                      a.personnelId === q.id &&
                      a.type === 'GOREV' &&
                      !a.isFixed &&
                      !(a.locationId && standbyLocationIds.has(a.locationId)) &&
                      a.startDate === qStartTarget &&
                      a.endDate === qEndTarget
                  );
                  if (!liveSb || !liveTpFd || !liveQFd) continue;
                  const tpFdLen = diffDaysInclusive(liveTpFd.startDate, liveTpFd.endDate);
                  const qFdLen = diffDaysInclusive(liveQFd.startDate, liveQFd.endDate);
                  if (Math.abs(tpFdLen - qFdLen) > 7) continue;
                  const snap = snapshotPersonAssignments(tp.id, q.id);
                  liveSb.personnelId = q.id;
                  liveTpFd.personnelId = q.id;
                  liveQFd.personnelId = tp.id;
                  rebuildFmiAndOccFor(tp.id);
                  rebuildFmiAndOccFor(q.id);
                  const okExcuse =
                    !hasExcuseConflict(tp.id, liveQFd.startDate, liveQFd.endDate) &&
                    !hasExcuseConflict(q.id, liveSb.startDate, liveSb.endDate) &&
                    !hasExcuseConflict(q.id, liveTpFd.startDate, liveTpFd.endDate);
                  const okHealth =
                    !violatesHealthNoOverlap(tp.id, liveQFd.startDate, liveQFd.endDate, false, liveQFd.locationId) &&
                    !violatesHealthNoOverlap(q.id, liveSb.startDate, liveSb.endDate, true, liveSb.locationId) &&
                    !violatesHealthNoOverlap(q.id, liveTpFd.startDate, liveTpFd.endDate, false, liveTpFd.locationId);
                  const okHome =
                    tasraHomeOkF2(liveTpFd.locationId, liveTpFd.startDate, liveTpFd.endDate) &&
                    tasraHomeOkF2(liveQFd.locationId, liveQFd.startDate, liveQFd.endDate);
                  const okClean = isPersonScheduleClean(tp.id) && isPersonScheduleClean(q.id);
                  const okAmir = preservesMandatoryAmirliksOn(checkDays);
                  if (okExcuse && okHealth && okHome && okClean && okAmir) {
                    trimmed = true;
                    break swapTrimLoop;
                  }
                  restorePersonAssignments(tp.id, q.id, snap);
                }
              }
            }
            if (!trimmed) break;
          }
        }

        // 1b) Alt sınır düzeltme (cur < target): doğrudan al, olmazsa 3'lü faz takası veya fazla FD devri ile 7G bekleme alanı aç
        for (const tp of allTasraF2) {
          const target = getPersonTasraStandbyTarget(tp.id);
          for (let iter = 0; iter < 60; iter++) {
            const cur = countSbF2(tp.id);
            if (cur >= target) break;
            const deficit = target - cur;
            const donorSbs = assignments
              .filter(
                a =>
                  a.type === 'GOREV' &&
                  !a.isFixed &&
                  a.locationId &&
                  standbyLocationIds.has(a.locationId) &&
                  nonTasraB429.some(q => q.id === a.personnelId) &&
                  diffDaysInclusive(a.startDate, a.endDate) <= deficit
              )
              .sort((a, b) => {
                const la = diffDaysInclusive(a.startDate, a.endDate);
                const lb = diffDaysInclusive(b.startDate, b.endDate);
                if (la !== lb) return lb - la;
                return (
                  Number(dbyIdSet.has(b.personnelId)) - Number(dbyIdSet.has(a.personnelId)) ||
                  countSbF2(b.personnelId) - countSbF2(a.personnelId)
                );
              });
            let took = false;
            // Try direct transfer (first non-adjacent, then adjacent if still under target)
            for (const allowAdj of [false, true]) {
              for (const sb of donorSbs) {
                if (!allowAdj && hasAdjSbF2(tp.id, sb.startDate, sb.endDate)) continue;
                if (!isFreeF2(tp.id, sb.startDate, sb.endDate)) continue;
                if (hasExcuseConflict(tp.id, sb.startDate, sb.endDate)) continue;
                if (violatesHealthNoOverlap(tp.id, sb.startDate, sb.endDate, true, sb.locationId)) continue;
                const oldId = sb.personnelId;
                const snap = snapshotPersonAssignments(oldId, tp.id);
                sb.personnelId = tp.id;
                rebuildFmiAndOccFor(oldId);
                rebuildFmiAndOccFor(tp.id);
                if (
                  isPersonScheduleClean(tp.id) &&
                  preservesMandatoryAmirliksOn(dateRange(sb.startDate, sb.endDate))
                ) {
                  took = true;
                  break;
                }
                restorePersonAssignments(oldId, tp.id, snap);
              }
              if (took) break;
            }
            if (took) continue;

            // Try freeing up a 7G window by handing off one >=7G FD shift from tp to a non-Taşra peer (then next iter grabs SB)
            const myFds = assignments
              .filter(
                a =>
                  a.personnelId === tp.id &&
                  a.type === 'GOREV' &&
                  !a.isFixed &&
                  !(a.locationId && standbyLocationIds.has(a.locationId)) &&
                  diffDaysInclusive(a.startDate, a.endDate) >= 7
              )
              .sort((a, b) => {
                // Prefer shifting an FD that directly overlaps a donor SB week
                const aOv = donorSbs.some(sb => sb.startDate >= a.startDate && sb.endDate <= a.endDate) ? 0 : 1;
                const bOv = donorSbs.some(sb => sb.startDate >= b.startDate && sb.endDate <= b.endDate) ? 0 : 1;
                return aOv - bOv || diffDaysInclusive(b.startDate, b.endDate) - diffDaysInclusive(a.startDate, a.endDate);
              });
            const fdRecips = [...nonTasraB429]
              .filter(q => !dbyIdSet.has(q.id))
              .sort((a, b) => countFieldF2(a.id) - countFieldF2(b.id));

            // First try 3-way swap: donor (sb + qFd) <-> tp (tpFd) using live ID lookups
            swapTakeLoop: for (const sbSnap of donorSbs) {
              if (diffDaysInclusive(sbSnap.startDate, sbSnap.endDate) !== 7) continue;
              const sbId = sbSnap.id;
              const qId = sbSnap.personnelId;
              const qFdSnaps = assignments.filter(
                a =>
                  a.personnelId === qId &&
                  a.type === 'GOREV' &&
                  !a.isFixed &&
                  !(a.locationId && standbyLocationIds.has(a.locationId)) &&
                  (a.startDate === addDays(sbSnap.endDate, 1) || a.endDate === addDays(sbSnap.startDate, -1))
              );
              for (const qFdSnap of qFdSnaps) {
                const isAfter = qFdSnap.startDate === addDays(sbSnap.endDate, 1);
                const tpStartTarget = isAfter ? sbSnap.startDate : addDays(sbSnap.startDate, -7);
                const tpEndTarget = isAfter ? addDays(sbSnap.startDate, 13) : sbSnap.endDate;
                const tpFdSnap = myFds.find(f => f.startDate === tpStartTarget && f.endDate === tpEndTarget);
                if (!tpFdSnap) continue;
                const qFdId = qFdSnap.id;
                const tpFdId = tpFdSnap.id;
                const liveSb = assignments.find(a => a.id === sbId);
                const liveQFd = assignments.find(a => a.id === qFdId);
                const liveTpFd = assignments.find(a => a.id === tpFdId);
                if (!liveSb || !liveQFd || !liveTpFd) continue;
                const checkDays = dateRange(
                  minDateStr(liveSb.startDate, minDateStr(liveQFd.startDate, liveTpFd.startDate)),
                  maxDateStr(liveSb.endDate, maxDateStr(liveQFd.endDate, liveTpFd.endDate))
                );
                const snap = snapshotPersonAssignments(qId, tp.id);
                liveSb.personnelId = tp.id;
                liveQFd.personnelId = tp.id;
                liveTpFd.personnelId = qId;
                rebuildFmiAndOccFor(qId);
                rebuildFmiAndOccFor(tp.id);
                const okExcuse =
                  !hasExcuseConflict(tp.id, liveSb.startDate, liveSb.endDate) &&
                  !hasExcuseConflict(tp.id, liveQFd.startDate, liveQFd.endDate) &&
                  !hasExcuseConflict(qId, liveTpFd.startDate, liveTpFd.endDate);
                const okHealth =
                  !violatesHealthNoOverlap(tp.id, liveSb.startDate, liveSb.endDate, true, liveSb.locationId) &&
                  !violatesHealthNoOverlap(tp.id, liveQFd.startDate, liveQFd.endDate, false, liveQFd.locationId) &&
                  !violatesHealthNoOverlap(qId, liveTpFd.startDate, liveTpFd.endDate, false, liveTpFd.locationId);
                const okHome =
                  tasraHomeOkF2(liveQFd.locationId, liveQFd.startDate, liveQFd.endDate) &&
                  tasraHomeOkF2(liveTpFd.locationId, liveTpFd.startDate, liveTpFd.endDate);
                const okClean = isPersonScheduleClean(tp.id) && isPersonScheduleClean(qId);
                const okAmir = preservesMandatoryAmirliksOn(checkDays);
                if (okExcuse && okHealth && okHome && okClean && okAmir) {
                  took = true;
                  break swapTakeLoop;
                }
                restorePersonAssignments(qId, tp.id, snap);
              }
            }
            if (took) continue;

            // Next try: swap tp's FD (overlapping a donor SB) to a free non-Taşra peer so tp immediately takes that SB week
            for (const sbSnap of donorSbs) {
              const sbId = sbSnap.id;
              const ovFdSnap = myFds.find(f => f.startDate <= sbSnap.endDate && f.endDate >= sbSnap.startDate);
              if (!ovFdSnap) continue;
              const ovFdId = ovFdSnap.id;
              const winEnd = minDateStr(addDays(ovFdSnap.endDate, fmiDays), seasonEnd);
              // Candidate 1: q is completely free during ovFd
              for (const q of fdRecips) {
                const liveSb = assignments.find(a => a.id === sbId);
                const liveOvFd = assignments.find(a => a.id === ovFdId);
                if (!liveSb || !liveOvFd) break;
                const donorId = liveSb.personnelId;
                if (q.id === donorId) continue;
                if (!isFreeF2(q.id, liveOvFd.startDate, liveOvFd.endDate)) continue;
                if (hasExcuseConflict(q.id, liveOvFd.startDate, liveOvFd.endDate)) continue;
                if (violatesHealthNoOverlap(q.id, liveOvFd.startDate, liveOvFd.endDate, false, liveOvFd.locationId)) continue;
                const snapTpQ = snapshotPersonAssignments(tp.id, q.id);
                const snapDonor = assignments
                  .filter(a => a.personnelId === donorId)
                  .map(a => ({ ...a }));
                liveOvFd.personnelId = q.id;
                liveSb.personnelId = tp.id;
                rebuildFmiAndOccFor(tp.id);
                rebuildFmiAndOccFor(q.id);
                rebuildFmiAndOccFor(donorId);
                const okHome = tasraHomeOkF2(liveOvFd.locationId, liveOvFd.startDate, liveOvFd.endDate);
                const okClean = isPersonScheduleClean(tp.id) && isPersonScheduleClean(q.id);
                const okAmir = preservesMandatoryAmirliksOn(dateRange(liveOvFd.startDate, winEnd));
                const okExc = !hasExcuseConflict(tp.id, liveSb.startDate, liveSb.endDate);
                const okH = !violatesHealthNoOverlap(tp.id, liveSb.startDate, liveSb.endDate, true, liveSb.locationId);
                if (okHome && okClean && okAmir && okExc && okH) {
                  took = true;
                  break;
                }
                // restore all 3
                assignments.splice(
                  0,
                  assignments.length,
                  ...assignments.filter(a => a.personnelId !== tp.id && a.personnelId !== q.id && a.personnelId !== donorId),
                  ...snapTpQ,
                  ...snapDonor
                );
                rebuildFmiAndOccFor(tp.id);
                rebuildFmiAndOccFor(q.id);
                rebuildFmiAndOccFor(donorId);
              }
              if (took) break;
              // Candidate 2: direct 1:1 trade between tp (ovFd) and sb holder (sb) if ovFd covers sb and sb holder can take ovFd
              const liveSb2 = assignments.find(a => a.id === sbId);
              const liveOvFd2 = assignments.find(a => a.id === ovFdId);
              if (!liveSb2 || !liveOvFd2) continue;
              const dId = liveSb2.personnelId;
              if (!dbyIdSet.has(dId) && !hasExcuseConflict(dId, liveOvFd2.startDate, liveOvFd2.endDate) && !violatesHealthNoOverlap(dId, liveOvFd2.startDate, liveOvFd2.endDate, false, liveOvFd2.locationId)) {
                const snap = snapshotPersonAssignments(tp.id, dId);
                liveOvFd2.personnelId = dId;
                liveSb2.personnelId = tp.id;
                rebuildFmiAndOccFor(tp.id);
                rebuildFmiAndOccFor(dId);
                const okHome = tasraHomeOkF2(liveOvFd2.locationId, liveOvFd2.startDate, liveOvFd2.endDate);
                const okClean = isPersonScheduleClean(tp.id) && isPersonScheduleClean(dId);
                const okAmir = preservesMandatoryAmirliksOn(dateRange(liveOvFd2.startDate, winEnd));
                const okExc = !hasExcuseConflict(tp.id, liveSb2.startDate, liveSb2.endDate);
                const okH = !violatesHealthNoOverlap(tp.id, liveSb2.startDate, liveSb2.endDate, true, liveSb2.locationId);
                if (okHome && okClean && okAmir && okExc && okH) {
                  took = true;
                  break;
                }
                restorePersonAssignments(tp.id, dId, snap);
              }
            }
            if (!took) break;
          }
        }
      }

      // 2) İkincil Sorumluluk / Birim Amirliği Dış Görev Eşitleme (DBY ve Taşra hariç, filodan bağımsız):
      //    Farklı filolardaki (Bell-429, T-70) DBY dışı tüm ikincil sorumluluk sahiplerinin dış görev günlerini
      //    (ör. 84G) birbirine eşitler; Bell-429 içinde katsayı sırasını (STD >= AMIR > DBY) korumak için
      //    gerektiğinde hedefi Bell-429 Merkez ortalamasına kadar sınırlar.
      if (personnelType === 'Pilot') {
        const amirAll = personnel.filter(
          p =>
            !studentPilotIdSet.has(p.id) &&
            !dbyIdSet.has(p.id) &&
            !tasraIdSet.has(p.id) &&
            isBirimAmiriOrSecondary(p)
        );
        const byUnit = new Map<string, { amirs: Personnel[]; stds: Personnel[] }>();
        for (const p of personnel) {
          if (studentPilotIdSet.has(p.id) || dbyIdSet.has(p.id) || tasraIdSet.has(p.id)) continue;
          const u = department === 'TÜMÜ' ? resolvePersonnelUnit(p) : department;
          if (!byUnit.has(u)) byUnit.set(u, { amirs: [], stds: [] });
          const g = byUnit.get(u)!;
          if (isBirimAmiriOrSecondary(p)) g.amirs.push(p);
          else g.stds.push(p);
        }

        // Referans hedef: T-70 varsa T-70 ikincil sorumluluk ortalaması (7'nin katına yuvarlanmış, genelde 84G)
        const t70Group = byUnit.get('T-70');
        const refAmirs =
          t70Group && t70Group.amirs.length > 0 ? t70Group.amirs : amirAll;
        const globalTargetField =
          refAmirs.length > 0
            ? Math.round((refAmirs.reduce((s, p) => s + countFieldF2(p.id), 0) / refAmirs.length) / 7) * 7
            : 84;

        for (const [unitName, grp] of byUnit.entries()) {
          if (grp.amirs.length === 0 || grp.stds.length === 0) continue;
          const merkezAll = [...grp.amirs, ...grp.stds];
          const merkezAvgField =
            merkezAll.reduce((s, p) => s + countFieldF2(p.id), 0) / Math.max(1, merkezAll.length);
          const isB429 = unitName === 'Bell-429';
          // Bell-429'da STD < AMIR ters dönmemesi için hedefi Merkez ortalamasının 7'nin katı tabanıyla sınırla
          const unitTargetField = isB429
            ? Math.min(globalTargetField, Math.floor(merkezAvgField / 7) * 7)
            : globalTargetField;

          // 2a) Yüksek olan ikincil sorumludan (ör. MUSTAFA: 98, ERHAN/EMRAH: 91) STD havuza 7G/14G dış görev aktar
          for (let iter = 0; iter < 30; iter++) {
            const ranked = [...grp.amirs].sort((a, b) => countFieldF2(b.id) - countFieldF2(a.id));
            const high = ranked[0];
            const hField = countFieldF2(high.id);
            if (hField <= unitTargetField) break;
            const excess = hField - unitTargetField;
            const myFds = assignments
              .filter(
                a =>
                  a.personnelId === high.id &&
                  a.type === 'GOREV' &&
                  !a.isFixed &&
                  !(a.locationId && standbyLocationIds.has(a.locationId)) &&
                  diffDaysInclusive(a.startDate, a.endDate) <= excess
              )
              .sort((a, b) => diffDaysInclusive(b.startDate, b.endDate) - diffDaysInclusive(a.startDate, a.endDate));
            const stdRecips = [...grp.stds].sort((a, b) => countFieldF2(a.id) - countFieldF2(b.id));
            let moved = false;
            outerDonateFd: for (const fd of myFds) {
              const winEnd = minDateStr(addDays(fd.endDate, fmiDays), seasonEnd);
              for (const q of stdRecips) {
                if (countFieldF2(q.id) + diffDaysInclusive(fd.startDate, fd.endDate) < unitTargetField) continue;
                if (!isFreeF2(q.id, fd.startDate, fd.endDate)) continue;
                if (hasExcuseConflict(q.id, fd.startDate, fd.endDate)) continue;
                if (violatesHealthNoOverlap(q.id, fd.startDate, fd.endDate, false, fd.locationId)) continue;
                const snap = snapshotPersonAssignments(high.id, q.id);
                fd.personnelId = q.id;
                rebuildFmiAndOccFor(high.id);
                rebuildFmiAndOccFor(q.id);
                if (
                  isPersonScheduleClean(q.id) &&
                  preservesMandatoryAmirliksOn(dateRange(fd.startDate, winEnd))
                ) {
                  moved = true;
                  break outerDonateFd;
                }
                restorePersonAssignments(high.id, q.id, snap);
              }
            }
            if (!moved) {
              // 7G partial split if excess === 7 and only 14G FDs exist
              if (excess === 7) {
                const fd14Snap = assignments.find(
                  a =>
                    a.personnelId === high.id &&
                    a.type === 'GOREV' &&
                    !a.isFixed &&
                    !(a.locationId && standbyLocationIds.has(a.locationId)) &&
                    diffDaysInclusive(a.startDate, a.endDate) === 14
                );
                if (fd14Snap) {
                  const fd14Id = fd14Snap.id;
                  const mid = addDays(fd14Snap.startDate, 6);
                  const secondStart = addDays(fd14Snap.startDate, 7);
                  for (const [partS, partE, keepS, keepE] of [
                    [fd14Snap.startDate, mid, secondStart, fd14Snap.endDate],
                    [secondStart, fd14Snap.endDate, fd14Snap.startDate, mid],
                  ] as const) {
                    for (const q of stdRecips) {
                      const liveFd14 = assignments.find(a => a.id === fd14Id);
                      if (!liveFd14 || liveFd14.personnelId !== high.id) break;
                      if (!isFreeF2(q.id, partS, partE)) continue;
                      if (hasExcuseConflict(q.id, partS, partE)) continue;
                      if (violatesHealthNoOverlap(q.id, partS, partE, false, liveFd14.locationId)) continue;
                      const snap = snapshotPersonAssignments(high.id, q.id);
                      const splitPart: RosterAssignment = {
                        ...liveFd14,
                        id: crypto.randomUUID(),
                        personnelId: q.id,
                        startDate: partS,
                        endDate: partE,
                      };
                      liveFd14.startDate = keepS;
                      liveFd14.endDate = keepE;
                      assignments.push(splitPart);
                      rebuildFmiAndOccFor(high.id);
                      rebuildFmiAndOccFor(q.id);
                      if (
                        isPersonScheduleClean(high.id) &&
                        isPersonScheduleClean(q.id) &&
                        preservesMandatoryAmirliksOn(dateRange(fd14Snap.startDate, minDateStr(addDays(partE, fmiDays), seasonEnd)))
                      ) {
                        moved = true;
                        break;
                      }
                      restorePersonAssignments(high.id, q.id, snap);
                    }
                    if (moved) break;
                  }
                }
              }
            }
            if (!moved) break;
          }

          // 2b) Düşük olan ikincil sorumluya (ör. Bell-429 70G -> 84G) STD havuzdan 7G/14G dış görev aktar
          for (let iter = 0; iter < 30; iter++) {
            const ranked = [...grp.amirs].sort((a, b) => countFieldF2(a.id) - countFieldF2(b.id));
            const low = ranked[0];
            const lField = countFieldF2(low.id);
            if (lField >= unitTargetField) break;
            const deficit = unitTargetField - lField;
            const stdFds = assignments
              .filter(
                a =>
                  a.type === 'GOREV' &&
                  !a.isFixed &&
                  !(a.locationId && standbyLocationIds.has(a.locationId)) &&
                  grp.stds.some(s => s.id === a.personnelId) &&
                  diffDaysInclusive(a.startDate, a.endDate) <= deficit
              )
              .sort((a, b) => countFieldF2(b.personnelId) - countFieldF2(a.personnelId));
            let took = false;
            for (const fd of stdFds) {
              const oldId = fd.personnelId;
              const fdLen = diffDaysInclusive(fd.startDate, fd.endDate);
              if (countFieldF2(oldId) - fdLen < unitTargetField) continue;
              if (hasExcuseConflict(low.id, fd.startDate, fd.endDate)) continue;
              if (violatesHealthNoOverlap(low.id, fd.startDate, fd.endDate, false, fd.locationId)) continue;
              const winEnd = minDateStr(addDays(fd.endDate, fmiDays), seasonEnd);
              // Direct if free
              if (isFreeF2(low.id, fd.startDate, fd.endDate)) {
                const snap = snapshotPersonAssignments(oldId, low.id);
                fd.personnelId = low.id;
                rebuildFmiAndOccFor(oldId);
                rebuildFmiAndOccFor(low.id);
                if (
                  isPersonScheduleClean(low.id) &&
                  preservesMandatoryAmirliksOn(dateRange(fd.startDate, winEnd))
                ) {
                  took = true;
                  break;
                }
                restorePersonAssignments(oldId, low.id, snap);
              } else if (isB429) {
                // If low is only blocked by own SB during fd, trade fd <-> low's overlapping SB
                const ovSbs = assignments.filter(
                  a =>
                    a.personnelId === low.id &&
                    a.type === 'GOREV' &&
                    !a.isFixed &&
                    a.locationId &&
                    standbyLocationIds.has(a.locationId) &&
                    a.startDate <= fd.endDate &&
                    a.endDate >= fd.startDate
                );
                const otherBlocking = assignments.some(
                  a =>
                    a.personnelId === low.id &&
                    a.startDate <= fd.endDate &&
                    a.endDate >= fd.startDate &&
                    !(a.type === 'GOREV' && a.locationId && standbyLocationIds.has(a.locationId))
                );
                if (!otherBlocking && ovSbs.length > 0 && !ovSbs.some(s => s.isFixed)) {
                  const snap = snapshotPersonAssignments(oldId, low.id);
                  fd.personnelId = low.id;
                  for (const s of ovSbs) s.personnelId = oldId;
                  rebuildFmiAndOccFor(oldId);
                  rebuildFmiAndOccFor(low.id);
                  const okClean = isPersonScheduleClean(low.id) && isPersonScheduleClean(oldId);
                  const okAmir = preservesMandatoryAmirliksOn(dateRange(fd.startDate, winEnd));
                  const okExc = ovSbs.every(s => !hasExcuseConflict(oldId, s.startDate, s.endDate));
                  const okH = ovSbs.every(s => !violatesHealthNoOverlap(oldId, s.startDate, s.endDate, true, s.locationId));
                  if (okClean && okAmir && okExc && okH) {
                    took = true;
                    break;
                  }
                  restorePersonAssignments(oldId, low.id, snap);
                }
              }
            }
            if (!took) break;
          }
        }
      }

      // 3) Taşra Dış Görev Yakınlığı Koruması (gap >= 7G ise home-city koruyarak dengeleme dene, tüm birimler)
      {
        const tasraPilots = personnel.filter(p => !studentPilotIdSet.has(p.id) && tasraIdSet.has(p.id));
        for (let iter = 0; iter < 50; iter++) {
          if (tasraPilots.length < 2) break;
          const ranked = [...tasraPilots].sort((a, b) => countFieldF2(a.id) - countFieldF2(b.id));
          const lowT = ranked[0];
          const highT = ranked[ranked.length - 1];
          if (countFieldF2(highT.id) - countFieldF2(lowT.id) < 7) break;
          const highDuties = assignments.filter(
            a =>
              a.personnelId === highT.id &&
              a.type === 'GOREV' &&
              !a.isFixed &&
              !(a.locationId && standbyLocationIds.has(a.locationId)) &&
              diffDaysInclusive(a.startDate, a.endDate) >= 7
          );
          let movedT = false;
          for (const hd of highDuties) {
            const winEnd = minDateStr(addDays(hd.endDate, fmiDays), seasonEnd);
            if (!isFreeF2(lowT.id, hd.startDate, winEnd)) continue;
            if (hasExcuseConflict(lowT.id, hd.startDate, winEnd)) continue;
            if (violatesHealthNoOverlap(lowT.id, hd.startDate, winEnd, false, hd.locationId)) continue;
            const snap = snapshotPersonAssignments(highT.id, lowT.id);
            hd.personnelId = lowT.id;
            rebuildFmiAndOccFor(highT.id);
            rebuildFmiAndOccFor(lowT.id);
            if (
              tasraHomeOkF2(hd.locationId, hd.startDate, hd.endDate) &&
              isPersonScheduleClean(lowT.id) &&
              isPersonScheduleClean(highT.id) &&
              preservesMandatoryAmirliksOn(dateRange(hd.startDate, winEnd))
            ) {
              movedT = true;
              break;
            }
            restorePersonAssignments(highT.id, lowT.id, snap);
          }
          if (!movedT) break;
        }
      }
    }
  }

  // Pass T (EN YÜKSEK ZORUNLU ÖNCELİK): Taşra Görev Yeri Devamlılığı (en az 1 yerel taşra pilotu)
  // ve Tüm Taşra Pilotları Arasında Birebir Eşit Toplam Dış Görev Günü Garantisi.
  // Koşul 1 / Koşul 2 ve diğer alt koşullardan bağımsız olarak her zaman uygulanır.
  if (personnelType === 'Pilot' && (department === 'Bell-429' || department === 'TÜMÜ')) {
    const tasraPilotsT = personnel.filter(
      p => !studentPilotIdSet.has(p.id) && isPersonnelTasra(p)
    );
    if (tasraPilotsT.length >= 2) {
      const tasraIdSetT = new Set(tasraPilotsT.map(p => p.id));
      const b429CenterPilotsT = personnel.filter(
        p =>
          !studentPilotIdSet.has(p.id) &&
          !tasraIdSetT.has(p.id) &&
          (department === 'Bell-429' || resolvePersonnelUnit(p) === 'Bell-429')
      );
      const cityLocByPersonT = new Map<string, string>();
      const cityPilotsByLocT = new Map<string, Personnel[]>();
      for (const tp of tasraPilotsT) {
        const mLoc = matchKosul2LocationForPerson(tp, locations);
        if (mLoc && !isBell429StandbyRegion(mLoc)) {
          cityLocByPersonT.set(tp.id, mLoc.id);
          const list = cityPilotsByLocT.get(mLoc.id) || [];
          list.push(tp);
          cityPilotsByLocT.set(mLoc.id, list);
        }
      }

      const countFieldT = (pid: string): number =>
        assignments
          .filter(
            a =>
              a.personnelId === pid &&
              a.type === 'GOREV' &&
              !(a.locationId && standbyLocationIds.has(a.locationId))
          )
          .reduce((s, a) => s + diffDaysInclusive(a.startDate, a.endDate), 0);

      const countSbT = (pid: string): number =>
        assignments
          .filter(
            a =>
              a.personnelId === pid &&
              a.type === 'GOREV' &&
              Boolean(a.locationId && standbyLocationIds.has(a.locationId))
          )
          .reduce((s, a) => s + diffDaysInclusive(a.startDate, a.endDate), 0);

      const rebuildT = (pid: string) => {
        const pMap = occupancy.get(pid);
        if (pMap) pMap.clear();
        for (let i = assignments.length - 1; i >= 0; i--) {
          if (assignments[i].personnelId === pid && assignments[i].type === 'FMI') {
            assignments.splice(i, 1);
          }
        }
        const pDuties = assignments
          .filter(a => a.personnelId === pid && a.type === 'GOREV')
          .sort((a, b) => a.startDate.localeCompare(b.startDate));
        for (const d of pDuties) {
          const isSb = Boolean(d.locationId && standbyLocationIds.has(d.locationId));
          markRange(pid, d.startDate, d.endDate, isSb ? 'STANDBY_ANKARA' : 'GOREV');
          if (!isSb && fmiDays > 0 && d.endDate < seasonEnd) {
            const rf = d.isSupportDuty && useTechSupport4DayFmi ? 4 : fmiDays;
            const fs = addDays(d.endDate, 1);
            const fe = minDateStr(addDays(d.endDate, rf), seasonEnd);
            if (fs <= fe) {
              markRange(pid, fs, fe, 'FMI');
              assignments.push({
                id: crypto.randomUUID(),
                personnelId: pid,
                startDate: fs,
                endDate: fe,
                type: 'FMI',
                note: 'FMI Dinlenme',
              });
            }
          }
        }
      };

      const isFreeT = (pid: string, s: string, e: string): boolean => {
        const pMap = occupancy.get(pid);
        if (!pMap) return false;
        return dateRange(s, e).every(d => !pMap.has(d));
      };

      const isCleanT = (pid: string): boolean => {
        const dList = assignments
          .filter(a => a.personnelId === pid && a.type === 'GOREV')
          .sort((a, b) => a.startDate.localeCompare(b.startDate));
        for (let i = 0; i < dList.length; i++) {
          const cur = dList[i];
          const curIsSb = Boolean(cur.locationId && standbyLocationIds.has(cur.locationId));
          if (!curIsSb && cur.startDate !== firstDutyStart && parseDateUTC(cur.startDate).getUTCDay() !== dutyStartDayOfWeek) {
            return false;
          }
          if (i + 1 < dList.length) {
            const nxt = dList[i + 1];
            const minGap = curIsSb ? 1 : fmiDays + 1;
            const minNxt = addDays(cur.endDate, minGap);
            if (nxt.startDate < minNxt) return false;
          }
        }
        return true;
      };

      const allHomeCitiesCoveredOnT = (locId: string | undefined, s: string, e: string): boolean => {
        if (!locId) return true;
        const locals = cityPilotsByLocT.get(locId);
        if (!locals || locals.length === 0) return true;
        const cs = maxDateStr(s, firstDutyStart);
        const ce = minDateStr(e, seasonEnd);
        for (const d of dateRange(cs, ce)) {
          const ok = locals.some(cp =>
            assignments.some(
              a =>
                a.personnelId === cp.id &&
                a.type === 'GOREV' &&
                a.locationId === locId &&
                a.startDate <= d &&
                a.endDate >= d
            )
          );
          if (!ok) return false;
        }
        return true;
      };

      const countUncoveredDaysForCityT = (locId: string): number => {
        const locals = cityPilotsByLocT.get(locId);
        if (!locals || locals.length === 0) return 0;
        let unc = 0;
        for (const d of dateRange(firstDutyStart, seasonEnd)) {
          const ok = locals.some(cp =>
            assignments.some(
              a =>
                a.personnelId === cp.id &&
                a.type === 'GOREV' &&
                a.locationId === locId &&
                a.startDate <= d &&
                a.endDate >= d
            )
          );
          if (!ok) unc += 1;
        }
        return unc;
      };

      const snapAllT = (pids: string[]) =>
        assignments.filter(a => pids.includes(a.personnelId)).map(a => ({ ...a }));
      const restoreAllT = (pids: string[], saved: RosterAssignment[]) => {
        for (let i = assignments.length - 1; i >= 0; i--) {
          if (pids.includes(assignments[i].personnelId)) assignments.splice(i, 1);
        }
        assignments.push(...saved);
        pids.forEach(rebuildT);
      };

      const preserveAmirlikIfPossibleT = (days: string[]): boolean => {
        if (!enforceAmirlikNorm) return true;
        for (const amName of ['Harekat Amirliği', 'Ekip Planlama Amirliği', 'Personel Amirliği', 'Kalite Amirliği']) {
          const mems = amirlikMembersByKey.get(amName) || [];
          const budget = b60BudgetByAmirlik.get(amName) || 0;
          if (mems.length < 2) continue;
          let hasGap = false;
          for (const d of days) {
            if (!mems.some(m => isPhysicallyInAnkaraMesai(m.id, d))) {
              if (budget <= 0) return false;
              hasGap = true;
              break;
            }
          }
          if (hasGap) {
            let unc = 0;
            for (const sd of dateRange(seasonStart, seasonEnd)) {
              if (!mems.some(m => isPhysicallyInAnkaraMesai(m.id, sd))) unc += 1;
            }
            if (unc > budget) return false;
          }
        }
        return true;
      };

      // T1: Her taşra üssünde her gün en az 1 yerel taşra pilotu görevde olsun (homeUnc = 0)
      for (const [locId, locals] of cityPilotsByLocT.entries()) {
        for (let pass = 0; pass < 30; pass++) {
          const beforeUnc = countUncoveredDaysForCityT(locId);
          if (beforeUnc === 0) break;
          let improved = false;
          const nonLocalShifts = assignments
            .filter(
              a =>
                a.type === 'GOREV' &&
                !a.isFixed &&
                a.locationId === locId &&
                !locals.some(cp => cp.id === a.personnelId)
            )
            .sort((a, b) => a.startDate.localeCompare(b.startDate));

          for (const strictAmir of [true, false]) {
            for (const sh of nonLocalShifts) {
              const shDays = dateRange(sh.startDate, sh.endDate);
              const coversUnc = shDays.some(
                d =>
                  !locals.some(cp =>
                    assignments.some(
                      a =>
                        a.personnelId === cp.id &&
                        a.type === 'GOREV' &&
                        a.locationId === locId &&
                        a.startDate <= d &&
                        a.endDate >= d
                    )
                  )
              );
              if (!coversUnc) continue;
              const holderId = sh.personnelId;
              const sortedLocals = [...locals].sort((a, b) => countFieldT(a.id) - countFieldT(b.id));
              for (const lp of sortedLocals) {
                const winEnd = minDateStr(addDays(sh.endDate, fmiDays), seasonEnd);
                if (hasExcuseConflict(lp.id, sh.startDate, winEnd)) continue;
                if (violatesHealthNoOverlap(lp.id, sh.startDate, winEnd, false, locId)) continue;
                // Case 1: local pilot is completely free
                if (isFreeT(lp.id, sh.startDate, winEnd)) {
                  const pids = [holderId, lp.id];
                  const saved = snapAllT(pids);
                  sh.personnelId = lp.id;
                  pids.forEach(rebuildT);
                  if (
                    isCleanT(lp.id) &&
                    isCleanT(holderId) &&
                    countUncoveredDaysForCityT(locId) < beforeUnc &&
                    allHomeCitiesCoveredOnT(cityLocByPersonT.get(holderId), sh.startDate, sh.endDate) &&
                    (!strictAmir || preserveAmirlikIfPossibleT(dateRange(sh.startDate, winEnd)))
                  ) {
                    improved = true;
                    break;
                  }
                  restoreAllT(pids, saved);
                }
                // Case 2: local pilot is only blocked by a Bell-429 standby (AB) -> swap AB to holder or free center peer
                const blockSbs = assignments.filter(
                  a =>
                    a.personnelId === lp.id &&
                    a.type === 'GOREV' &&
                    !a.isFixed &&
                    a.locationId &&
                    standbyLocationIds.has(a.locationId) &&
                    a.startDate <= winEnd &&
                    a.endDate >= sh.startDate
                );
                const blockHard = assignments.some(
                  a =>
                    a.personnelId === lp.id &&
                    a.type === 'GOREV' &&
                    !(a.locationId && standbyLocationIds.has(a.locationId)) &&
                    a.startDate <= winEnd &&
                    a.endDate >= sh.startDate
                );
                if (!blockHard && blockSbs.length === 1) {
                  const sb = blockSbs[0];
                  const altHolders = [
                    ...b429CenterPilotsT.filter(q => q.id === holderId),
                    ...b429CenterPilotsT
                      .filter(q => q.id !== holderId && !dbyIdSet.has(q.id))
                      .sort((a, b) => countSbT(a.id) - countSbT(b.id)),
                  ];
                  for (const alt of altHolders) {
                    if (violatesDbyFirstWeek(alt.id, sb.startDate)) continue;
                    if (violatesDbyNoOverlap(alt.id, sb.startDate, sb.endDate)) continue;
                    if (violatesHealthNoOverlap(alt.id, sb.startDate, sb.endDate, true, sb.locationId)) continue;
                    if (hasExcuseConflict(alt.id, sb.startDate, sb.endDate)) continue;
                    const pids = Array.from(new Set([holderId, lp.id, alt.id]));
                    const saved = snapAllT(pids);
                    sh.personnelId = lp.id;
                    sb.personnelId = alt.id;
                    pids.forEach(rebuildT);
                    if (
                      isCleanT(lp.id) &&
                      isCleanT(holderId) &&
                      isCleanT(alt.id) &&
                      countUncoveredDaysForCityT(locId) < beforeUnc &&
                      allHomeCitiesCoveredOnT(cityLocByPersonT.get(holderId), sh.startDate, sh.endDate) &&
                      (!strictAmir || preserveAmirlikIfPossibleT(dateRange(sh.startDate, winEnd)))
                    ) {
                      improved = true;
                      break;
                    }
                    restoreAllT(pids, saved);
                  }
                  if (improved) break;
                }
              }
              if (improved) break;
            }
            if (improved) break;
          }
          if (!improved) break;
        }
      }

      // T2: Tüm taşra pilotlarının toplam dış görev gün sayıları birebir eşit olsun (max - min === 0)
      for (let iter = 0; iter < 60; iter++) {
        const ranked = [...tasraPilotsT].sort((a, b) => countFieldT(a.id) - countFieldT(b.id));
        const lowT = ranked[0];
        const highT = ranked[ranked.length - 1];
        const lowDays = countFieldT(lowT.id);
        const highDays = countFieldT(highT.id);
        const diff = highDays - lowDays;
        if (diff === 0) break;

        let fixed = false;

        // T2a: Düşük taşra pilotunu (lowT) yukarı çek — non-Taşra Bell-429 pilotundan eşit/uygun süreli saha görevi devral
        for (const sameCityOnly of [true, false]) {
          for (const strictAmir of [true, false]) {
            const cands = assignments
              .filter(
                a =>
                  a.type === 'GOREV' &&
                  !a.isFixed &&
                  a.locationId &&
                  !standbyLocationIds.has(a.locationId) &&
                  !tasraIdSetT.has(a.personnelId) &&
                  b429CenterPilotsT.some(q => q.id === a.personnelId) &&
                  (!sameCityOnly || a.locationId === cityLocByPersonT.get(lowT.id)) &&
                  diffDaysInclusive(a.startDate, a.endDate) <= diff
              )
              .sort((a, b) => {
                const lenDiff = diffDaysInclusive(b.startDate, b.endDate) - diffDaysInclusive(a.startDate, a.endDate);
                return lenDiff || countFieldT(b.personnelId) - countFieldT(a.personnelId);
              });

            for (const sh of cands) {
              const winEnd = minDateStr(addDays(sh.endDate, fmiDays), seasonEnd);
              if (!isFreeT(lowT.id, sh.startDate, winEnd)) continue;
              if (hasExcuseConflict(lowT.id, sh.startDate, winEnd)) continue;
              if (violatesHealthNoOverlap(lowT.id, sh.startDate, winEnd, false, sh.locationId)) continue;
              const holderId = sh.personnelId;
              const pids = [holderId, lowT.id];
              const saved = snapAllT(pids);
              sh.personnelId = lowT.id;
              pids.forEach(rebuildT);
              if (
                isCleanT(lowT.id) &&
                isCleanT(holderId) &&
                (!strictAmir || preserveAmirlikIfPossibleT(dateRange(sh.startDate, winEnd)))
              ) {
                fixed = true;
                break;
              }
              restoreAllT(pids, saved);
            }
            if (fixed) break;
          }
          if (fixed) break;
        }
        if (fixed) continue;

        // T2b: lowT'nin daha kısa/erken açılış görevini highT veya non-Taşra'nın 14G göreviyle değiştirme / highT'den lowT'ye devir
        const nonDbyCenterT = b429CenterPilotsT.filter(q => !dbyIdSet.has(q.id));
        const highShifts = assignments
          .filter(
            a =>
              a.personnelId === highT.id &&
              a.type === 'GOREV' &&
              !a.isFixed &&
              a.locationId &&
              !standbyLocationIds.has(a.locationId) &&
              diffDaysInclusive(a.startDate, a.endDate) <= diff
          )
          .sort((a, b) => diffDaysInclusive(b.startDate, b.endDate) - diffDaysInclusive(a.startDate, a.endDate));
        const highHome = cityLocByPersonT.get(highT.id);
        for (const hs of highShifts) {
          const winEnd = minDateStr(addDays(hs.endDate, fmiDays), seasonEnd);
          const recips = [...nonDbyCenterT].sort((a, b) => countFieldT(a.id) - countFieldT(b.id));
          for (const rc of recips) {
            if (!isFreeT(rc.id, hs.startDate, winEnd)) continue;
            if (hasExcuseConflict(rc.id, hs.startDate, winEnd)) continue;
            if (violatesHealthNoOverlap(rc.id, hs.startDate, winEnd, false, hs.locationId)) continue;
            const pids = [highT.id, rc.id];
            const saved = snapAllT(pids);
            hs.personnelId = rc.id;
            pids.forEach(rebuildT);
            if (
              isCleanT(highT.id) &&
              isCleanT(rc.id) &&
              allHomeCitiesCoveredOnT(highHome, hs.startDate, hs.endDate)
            ) {
              fixed = true;
              break;
            }
            restoreAllT(pids, saved);
          }
          if (fixed) break;
        }
        if (fixed) continue;

        // T2c: Matematiksel sezon tavanı farkı (örn. 27 haftada 14G açılış=112G vs 7G açılış=105G, AB=28G):
        //      Sadece sezon başı veya sezon sonu bloğundan tam 'diff' günü (asla orta dönem 14G bölmeden, Perşembe koruyarak!)
        //      boş bir Bell-429 merkez pilotuna devret; taşra üssünde yerel kapsam (homeUnc=0) mutlaka korunsun.
        const highBoundaryShifts = assignments
          .filter(
            a =>
              a.personnelId === highT.id &&
              a.type === 'GOREV' &&
              !a.isFixed &&
              a.locationId &&
              !standbyLocationIds.has(a.locationId) &&
              diffDaysInclusive(a.startDate, a.endDate) > diff &&
              (a.startDate === firstDutyStart || a.endDate === seasonEnd)
          )
          .sort((a, b) => (a.endDate === seasonEnd ? -1 : 1) - (b.endDate === seasonEnd ? -1 : 1));
        for (const bs of highBoundaryShifts) {
          const isTail = bs.endDate === seasonEnd;
          const cutStart = isTail ? addDays(bs.endDate, -(diff - 1)) : bs.startDate;
          const cutEnd = isTail ? bs.endDate : addDays(bs.startDate, diff - 1);
          const remStart = isTail ? bs.startDate : addDays(cutEnd, 1);
          const remEnd = isTail ? addDays(cutStart, -1) : bs.endDate;
          if (remStart > remEnd) continue;
          if (
            !isTail &&
            parseDateUTC(remStart).getUTCDay() !== dutyStartDayOfWeek
          ) {
            continue;
          }
          if (
            isTail &&
            cutStart !== firstDutyStart &&
            parseDateUTC(cutStart).getUTCDay() !== dutyStartDayOfWeek
          ) {
            continue;
          }
          const recips = [...nonDbyCenterT].sort((a, b) => countFieldT(a.id) - countFieldT(b.id));
          for (const rc of recips) {
            const winEnd = minDateStr(addDays(cutEnd, fmiDays), seasonEnd);
            if (!isFreeT(rc.id, cutStart, winEnd)) continue;
            if (hasExcuseConflict(rc.id, cutStart, winEnd)) continue;
            if (violatesHealthNoOverlap(rc.id, cutStart, winEnd, false, bs.locationId)) continue;
            const pids = [highT.id, rc.id];
            const saved = snapAllT(pids);
            const origStart = bs.startDate;
            const origEnd = bs.endDate;
            bs.startDate = remStart;
            bs.endDate = remEnd;
            assignments.push({
              id: crypto.randomUUID(),
              personnelId: rc.id,
              locationId: bs.locationId,
              startDate: cutStart,
              endDate: cutEnd,
              type: 'GOREV',
              note: `${locById.get(bs.locationId || '')?.name || ''} Görevi`,
            });
            pids.forEach(rebuildT);
            if (
              isCleanT(highT.id) &&
              isCleanT(rc.id) &&
              allHomeCitiesCoveredOnT(highHome, origStart, origEnd)
            ) {
              fixed = true;
              break;
            }
            restoreAllT(pids, saved);
          }
          if (fixed) break;
        }
        if (!fixed) break;
      }
    }
  }

  // Pass G: Equalize field-location visit counts per non-Taşra person (e.g. spread Merkez pilots evenly across
  // Antalya / İzmir / Muğla-Ula / Çanakkale) by swapping exact same-date, same-unit locationIds without
  // touching any duty dates, FMI, standby, Amirlik norms, or DBY constraints.
  {
    const fieldLocsByUnit = new Map<string, string[]>();
    for (const loc of locations) {
      if (isBell429StandbyRegion(loc)) continue;
      const u = resolveLocationFleetUnit(loc, department);
      if (!fieldLocsByUnit.has(u)) fieldLocsByUnit.set(u, []);
      fieldLocsByUnit.get(u)!.push(loc.id);
    }

    const hasAdjacentFieldDuty = (a: RosterAssignment): boolean => {
      return assignments.some(
        o =>
          o.id !== a.id &&
          o.personnelId === a.personnelId &&
          o.type === 'GOREV' &&
          !o.isSupportDuty &&
          !(o.locationId && standbyLocationIds.has(o.locationId)) &&
          (addDays(o.endDate, 1) === a.startDate || addDays(a.endDate, 1) === o.startDate)
      );
    };

    const getPersonLocScore = (personId: string, unitLocs: string[]): number => {
      const pField = assignments
        .filter(
          a =>
            a.personnelId === personId &&
            a.type === 'GOREV' &&
            !a.isSupportDuty &&
            a.locationId &&
            !standbyLocationIds.has(a.locationId)
        )
        .sort((a, b) => a.startDate.localeCompare(b.startDate));
      const counts = new Map<string, number>();
      for (const lid of unitLocs) counts.set(lid, 0);
      let repeats = 0;
      let prevLoc = '';
      for (const a of pField) {
        if (!a.locationId) continue;
        counts.set(a.locationId, (counts.get(a.locationId) || 0) + 1);
        if (prevLoc && prevLoc === a.locationId) repeats += 1;
        prevLoc = a.locationId;
      }
      let score = 0;
      for (const c of counts.values()) {
        score += c * c;
        if (c === 0) score += 2.2;
      }
      score += repeats * 0.45;
      return score;
    };

    const swappableIndices = (unitName: string): number[] => {
      const idxs: number[] = [];
      for (let i = 0; i < assignments.length; i++) {
        const a = assignments[i];
        if (
          a.type !== 'GOREV' ||
          a.isFixed ||
          a.isSupportDuty ||
          !a.locationId ||
          standbyLocationIds.has(a.locationId)
        ) {
          continue;
        }
        if (homeLocIdByRegionalId.has(a.personnelId) || studentPilotIdSet.has(a.personnelId)) {
          continue;
        }
        const locObj = locById.get(a.locationId);
        if (!locObj || resolveLocationFleetUnit(locObj, department) !== unitName) continue;
        if (hasAdjacentFieldDuty(a)) continue;
        idxs.push(i);
      }
      return idxs;
    };

    fieldLocsByUnit.forEach((unitLocs, unitName) => {
      if (unitLocs.length < 2) return;
      for (let iter = 0; iter < 160; iter++) {
        const idxs = swappableIndices(unitName);
        let bestGain = 0.001;
        let bestI = -1;
        let bestJ = -1;

        for (let ii = 0; ii < idxs.length; ii++) {
          const i = idxs[ii];
          const a = assignments[i];
          const pA = personById.get(a.personnelId);
          for (let jj = ii + 1; jj < idxs.length; jj++) {
            const j = idxs[jj];
            const b = assignments[j];
            if (a.personnelId === b.personnelId) continue;
            if (a.locationId === b.locationId) continue;
            if (a.startDate !== b.startDate || a.endDate !== b.endDate) continue;
            const pB = personById.get(b.personnelId);
            if (!pA || !pB) continue;
            if (
              supportsNewSplit &&
              personnelType === 'Uçuş Teknisyeni' &&
              pA.experience !== pB.experience
            ) {
              const locA = locById.get(a.locationId!);
              const locB = locById.get(b.locationId!);
              if (!(locA?.requiredMixed && locB?.requiredMixed)) continue;
            }

            const before =
              getPersonLocScore(a.personnelId, unitLocs) +
              getPersonLocScore(b.personnelId, unitLocs);
            const locA = a.locationId;
            const locB = b.locationId;
            a.locationId = locB;
            b.locationId = locA;
            const after =
              getPersonLocScore(a.personnelId, unitLocs) +
              getPersonLocScore(b.personnelId, unitLocs);
            a.locationId = locA;
            b.locationId = locB;

            const gain = before - after;
            if (gain > bestGain) {
              bestGain = gain;
              bestI = i;
              bestJ = j;
            }
          }
        }

        if (bestI === -1 || bestJ === -1) break;
        const a = assignments[bestI];
        const b = assignments[bestJ];
        const locA = a.locationId!;
        const locB = b.locationId!;
        a.locationId = locB;
        b.locationId = locA;
        a.note = `${locById.get(locB)?.name || ''} Görevi`;
        b.note = `${locById.get(locA)?.name || ''} Görevi`;
      }
    });
  }

  onProgress?.({ percent: 95, stage: 'FMI dinlenme blokları ve çakışma kontrolü yapılıyor...' });
  await yieldToUI(30);

  // 6. Sort & Coalesce contiguous identical segments (keep Ankara 1/2 Bekleme & 5-day support periods distinct)
  assignments.sort((a, b) => {
    if (a.personnelId !== b.personnelId) return a.personnelId.localeCompare(b.personnelId);
    return a.startDate.localeCompare(b.startDate);
  });

  const coalesced: RosterAssignment[] = [];
  for (const item of assignments) {
    const prev = coalesced[coalesced.length - 1];
    const isStandby = Boolean(item.locationId && standbyLocationIds.has(item.locationId));
    const isSupport = Boolean(item.isSupportDuty);
    if (
      prev &&
      !isStandby &&
      !isSupport &&
      !prev.isSupportDuty &&
      !item.isFixed &&
      !prev.isFixed &&
      prev.personnelId === item.personnelId &&
      prev.type === item.type &&
      prev.locationId === item.locationId &&
      addDays(prev.endDate, 1) === item.startDate
    ) {
      prev.endDate = item.endDate;
    } else {
      coalesced.push({ ...item });
    }
  }

  // 7. Hard post-generation verification for mandatory Amirlik Ankara presence
  // (Harekat Amirliği ve Ekip Planlama Amirliği istisna kuralı ASLA atlanamaz! B360 destek bütçesi dahil.)
  if (enforceAmirlikNorm) {
    const mandatoryAmirliks = ['Harekat Amirliği', 'Ekip Planlama Amirliği'];
    const seasonDates = dateRange(seasonStart, seasonEnd);
    for (const amirlikName of mandatoryAmirliks) {
      const members = amirlikMembersByKey.get(amirlikName) || [];
      if (members.length === 0) continue;
      const b60Budget = b60BudgetByAmirlik.get(amirlikName) || 0;
      if (department === 'TÜMÜ' && personnelType === 'Pilot' && members.length < 2) {
        throw new Error(
          `${amirlikName} için Ankara'da her gün en az 1 kişi bulundurma kuralı yalnızca ${members.length} personel ile sağlanamadığından kurulum tamamlanamamıştır. Lütfen en az 2 personel tanımlayın.`
        );
      }
      if (members.length < 2) continue;
      let uncoveredCount = 0;
      let firstUncoveredDate = '';
      for (const d of seasonDates) {
        const hasAnkara = members.some(m => isPhysicallyInAnkaraMesai(m.id, d));
        if (!hasAnkara) {
          uncoveredCount += 1;
          if (!firstUncoveredDate) firstUncoveredDate = d;
        }
      }
      if (uncoveredCount > b60Budget) {
        throw new Error(
          `${amirlikName} için Ankara'da en az 1 kişi bulundurma kuralı ${firstUncoveredDate} tarihinde (${uncoveredCount}G > B360 sınırı ${b60Budget}G) sağlanamadığından kurulum tamamlanamamıştır. Lütfen personel sayısı, katsayı veya mazeret tarihlerini kontrol edin.`
        );
      }
    }
  }

  onProgress?.({ percent: 100, stage: 'Tamamlandı' });
  return coalesced;
};
