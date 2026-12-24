import React, { useState, useMemo } from 'react';
import {
  X,
  ArrowLeftRight,
  Users,
  Calendar,
  MapPin,
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  Pin,
  Search,
  Check,
  ShieldAlert,
} from 'lucide-react';
import {
  Location,
  Personnel,
  PlanningConditions,
  RosterAssignment,
} from '../types';
import {
  isBell429StandbyRegion,
} from '../constants/planningConfig';

export interface SwapPlanPayload {
  sourcePersonId: string;
  sourceAssignmentId: string | null;
  sourceStart: string;
  sourceEnd: string;
  targetPersonId: string;
  targetAssignmentId: string | null;
  targetStart: string;
  targetEnd: string;
  // Optional balanced second leg (e.g., matching Ankara week or duty week)
  returnLeg?: {
    personAId: string;
    personAAssignmentId: string | null;
    personBId: string;
    personBAssignmentId: string | null;
    startDate: string;
    endDate: string;
  };
  summaryMessage: string;
}

interface DutySwapModalProps {
  isOpen: boolean;
  onClose: () => void;
  personnel: Personnel[];
  locations: Location[];
  assignments: RosterAssignment[];
  conditions: PlanningConditions;
  initialPersonId?: string;
  onConfirmSwap: (payload: SwapPlanPayload) => void;
}

interface PeriodOption {
  key: string;
  kind: 'GOREV' | 'ANKARA';
  assignmentId: string | null;
  locationId?: string;
  locationName: string;
  startDate: string;
  endDate: string;
  daysCount: number;
  isFixed: boolean;
  isSupportDuty: boolean;
  isStandby: boolean;
}

interface TargetOption {
  key: string;
  category: 'OTHER_LOCATION' | 'ANKARA_AVAILABLE' | 'FMI_RECALL' | 'DUTY_IN_WEEK';
  targetPerson: Personnel;
  targetAssignmentId: string | null;
  targetKind: 'GOREV' | 'ANKARA';
  targetLocationName: string;
  targetLocationId?: string;
  startDate: string;
  endDate: string;
  overlapDays: number;
  isExactMatch: boolean;
  warnings: string[];
  isFixed: boolean;
  isFmiRecall?: boolean;
  fmiRangeText?: string;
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

const fmtShort = (dateStr: string): string => {
  const dt = new Date(`${dateStr}T00:00:00Z`);
  return dt.toLocaleDateString('tr-TR', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
};

const fmtRange = (startStr: string, endStr: string): string =>
  startStr === endStr ? fmtShort(startStr) : `${fmtShort(startStr)} – ${fmtShort(endStr)}`;

const dateList = (startStr: string, endStr: string): string[] => {
  const out: string[] = [];
  let c = startStr;
  let guard = 0;
  while (c <= endStr && guard < 400) {
    out.push(c);
    c = addDaysUtc(c, 1);
    guard += 1;
  }
  return out;
};

const DutySwapModal: React.FC<DutySwapModalProps> = ({
  isOpen,
  onClose,
  personnel,
  locations,
  assignments,
  conditions,
  initialPersonId,
  onConfirmSwap,
}) => {
  const [step, setStep] = useState<1 | 2 | 3 | 4>(initialPersonId ? 2 : 1);
  const [personSearch, setPersonSearch] = useState('');
  const [selectedPersonId, setSelectedPersonId] = useState<string>(initialPersonId || '');
  const [periodFilter, setPeriodFilter] = useState<'ALL' | 'GOREV' | 'ANKARA'>('ALL');
  const [selectedPeriod, setSelectedPeriod] = useState<PeriodOption | null>(null);
  const [selectedTarget, setSelectedTarget] = useState<TargetOption | null>(null);
  const [selectedReturnKey, setSelectedReturnKey] = useState<string>('');

  const sortedPersonnel = useMemo(
    () => [...personnel].sort((a, b) => a.orderNo - b.orderNo),
    [personnel]
  );

  const locMap = useMemo(() => {
    const m = new Map<string, Location>();
    locations.forEach(l => m.set(l.id, l));
    return m;
  }, [locations]);

  const seasonStart = conditions.startDate || '2026-05-07';
  const seasonEnd = conditions.endDate || '2026-11-11';

  // Build week buckets aligned to dutyStartDayOfWeek for Ankara weeks
  const seasonWeeks = useMemo(() => {
    const targetWd =
      typeof conditions.dutyStartDayOfWeek === 'number' &&
      conditions.dutyStartDayOfWeek >= 0 &&
      conditions.dutyStartDayOfWeek <= 6
        ? conditions.dutyStartDayOfWeek
        : 4;
    const startDt = new Date(`${seasonStart}T00:00:00Z`);
    const offset = (targetWd - startDt.getUTCDay() + 7) % 7;
    const firstWd = addDaysUtc(seasonStart, offset);
    const weeks: Array<{ title: string; startDate: string; endDate: string }> = [];
    if (seasonStart < firstWd && firstWd <= seasonEnd) {
      weeks.push({
        title: 'Açılış Haftası',
        startDate: seasonStart,
        endDate: addDaysUtc(firstWd, -1),
      });
    }
    let cur = firstWd <= seasonEnd ? firstWd : seasonStart;
    let wkNo = 1;
    while (cur <= seasonEnd && wkNo <= 60) {
      const endTry = addDaysUtc(cur, 6);
      const end = endTry <= seasonEnd ? endTry : seasonEnd;
      weeks.push({ title: `${wkNo}. Hafta`, startDate: cur, endDate: end });
      cur = addDaysUtc(end, 1);
      wkNo += 1;
    }
    return weeks;
  }, [seasonStart, seasonEnd, conditions.dutyStartDayOfWeek]);

  const statsByPersonId = useMemo(() => {
    const map = new Map<
      string,
      { fieldDays: number; fieldCount: number; standbyDays: number; standbyCount: number }
    >();
    assignments.forEach(a => {
      if (a.type !== 'GOREV') return;
      const cur = map.get(a.personnelId) || {
        fieldDays: 0,
        fieldCount: 0,
        standbyDays: 0,
        standbyCount: 0,
      };
      const days = diffDaysInclusive(a.startDate, a.endDate);
      const loc = a.locationId ? locMap.get(a.locationId) : undefined;
      const isSb = Boolean(loc && isBell429StandbyRegion(loc));
      if (isSb) {
        cur.standbyDays += days;
        cur.standbyCount += 1;
      } else {
        cur.fieldDays += days;
        cur.fieldCount += 1;
      }
      map.set(a.personnelId, cur);
    });
    return map;
  }, [assignments, locMap]);

  const getFieldDays = (personId: string) => statsByPersonId.get(personId)?.fieldDays || 0;
  const getPersonStats = (personId: string) =>
    statsByPersonId.get(personId) || {
      fieldDays: 0,
      fieldCount: 0,
      standbyDays: 0,
      standbyCount: 0,
    };

  const selectedPerson = useMemo(
    () => sortedPersonnel.find(p => p.id === selectedPersonId) || null,
    [sortedPersonnel, selectedPersonId]
  );

  // Check if a person has an overlapping assignment in [start, end]
  const getOverlaps = (personId: string, start: string, end: string) =>
    assignments.filter(
      a => a.personnelId === personId && a.startDate <= end && a.endDate >= start
    );

  // Build pair conflict warning between personA and personB swapping [start, end]
  const checkAnkaraPairWarning = (
    movingAwayPersonId: string,
    start: string,
    end: string,
    incomingPersonId: string
  ): string | null => {
    const pairs = conditions.ankaraPairRules || [];
    for (const rule of pairs) {
      let partnerId: string | null = null;
      if (rule.personAId === movingAwayPersonId) partnerId = rule.personBId;
      else if (rule.personBId === movingAwayPersonId) partnerId = rule.personAId;
      if (!partnerId) continue;
      if (partnerId === incomingPersonId) {
        // They are swapping directly, so check if partner is actually moving into Ankara
        continue;
      }
      const days = dateList(start, end);
      for (const dt of days) {
        const occ = assignments.find(
          a => a.personnelId === partnerId && a.startDate <= dt && a.endDate >= dt
        );
        const partnerInAnkara =
          !occ ||
          (occ.type === 'GOREV' &&
            occ.locationId &&
            Boolean(locMap.get(occ.locationId) && isBell429StandbyRegion(locMap.get(occ.locationId)!)));
        if (!partnerInAnkara) {
          const partnerName = sortedPersonnel.find(p => p.id === partnerId)?.name || 'Eş';
          return `Ankara çift uyarısı: ${partnerName} bu tarihlerde Ankara'da değil`;
        }
      }
    }
    return null;
  };

  // Step 2: All periods (GOREV + free ANKARA weeks) for selectedPerson
  const personPeriods = useMemo<PeriodOption[]>(() => {
    if (!selectedPersonId) return [];
    const list: PeriodOption[] = [];

    // 1. GOREV periods
    assignments
      .filter(a => a.personnelId === selectedPersonId && a.type === 'GOREV')
      .sort((a, b) => a.startDate.localeCompare(b.startDate))
      .forEach(a => {
        const loc = a.locationId ? locMap.get(a.locationId) : undefined;
        list.push({
          key: `g-${a.id || a.startDate}`,
          kind: 'GOREV',
          assignmentId: a.id || null,
          locationId: a.locationId,
          locationName: loc?.name || 'Görev',
          startDate: a.startDate,
          endDate: a.endDate,
          daysCount: diffDaysInclusive(a.startDate, a.endDate),
          isFixed: Boolean(a.isFixed),
          isSupportDuty: Boolean(a.isSupportDuty),
          isStandby: Boolean(loc && isBell429StandbyRegion(loc)),
        });
      });

    // 2. Free Ankara Mesai weeks (weeks where selected person has NO GOREV and NO FMI)
    seasonWeeks.forEach((wk, idx) => {
      const overlaps = getOverlaps(selectedPersonId, wk.startDate, wk.endDate);
      if (overlaps.length === 0) {
        list.push({
          key: `a-${wk.startDate}-${idx}`,
          kind: 'ANKARA',
          assignmentId: null,
          locationName: 'Ankara Mesai',
          startDate: wk.startDate,
          endDate: wk.endDate,
          daysCount: diffDaysInclusive(wk.startDate, wk.endDate),
          isFixed: false,
          isSupportDuty: false,
          isStandby: false,
        });
      }
    });

    return list.sort((a, b) => a.startDate.localeCompare(b.startDate));
  }, [selectedPersonId, assignments, locMap, seasonWeeks]);

  const filteredPeriods = useMemo(
    () =>
      periodFilter === 'ALL'
        ? personPeriods
        : personPeriods.filter(p => p.kind === periodFilter),
    [personPeriods, periodFilter]
  );

  // Step 3: Compatible swap targets for selectedPeriod (NO partial overlaps; dedicated FMI recall section)
  const targetOptions = useMemo<{
    otherLocations: TargetOption[];
    ankaraAvailable: TargetOption[];
    fmiRecall: TargetOption[];
    dutiesInWeek: TargetOption[];
  }>(() => {
    const otherLocations: TargetOption[] = [];
    const ankaraAvailable: TargetOption[] = [];
    const fmiRecall: TargetOption[] = [];
    const dutiesInWeek: TargetOption[] = [];
    if (!selectedPerson || !selectedPeriod) {
      return { otherLocations, ankaraAvailable, fmiRecall, dutiesInWeek };
    }

    const { startDate, endDate, kind, locationId } = selectedPeriod;

    if (kind === 'GOREV') {
      // A) Other people assigned to OTHER locations matching EXACTLY [startDate, endDate] (no partial overlaps)
      assignments
        .filter(
          a =>
            a.type === 'GOREV' &&
            a.personnelId !== selectedPerson.id &&
            a.locationId !== locationId &&
            a.startDate === startDate &&
            a.endDate === endDate
        )
        .forEach(a => {
          const targetPerson = sortedPersonnel.find(p => p.id === a.personnelId);
          if (!targetPerson) return;
          const loc = a.locationId ? locMap.get(a.locationId) : undefined;
          const warnings: string[] = [];
          if (a.isFixed) warnings.push('Sabit atama (kilitli)');
          if (selectedPeriod.isFixed) warnings.push('Kaynak görev sabit atama');
          otherLocations.push({
            key: `ol-${a.id || `${a.personnelId}-${a.startDate}`}`,
            category: 'OTHER_LOCATION',
            targetPerson,
            targetAssignmentId: a.id || null,
            targetKind: 'GOREV',
            targetLocationName: loc?.name || 'Görev',
            targetLocationId: a.locationId,
            startDate,
            endDate,
            overlapDays: diffDaysInclusive(startDate, endDate),
            isExactMatch: true,
            warnings,
            isFixed: Boolean(a.isFixed),
          });
        });

      otherLocations.sort(
        (a, b) =>
          a.targetLocationName.localeCompare(b.targetLocationName, 'tr') ||
          a.targetPerson.orderNo - b.targetPerson.orderNo
      );

      // B) Personnel who are completely FREE (Ankara Mesai) during [startDate, endDate]
      // C) Personnel who have NO GOREV in [startDate, endDate] but ARE on FMI (yellow-alert "FMI'den Çağır / Göreve Çek")
      sortedPersonnel.forEach(p => {
        if (p.id === selectedPerson.id) return;
        const ovs = getOverlaps(p.id, startDate, endDate);
        const hasGorev = ovs.some(o => o.type === 'GOREV');
        if (hasGorev) return;
        const fmiOvs = ovs.filter(o => o.type === 'FMI');
        const hasFmi = fmiOvs.length > 0;

        if (!hasFmi) {
          const warnings: string[] = [];
          if (selectedPeriod.isFixed) warnings.push('Kaynak görev sabit atama');
          if (!selectedPeriod.isStandby) {
            const pairWarn = checkAnkaraPairWarning(p.id, startDate, endDate, selectedPerson.id);
            if (pairWarn) warnings.push(pairWarn);
          }
          ankaraAvailable.push({
            key: `ank-${p.id}`,
            category: 'ANKARA_AVAILABLE',
            targetPerson: p,
            targetAssignmentId: null,
            targetKind: 'ANKARA',
            targetLocationName: 'Ankara Mesai',
            startDate,
            endDate,
            overlapDays: diffDaysInclusive(startDate, endDate),
            isExactMatch: true,
            warnings,
            isFixed: false,
          });
        } else {
          const fmiRanges = fmiOvs
            .map(o => {
              const s = o.startDate > startDate ? o.startDate : startDate;
              const e = o.endDate < endDate ? o.endDate : endDate;
              return fmtRange(s, e);
            })
            .join(', ');
          const warnings: string[] = [
            `FMI dinlenmesinde (${fmiRanges}) — onaylarsanız FMI günleri iptal edilip göreve çekilir`,
          ];
          if (selectedPeriod.isFixed) warnings.push('Kaynak görev sabit atama');
          if (!selectedPeriod.isStandby) {
            const pairWarn = checkAnkaraPairWarning(p.id, startDate, endDate, selectedPerson.id);
            if (pairWarn) warnings.push(pairWarn);
          }
          fmiRecall.push({
            key: `fmi-${p.id}`,
            category: 'FMI_RECALL',
            targetPerson: p,
            targetAssignmentId: null,
            targetKind: 'ANKARA',
            targetLocationName: 'FMI Dinlenme',
            startDate,
            endDate,
            overlapDays: diffDaysInclusive(startDate, endDate),
            isExactMatch: true,
            warnings,
            isFixed: false,
            isFmiRecall: true,
            fmiRangeText: fmiRanges,
          });
        }
      });

      ankaraAvailable.sort(
        (a, b) =>
          a.warnings.length - b.warnings.length ||
          getFieldDays(a.targetPerson.id) - getFieldDays(b.targetPerson.id)
      );
      fmiRecall.sort(
        (a, b) =>
          getFieldDays(a.targetPerson.id) - getFieldDays(b.targetPerson.id) ||
          a.targetPerson.orderNo - b.targetPerson.orderNo
      );
    } else {
      // Selected period is ANKARA week -> show ONLY full-week matching duties (no partial overlaps)
      assignments
        .filter(
          a =>
            a.type === 'GOREV' &&
            a.personnelId !== selectedPerson.id &&
            a.startDate === startDate &&
            a.endDate === endDate
        )
        .forEach(a => {
          const targetPerson = sortedPersonnel.find(p => p.id === a.personnelId);
          if (!targetPerson) return;
          const loc = a.locationId ? locMap.get(a.locationId) : undefined;
          const warnings: string[] = [];
          if (a.isFixed) warnings.push('Sabit atama (kilitli)');
          if (!loc || !isBell429StandbyRegion(loc)) {
            const pairWarn = checkAnkaraPairWarning(selectedPerson.id, startDate, endDate, targetPerson.id);
            if (pairWarn) warnings.push(pairWarn);
          }
          dutiesInWeek.push({
            key: `dw-${a.id || `${a.personnelId}-${a.startDate}`}`,
            category: 'DUTY_IN_WEEK',
            targetPerson,
            targetAssignmentId: a.id || null,
            targetKind: 'GOREV',
            targetLocationName: loc?.name || 'Görev',
            targetLocationId: a.locationId,
            startDate,
            endDate,
            overlapDays: diffDaysInclusive(startDate, endDate),
            isExactMatch: true,
            warnings,
            isFixed: Boolean(a.isFixed),
          });
        });

      dutiesInWeek.sort(
        (a, b) =>
          a.warnings.length - b.warnings.length ||
          a.targetLocationName.localeCompare(b.targetLocationName, 'tr')
      );
    }

    return { otherLocations, ankaraAvailable, fmiRecall, dutiesInWeek };
  }, [selectedPerson, selectedPeriod, assignments, sortedPersonnel, locMap, statsByPersonId]);

  // Optional balanced return week/period when swapping duty <-> Ankara
  const returnWeekOptions = useMemo(() => {
    if (!selectedPerson || !selectedPeriod || !selectedTarget) return [];
    // Only suggest return leg when one side is GOREV and other side is ANKARA
    if (selectedPeriod.kind === selectedTarget.targetKind) return [];
    const personGettingDuty =
      selectedPeriod.kind === 'GOREV' ? selectedTarget.targetPerson : selectedPerson;
    const personMovingToAnkara =
      selectedPeriod.kind === 'GOREV' ? selectedPerson : selectedTarget.targetPerson;

    const opts: Array<{
      key: string;
      label: string;
      startDate: string;
      endDate: string;
      personAAssignmentId: string | null;
      personBAssignmentId: string | null;
      daysCount: number;
    }> = [];

    // Find duties of personGettingDuty where personMovingToAnkara is completely free (Ankara Mesai)
    assignments
      .filter(
        a =>
          a.personnelId === personGettingDuty.id &&
          a.type === 'GOREV' &&
          !a.isFixed &&
          !(a.startDate <= selectedTarget.endDate && a.endDate >= selectedTarget.startDate)
      )
      .sort((a, b) => a.startDate.localeCompare(b.startDate))
      .forEach(a => {
        const free = getOverlaps(personMovingToAnkara.id, a.startDate, a.endDate).length === 0;
        if (!free) return;
        const loc = a.locationId ? locMap.get(a.locationId) : undefined;
        opts.push({
          key: `ret-${a.id || a.startDate}`,
          label: `${loc?.name || 'Görev'} (${fmtRange(a.startDate, a.endDate)}) — ${personGettingDuty.name} Ankara'ya döner`,
          startDate: a.startDate,
          endDate: a.endDate,
          personAAssignmentId:
            selectedPeriod.kind === 'GOREV' ? null : a.id || null,
          personBAssignmentId:
            selectedPeriod.kind === 'GOREV' ? a.id || null : null,
          daysCount: diffDaysInclusive(a.startDate, a.endDate),
        });
      });

    return opts.slice(0, 8);
  }, [selectedPerson, selectedPeriod, selectedTarget, assignments, locMap]);

  if (!isOpen) return null;

  const resetAndClose = () => {
    setStep(1);
    setSelectedPersonId('');
    setSelectedPeriod(null);
    setSelectedTarget(null);
    setSelectedReturnKey('');
    setPersonSearch('');
    onClose();
  };

  const handleConfirm = () => {
    if (!selectedPerson || !selectedPeriod || !selectedTarget) return;
    const chosenReturn = returnWeekOptions.find(r => r.key === selectedReturnKey);
    const payload: SwapPlanPayload = {
      sourcePersonId: selectedPerson.id,
      sourceAssignmentId: selectedPeriod.assignmentId,
      sourceStart: selectedTarget.startDate,
      sourceEnd: selectedTarget.endDate,
      targetPersonId: selectedTarget.targetPerson.id,
      targetAssignmentId: selectedTarget.targetAssignmentId,
      targetStart: selectedTarget.startDate,
      targetEnd: selectedTarget.endDate,
      returnLeg: chosenReturn
        ? {
            personAId: selectedPerson.id,
            personAAssignmentId: chosenReturn.personAAssignmentId,
            personBId: selectedTarget.targetPerson.id,
            personBAssignmentId: chosenReturn.personBAssignmentId,
            startDate: chosenReturn.startDate,
            endDate: chosenReturn.endDate,
          }
        : undefined,
      summaryMessage: selectedTarget.isFmiRecall
        ? `${selectedTarget.targetPerson.name} FMI dinlenmesinden çağrılıp ${selectedPeriod.locationName} görevine çekildi; ${selectedPerson.name} Ankara'ya alındı (${fmtRange(selectedTarget.startDate, selectedTarget.endDate)}).`
        : `${selectedPerson.name} ↔ ${selectedTarget.targetPerson.name} (${fmtRange(
            selectedTarget.startDate,
            selectedTarget.endDate
          )})${chosenReturn ? ` + karşılıklı denge haftası (${fmtRange(chosenReturn.startDate, chosenReturn.endDate)})` : ''} değiştirildi.`,
    };
    onConfirmSwap(payload);
    resetAndClose();
  };

  const filteredPersonnelList = sortedPersonnel.filter(p => {
    if (!personSearch.trim()) return true;
    const q = personSearch.toLocaleLowerCase('tr');
    return (
      p.name.toLocaleLowerCase('tr').includes(q) ||
      p.role.toLocaleLowerCase('tr').includes(q)
    );
  });

  const renderTargetCard = (opt: TargetOption) => {
    const hasWarn = opt.warnings.length > 0;
    const isFmi = Boolean(opt.isFmiRecall);
    return (
      <button
        key={opt.key}
        type="button"
        onClick={() => {
          setSelectedTarget(opt);
          setSelectedReturnKey('');
          setStep(4);
        }}
        className={`w-full text-left p-3 rounded-xl border transition-all hover:shadow-sm ${
          isFmi
            ? 'bg-amber-50 border-amber-300 hover:border-amber-500 hover:bg-amber-100/60'
            : hasWarn
            ? 'bg-amber-50/40 border-amber-200 hover:border-amber-400'
            : 'bg-white border-slate-200 hover:border-indigo-400 hover:bg-indigo-50/20'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-bold shrink-0 ${
                isFmi
                  ? 'bg-amber-200 text-amber-950 border border-amber-300'
                  : opt.targetKind === 'ANKARA'
                  ? 'bg-emerald-100 text-emerald-800'
                  : 'bg-indigo-100 text-indigo-800'
              }`}
            >
              {isFmi
                ? "FMI'DE"
                : opt.targetKind === 'ANKARA'
                ? 'ANKARA'
                : opt.targetLocationName}
            </span>
            <span className="font-semibold text-slate-900 text-xs truncate">
              {opt.targetPerson.name}
            </span>
            <span className="text-[11px] text-slate-500 shrink-0">
              ({opt.targetPerson.role})
            </span>
            {opt.isFixed && (
              <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-sky-700 bg-sky-50 border border-sky-200 px-1.5 py-0.5 rounded">
                <Pin className="w-2.5 h-2.5" /> Sabit
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0 text-[11px] font-mono tabular-nums text-slate-600">
            {isFmi ? (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500 text-white font-sans text-[10.5px] font-bold shadow-xs">
                <AlertTriangle className="w-3 h-3" />
                FMI&apos;den Çağır / Göreve Çek
              </span>
            ) : (
              <>
                <span>{fmtRange(opt.startDate, opt.endDate)}</span>
                <span className="px-1.5 py-0.5 rounded bg-slate-100 font-semibold text-slate-700">
                  {opt.overlapDays}G
                </span>
              </>
            )}
          </div>
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px]">
          {(() => {
            const st = getPersonStats(opt.targetPerson.id);
            return (
              <span className="inline-flex items-center gap-1.5 text-slate-500">
                <span>
                  Dış Görev:{' '}
                  <strong className="font-mono text-indigo-700">
                    {st.fieldDays}G ({st.fieldCount})
                  </strong>
                </span>
                {st.standbyDays > 0 && (
                  <span>
                    · Bekleme:{' '}
                    <strong className="font-mono text-amber-700">
                      {st.standbyDays}G ({st.standbyCount})
                    </strong>
                  </span>
                )}
              </span>
            );
          })()}
          {opt.warnings.map((w, i) => (
            <span
              key={i}
              className="inline-flex items-center gap-1 text-amber-900 bg-amber-100/90 border border-amber-200 px-2 py-0.5 rounded text-[10.5px] font-medium"
            >
              <AlertTriangle className="w-3 h-3 shrink-0 text-amber-600" /> {w}
            </span>
          ))}
          {!hasWarn && (
            <span className="inline-flex items-center gap-1 text-emerald-700 text-[10.5px] font-semibold">
              <CheckCircle2 className="w-3 h-3" /> Uygun (Çakışma Yok)
            </span>
          )}
        </div>
      </button>
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-3xl max-h-[88vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 bg-indigo-950 text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-lg bg-white/10">
              <ArrowLeftRight className="w-4 h-4 text-amber-300" />
            </div>
            <div>
              <h2 className="text-sm font-bold">Görev Değiştirme Penceresi</h2>
              <p className="text-[11px] text-indigo-200">
                Personel, hafta/periyot ve uygun hedef seçerek onaylı görev takası yapın
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={resetAndClose}
            className="p-1.5 rounded-lg text-indigo-200 hover:text-white hover:bg-white/10 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Step Indicator */}
        <div className="px-5 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center gap-2 text-[11px] shrink-0">
          {[
            { id: 1, label: '1. Personel Seç' },
            { id: 2, label: '2. Hafta / Periyot' },
            { id: 3, label: '3. Uygun Hedef' },
            { id: 4, label: '4. Onay Uyarısı' },
          ].map((s, idx) => (
            <React.Fragment key={s.id}>
              <button
                type="button"
                disabled={s.id > step}
                onClick={() => s.id < step && setStep(s.id as 1 | 2 | 3 | 4)}
                className={`px-2.5 py-1 rounded-md font-semibold transition-colors ${
                  step === s.id
                    ? 'bg-indigo-600 text-white'
                    : step > s.id
                    ? 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200 cursor-pointer'
                    : 'bg-slate-200/70 text-slate-400 cursor-not-allowed'
                }`}
              >
                {step > s.id && <Check className="w-3 h-3 inline mr-1" />}
                {s.label}
              </button>
              {idx < 3 && <span className="text-slate-300">›</span>}
            </React.Fragment>
          ))}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* STEP 1: Choose Person */}
          {step === 1 && (
            <div className="space-y-3">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={personSearch}
                  onChange={e => setPersonSearch(e.target.value)}
                  placeholder="Personel adı veya görevi ara..."
                  className="w-full pl-9 pr-3 py-2 border border-slate-300 rounded-lg text-xs outline-none focus:border-indigo-500"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {filteredPersonnelList.map(p => {
                  const st = getPersonStats(p.id);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        setSelectedPersonId(p.id);
                        setSelectedPeriod(null);
                        setSelectedTarget(null);
                        setStep(2);
                      }}
                      className="p-3 text-left rounded-xl border border-slate-200 hover:border-indigo-400 hover:bg-indigo-50/40 transition-all flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900 truncate">
                          <span className="font-mono text-slate-400 mr-1.5">
                            {String(p.orderNo).padStart(2, '0')}
                          </span>
                          {p.name}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5 truncate">{p.role}</div>
                      </div>
                      <div className="text-right shrink-0 space-y-0.5">
                        <div className="text-[11px] font-mono font-bold text-indigo-700">
                          {st.fieldDays}G · {st.fieldCount} dış görev
                        </div>
                        {st.standbyDays > 0 && (
                          <div className="text-[10.5px] font-mono font-semibold text-amber-700">
                            {st.standbyDays}G · {st.standbyCount} bekleme
                          </div>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* STEP 2: Choose Week / Period */}
          {step === 2 && selectedPerson && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 bg-indigo-50 border border-indigo-200 rounded-lg px-3.5 py-2.5 text-xs">
                <div className="flex items-center gap-2">
                  <Users className="w-4 h-4 text-indigo-600" />
                  <span>
                    Seçili Personel: <strong className="text-slate-900">{selectedPerson.name}</strong> ({selectedPerson.role})
                  </span>
                </div>
                <div className="flex items-center gap-1 bg-white p-0.5 rounded-md border border-indigo-200">
                  {[
                    { id: 'ALL', label: 'Tümü' },
                    { id: 'GOREV', label: 'Görevler' },
                    { id: 'ANKARA', label: 'Ankara Haftaları' },
                  ].map(f => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setPeriodFilter(f.id as 'ALL' | 'GOREV' | 'ANKARA')}
                      className={`px-2 py-1 rounded text-[11px] font-semibold ${
                        periodFilter === f.id
                          ? 'bg-indigo-600 text-white'
                          : 'text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              {filteredPeriods.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-400 border border-dashed border-slate-300 rounded-xl">
                  Bu filtrede seçilebilir hafta veya görev periyodu bulunamadı.
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {filteredPeriods.map(per => (
                    <button
                      key={per.key}
                      type="button"
                      onClick={() => {
                        setSelectedPeriod(per);
                        setSelectedTarget(null);
                        setStep(3);
                      }}
                      className={`p-3 rounded-xl border text-left transition-all hover:shadow-sm ${
                        per.kind === 'GOREV'
                          ? 'bg-white border-slate-200 hover:border-indigo-400'
                          : 'bg-emerald-50/40 border-emerald-200 hover:border-emerald-400'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-bold ${
                            per.isStandby
                              ? 'bg-amber-100 text-amber-900 border border-amber-200'
                              : per.kind === 'GOREV'
                              ? 'bg-indigo-100 text-indigo-800'
                              : 'bg-emerald-100 text-emerald-800'
                          }`}
                        >
                          {per.kind === 'GOREV' ? (
                            <MapPin className="w-3 h-3" />
                          ) : (
                            <Calendar className="w-3 h-3" />
                          )}
                          {per.locationName}
                        </span>
                        <span className="font-mono text-[11px] font-bold text-slate-600">
                          {per.daysCount}G
                        </span>
                      </div>
                      <div className="mt-1.5 flex items-center justify-between gap-2 text-xs">
                        <span className="font-mono text-slate-800 font-semibold">
                          {fmtRange(per.startDate, per.endDate)}
                        </span>
                        <div className="flex items-center gap-1">
                          {per.isFixed && (
                            <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-sky-700 bg-sky-50 border border-sky-200 px-1.5 py-0.5 rounded">
                              <Pin className="w-2.5 h-2.5" /> Sabit
                            </span>
                          )}
                          {per.isSupportDuty && (
                            <span className="text-[10px] font-semibold text-cyan-700 bg-cyan-50 border border-cyan-200 px-1.5 py-0.5 rounded">
                              Destek
                            </span>
                          )}
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* STEP 3: Eligible Targets */}
          {step === 3 && selectedPerson && selectedPeriod && (
            <div className="space-y-4">
              <div className="bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2">
                <div>
                  <strong className="text-slate-900">{selectedPerson.name}</strong> ·{' '}
                  <span className="font-semibold text-indigo-700">{selectedPeriod.locationName}</span> ·{' '}
                  <span className="font-mono text-slate-700">
                    {fmtRange(selectedPeriod.startDate, selectedPeriod.endDate)} ({selectedPeriod.daysCount}G)
                  </span>
                </div>
                <span className="text-[11px] text-slate-500">
                  Değişim için bir görev yeri veya Ankara haftası seçin
                </span>
              </div>

              {selectedPeriod.kind === 'GOREV' ? (
                <>
                  <div className="space-y-2">
                    <h4 className="text-xs font-bold text-slate-800 flex items-center justify-between">
                      <span>Aynı Tarihte Diğer Görev Yerleri (Bölge Takası)</span>
                      <span className="text-[11px] font-mono text-slate-500">
                        {targetOptions.otherLocations.length} seçenek
                      </span>
                    </h4>
                    {targetOptions.otherLocations.length === 0 ? (
                      <div className="p-4 text-xs text-slate-400 border border-dashed border-slate-200 rounded-lg text-center">
                        Bu tarihlerle birebir eşleşen diğer bölge görevi yok.
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {targetOptions.otherLocations.map(renderTargetCard)}
                      </div>
                    )}
                  </div>

                  <div className="space-y-2 pt-2 border-t border-slate-200">
                    <h4 className="text-xs font-bold text-emerald-900 flex items-center justify-between">
                      <span>Aynı Tarihte Ankara Mesaide Olan Personel (Boşta)</span>
                      <span className="text-[11px] font-mono text-emerald-700">
                        {targetOptions.ankaraAvailable.length} kişi
                      </span>
                    </h4>
                    {targetOptions.ankaraAvailable.length === 0 ? (
                      <div className="p-4 text-xs text-slate-400 border border-dashed border-slate-200 rounded-lg text-center">
                        Bu tarihlerde Ankara mesaide boş personel yok.
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {targetOptions.ankaraAvailable.map(renderTargetCard)}
                      </div>
                    )}
                  </div>

                  {targetOptions.fmiRecall.length > 0 && (
                    <div className="space-y-2 pt-3 border-t border-amber-200">
                      <h4 className="text-xs font-bold text-amber-900 flex items-center justify-between bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                        <span className="flex items-center gap-1.5">
                          <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                          FMI Dinlenmesinde Olanlar — FMI&apos;den Çağır / Göreve Çek
                        </span>
                        <span className="text-[11px] font-mono text-amber-800">
                          {targetOptions.fmiRecall.length} kişi
                        </span>
                      </h4>
                      <div className="space-y-2">
                        {targetOptions.fmiRecall.map(renderTargetCard)}
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <div className="space-y-2">
                  <h4 className="text-xs font-bold text-slate-800 flex items-center justify-between">
                    <span>Bu Haftada Görevde Olan Uygun Personel (Ankara ↔ Görev)</span>
                    <span className="text-[11px] font-mono text-slate-500">
                      {targetOptions.dutiesInWeek.length} görev
                    </span>
                  </h4>
                  {targetOptions.dutiesInWeek.length === 0 ? (
                    <div className="p-4 text-xs text-slate-400 border border-dashed border-slate-200 rounded-lg text-center">
                      Bu haftada takas edilebilecek aktif görev yok.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {targetOptions.dutiesInWeek.map(renderTargetCard)}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* STEP 4: Explicit Confirmation Warning */}
          {step === 4 && selectedPerson && selectedPeriod && selectedTarget && (
            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-amber-50 border-2 border-amber-300 space-y-2">
                <div className="flex items-start gap-2.5">
                  <ShieldAlert className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                  <div className="text-xs space-y-1.5">
                    <div className="font-bold text-amber-950 text-sm">
                      {selectedTarget.isFmiRecall
                        ? "FMI'den Çağırma ve Görev Değişikliği Uyarısı"
                        : 'Görev Değişikliği Onay Uyarısı'}
                    </div>
                    {selectedTarget.isFmiRecall ? (
                      <>
                        <p className="text-amber-900 leading-relaxed">
                          <strong className="underline">{selectedTarget.targetPerson.name}</strong>{' '}
                          <strong>{selectedTarget.fmiRangeText || fmtRange(selectedTarget.startDate, selectedTarget.endDate)}</strong>{' '}
                          tarihlerinde <strong>FMI dinlenmesinde</strong> görünüyor.
                        </p>
                        <p className="text-amber-950 font-semibold">
                          Onayladığınızda çakışan FMI günleri iptal edilip{' '}
                          {selectedTarget.targetPerson.name} FMI&apos;den çağrılarak{' '}
                          {selectedPeriod.locationName} görevine çekilecek, {selectedPerson.name} ise Ankara&apos;ya alınacaktır. Onaylıyor musunuz?
                        </p>
                      </>
                    ) : (
                      <>
                        <p className="text-amber-900 leading-relaxed">
                          <strong>{fmtRange(selectedTarget.startDate, selectedTarget.endDate)}</strong> tarih aralığında{' '}
                          <strong>{selectedTarget.targetLocationName}</strong> için planlanmış olan kişi:{' '}
                          <strong className="underline">{selectedTarget.targetPerson.name}</strong>.
                        </p>
                        <p className="text-amber-950 font-semibold">
                          {selectedPerson.name} ile {selectedTarget.targetPerson.name} arasındaki bu görev değişikliğini onaylıyor musunuz?
                        </p>
                      </>
                    )}
                  </div>
                </div>
              </div>

              {/* Before / After Comparison */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                  <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                    Değişiklik Öncesi
                  </div>
                  <div className="space-y-1.5">
                    <div>
                      <span className="font-bold text-slate-900">{selectedPerson.name}:</span>{' '}
                      <span className="text-indigo-700 font-semibold">
                        {selectedPeriod.locationName}
                      </span>{' '}
                      <span className="font-mono text-slate-500">
                        ({fmtRange(selectedTarget.startDate, selectedTarget.endDate)})
                      </span>
                    </div>
                    <div>
                      <span className="font-bold text-slate-900">
                        {selectedTarget.targetPerson.name}:
                      </span>{' '}
                      <span className="text-emerald-700 font-semibold">
                        {selectedTarget.targetLocationName}
                      </span>{' '}
                      <span className="font-mono text-slate-500">
                        ({fmtRange(selectedTarget.startDate, selectedTarget.endDate)})
                      </span>
                    </div>
                  </div>
                </div>

                <div className="p-3.5 rounded-xl bg-indigo-50/70 border border-indigo-200 space-y-2">
                  <div className="text-[11px] font-bold uppercase tracking-wide text-indigo-700">
                    Değişiklik Sonrası
                  </div>
                  <div className="space-y-1.5">
                    <div>
                      <span className="font-bold text-slate-900">{selectedPerson.name}:</span>{' '}
                      <span className="text-emerald-700 font-semibold">
                        {selectedTarget.targetLocationName}
                      </span>{' '}
                      <span className="font-mono text-slate-600">
                        ({fmtRange(selectedTarget.startDate, selectedTarget.endDate)})
                      </span>
                    </div>
                    <div>
                      <span className="font-bold text-slate-900">
                        {selectedTarget.targetPerson.name}:
                      </span>{' '}
                      <span className="text-indigo-700 font-semibold">
                        {selectedPeriod.locationName}
                      </span>{' '}
                      <span className="font-mono text-slate-600">
                        ({fmtRange(selectedTarget.startDate, selectedTarget.endDate)})
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {selectedTarget.warnings.length > 0 && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800 space-y-1">
                  <div className="font-bold flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5" /> Dikkat Edilmesi Gerekenler:
                  </div>
                  <ul className="list-disc pl-5 space-y-0.5">
                    {selectedTarget.warnings.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Optional balanced return duty / Ankara week */}
              {returnWeekOptions.length > 0 && (
                <div className="p-3.5 rounded-xl bg-emerald-50/60 border border-emerald-200 space-y-2">
                  <div className="text-xs font-bold text-emerald-900">
                    Karşılıklı Denge İçin Uygun Görev / Ankara Haftası (İsteğe Bağlı)
                  </div>
                  <p className="text-[11px] text-emerald-800">
                    Toplam görev günlerini eşit tutmak isterseniz aşağıdaki uygun dönüş haftalarından birini de tek seferde takas edebilirsiniz:
                  </p>
                  <div className="space-y-1.5">
                    <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                      <input
                        type="radio"
                        name="returnWeek"
                        checked={selectedReturnKey === ''}
                        onChange={() => setSelectedReturnKey('')}
                      />
                      <span>Sadece bu hafta/periyodu değiştir (karşılıklı hafta seçme)</span>
                    </label>
                    {returnWeekOptions.map(opt => (
                      <label
                        key={opt.key}
                        className="flex items-center gap-2 text-xs text-emerald-950 cursor-pointer"
                      >
                        <input
                          type="radio"
                          name="returnWeek"
                          checked={selectedReturnKey === opt.key}
                          onChange={() => setSelectedReturnKey(opt.key)}
                        />
                        <span>{opt.label}</span>
                        <span className="font-mono text-[10px] text-emerald-700">
                          ({opt.daysCount}G)
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={() => (step === 1 ? resetAndClose() : setStep((step - 1) as 1 | 2 | 3 | 4))}
            className="px-4 py-2 border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            {step === 1 ? 'Kapat' : 'Geri'}
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={resetAndClose}
              className="px-4 py-2 text-xs font-medium text-slate-600 hover:text-slate-900"
            >
              Vazgeç
            </button>
            {step === 4 && (
              <button
                type="button"
                onClick={handleConfirm}
                className={`px-5 py-2 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 shadow-sm transition-colors ${
                  selectedTarget.isFmiRecall
                    ? 'bg-amber-600 hover:bg-amber-700'
                    : 'bg-emerald-600 hover:bg-emerald-700'
                }`}
              >
                {selectedTarget.isFmiRecall ? (
                  <>
                    <AlertTriangle className="w-4 h-4" />
                    FMI&apos;den Çağır ve Onayla
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-4 h-4" />
                    Evet, Değişikliği Onayla
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default DutySwapModal;

/**
 * Pure schedule mutation helper that executes a confirmed swap (including partial-week splits and optional balanced return leg).
 */
export function applyDutySwapPlan(
  currentSchedule: RosterAssignment[],
  payload: SwapPlanPayload
): RosterAssignment[] {
  let next: RosterAssignment[] = currentSchedule.map(a => ({ ...a }));

  const splitOutRange = (
    list: RosterAssignment[],
    assignmentId: string,
    rangeStart: string,
    rangeEnd: string,
    newPersonId: string
  ): RosterAssignment[] => {
    const idx = list.findIndex(a => a.id === assignmentId);
    if (idx === -1) return list;
    const orig = list[idx];
    const ovStart = rangeStart > orig.startDate ? rangeStart : orig.startDate;
    const ovEnd = rangeEnd < orig.endDate ? rangeEnd : orig.endDate;
    if (ovEnd < ovStart) return list;

    const pieces: RosterAssignment[] = [];
    if (orig.startDate < ovStart) {
      pieces.push({
        ...orig,
        id: crypto.randomUUID(),
        endDate: addDaysUtc(ovStart, -1),
      });
    }
    pieces.push({
      ...orig,
      id: orig.id || crypto.randomUUID(),
      personnelId: newPersonId,
      startDate: ovStart,
      endDate: ovEnd,
    });
    if (ovEnd < orig.endDate) {
      pieces.push({
        ...orig,
        id: crypto.randomUUID(),
        startDate: addDaysUtc(ovEnd, 1),
      });
    }

    const updated = [...list];
    updated.splice(idx, 1, ...pieces);
    return updated;
  };

  const clearCollidingFmi = (
    list: RosterAssignment[],
    personId: string,
    rangeStart: string,
    rangeEnd: string
  ): RosterAssignment[] => {
    const out: RosterAssignment[] = [];
    for (const a of list) {
      if (
        a.personnelId === personId &&
        a.type === 'FMI' &&
        a.startDate <= rangeEnd &&
        a.endDate >= rangeStart
      ) {
        if (a.startDate < rangeStart) {
          out.push({ ...a, id: crypto.randomUUID(), endDate: addDaysUtc(rangeStart, -1) });
        }
        if (a.endDate > rangeEnd) {
          out.push({ ...a, id: crypto.randomUUID(), startDate: addDaysUtc(rangeEnd, 1) });
        }
      } else {
        out.push(a);
      }
    }
    return out;
  };

  const performSwapLeg = (
    srcAssignmentId: string | null,
    srcPersonId: string,
    tgtAssignmentId: string | null,
    tgtPersonId: string,
    rStart: string,
    rEnd: string
  ) => {
    if (srcAssignmentId) {
      next = clearCollidingFmi(next, tgtPersonId, rStart, rEnd);
    }
    if (tgtAssignmentId) {
      next = clearCollidingFmi(next, srcPersonId, rStart, rEnd);
    }
    if (srcAssignmentId) {
      next = splitOutRange(next, srcAssignmentId, rStart, rEnd, tgtPersonId);
    }
    if (tgtAssignmentId) {
      next = splitOutRange(next, tgtAssignmentId, rStart, rEnd, srcPersonId);
    }
  };

  performSwapLeg(
    payload.sourceAssignmentId,
    payload.sourcePersonId,
    payload.targetAssignmentId,
    payload.targetPersonId,
    payload.sourceStart,
    payload.sourceEnd
  );

  if (payload.returnLeg) {
    performSwapLeg(
      payload.returnLeg.personAAssignmentId,
      payload.returnLeg.personAId,
      payload.returnLeg.personBAssignmentId,
      payload.returnLeg.personBId,
      payload.returnLeg.startDate,
      payload.returnLeg.endDate
    );
  }

  next.sort((a, b) => {
    if (a.personnelId !== b.personnelId) return a.personnelId.localeCompare(b.personnelId);
    return a.startDate.localeCompare(b.startDate);
  });

  return next;
}
