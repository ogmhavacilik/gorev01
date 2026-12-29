import React, { useState, useMemo, useEffect } from 'react';
import {
  RosterAssignment,
  Location,
  Personnel,
  AssignmentType,
  DepartmentType,
  FleetDepartment,
  PersonnelType,
  PlanningConditions,
} from '../types';
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  Printer,
  FileSpreadsheet,
  ArrowLeftRight,
  Pin,
  ShieldCheck,
  AlertTriangle,
  CheckCircle2,
  Table2,
  ListChecks,
  CalendarX,
  Building2,
  CalendarCheck2,
} from 'lucide-react';
import {
  AMIRLIK_COLORS,
  MASTER_UNIT_SORT_ORDER,
  ROLE_COLORS,
  STANDARD_PLAIN_ROLES,
  TECH_MAINTENANCE_ROLES,
  getBell429TasraCityRank,
  getPersonExcuses,
  getShortLocationCode,
  isBell429StandbyRegion,
  isBirimAmiriOrSecondary,
  isPersonnelTasra,
  resolveLocationFleetUnit,
  resolvePersonnelUnit,
  DEFAULT_SEASON_DATES,
} from '../constants/planningConfig';
import {
  detectAnkaraMesaiLeavePeriods,
  detectPostFmiLeaveDates,
} from '../utils/rosterAnalytics';
import { buildWeeklyPlanRows } from '../utils/weeklyPlanBuilder';
import DutySwapModal, { SwapPlanPayload } from './DutySwapModal';

type ScheduleScopeFilter = 'ALL' | FleetDepartment | 'AMIRLIK';

interface ScheduleViewProps {
  department: DepartmentType;
  personnelType: PersonnelType;
  conditions: PlanningConditions;
  assignments: RosterAssignment[];
  locations: Location[];
  personnel: Personnel[];
  onSwapAssignments?: (sourceId: string, targetPersonId: string, targetDate: string) => void;
  onApplySwapPlan?: (payload: SwapPlanPayload) => void;
  effectiveBell429Mode?: 'KOSUL_1' | 'KOSUL_2';
  onOpenLeaveModal?: () => void;
}

const LOCATION_PALETTE = [
  'bg-orange-100 text-orange-800 border-orange-200',
  'bg-lime-100 text-lime-800 border-lime-200',
  'bg-cyan-100 text-cyan-800 border-cyan-200',
  'bg-fuchsia-100 text-fuchsia-800 border-fuchsia-200',
  'bg-indigo-100 text-indigo-800 border-indigo-200',
  'bg-rose-100 text-rose-800 border-rose-200',
  'bg-teal-100 text-teal-800 border-teal-200',
  'bg-violet-100 text-violet-800 border-violet-200',
];

interface AnkaraTrackRow {
  id: string;
  label: string;
  sublabel: string;
  memberIds: string[];
  compliantDays: number;
  totalDays: number;
  firstViolationDate: string | null;
  statusByDate: Record<string, { ok: boolean; inAnkara: string[]; away: string[] }>;
}

const ScheduleView: React.FC<ScheduleViewProps> = ({
  department,
  personnelType,
  conditions,
  assignments,
  locations,
  personnel,
  onSwapAssignments,
  onApplySwapPlan,
  effectiveBell429Mode,
  onOpenLeaveModal,
}) => {
  const [viewMode, setViewMode] = useState<'daily' | 'weekly'>('daily');
  const [scopeFilter, setScopeFilter] = useState<ScheduleScopeFilter>('ALL');
  const [weekOffset, setWeekOffset] = useState(0);
  const [isSwapMode, setIsSwapMode] = useState(false);
  const [isSwapModalOpen, setIsSwapModalOpen] = useState(false);
  const [selectedSwapId, setSelectedSwapId] = useState<string | null>(null);

  const unitCounts = useMemo(() => {
    const counts: Record<FleetDepartment, number> = {
      'Bell-429': 0,
      'T-70': 0,
      'AT-802': 0,
    };
    personnel.forEach(p => {
      const unit = resolvePersonnelUnit(p);
      if (unit in counts) {
        counts[unit as FleetDepartment] += 1;
      }
    });
    return counts;
  }, [personnel]);

  const activeFleetUnits = useMemo(
    () => MASTER_UNIT_SORT_ORDER.filter(u => unitCounts[u] > 0),
    [unitCounts]
  );

  const amirlikPersonnelCount = useMemo(
    () => personnel.filter(p => isBirimAmiriOrSecondary(p)).length,
    [personnel]
  );

  useEffect(() => {
    if (scopeFilter === 'AMIRLIK' && amirlikPersonnelCount === 0) {
      setScopeFilter('ALL');
    } else if (
      (scopeFilter === 'Bell-429' || scopeFilter === 'T-70' || scopeFilter === 'AT-802') &&
      unitCounts[scopeFilter] === 0
    ) {
      setScopeFilter('ALL');
    }
  }, [scopeFilter, amirlikPersonnelCount, unitCounts]);

  const hasSupportDuties = useMemo(
    () =>
      assignments.some(a => a.isSupportDuty) ||
      ((department === 'Bell-429' || department === 'TÜMÜ') &&
        personnelType === 'Uçuş Teknisyeni'),
    [assignments, department, personnelType]
  );

  const getLocationStyle = (locationId?: string) => {
    if (!locationId) return '';
    const index = locations.findIndex(l => l.id === locationId);
    if (index === -1) return 'bg-blue-100 text-blue-800 border-blue-200';
    return LOCATION_PALETTE[index % LOCATION_PALETTE.length];
  };

  const { allDates } = useMemo(() => {
    let min = new Date((conditions.startDate || DEFAULT_SEASON_DATES.startDate) + 'T00:00:00Z');
    let max = new Date((conditions.endDate || DEFAULT_SEASON_DATES.endDate) + 'T00:00:00Z');

    assignments.forEach(a => {
      const s = new Date(a.startDate + 'T00:00:00Z');
      const e = new Date(a.endDate + 'T00:00:00Z');
      if (!isNaN(s.getTime()) && s < min) min = s;
      if (!isNaN(e.getTime()) && e > max) max = e;
    });

    const dates: string[] = [];
    const current = new Date(min);
    while (current <= max && dates.length < 400) {
      dates.push(current.toISOString().split('T')[0]);
      current.setUTCDate(current.getUTCDate() + 1);
    }
    return { allDates: dates };
  }, [assignments, conditions.startDate, conditions.endDate]);

  const sortedPersonnel = useMemo(() => {
    const unitOrder: Record<string, number> = {
      'Bell-429': 0,
      'T-70': 1,
      'AT-802': 2,
      Diğer: 3,
    };
    const dutyDaysById = new Map<string, number>();
    assignments.forEach(a => {
      if (a.type !== 'GOREV') return;
      const d =
        Math.floor(
          (new Date(a.endDate + 'T00:00:00Z').getTime() -
            new Date(a.startDate + 'T00:00:00Z').getTime()) /
            86400000
        ) + 1;
      dutyDaysById.set(a.personnelId, (dutyDaysById.get(a.personnelId) || 0) + d);
    });
    const isTasra = (p: Personnel) =>
      (department === 'Bell-429' || resolvePersonnelUnit(p) === 'Bell-429') &&
      isPersonnelTasra(p);

    return [...personnel].sort((a, b) => {
      const aTitled = isBirimAmiriOrSecondary(a);
      const bTitled = isBirimAmiriOrSecondary(b);
      if (department === 'TÜMÜ' || scopeFilter === 'AMIRLIK' || personnelType === 'Pilot') {
        if (aTitled !== bTitled) return Number(bTitled) - Number(aTitled);
        const ua = unitOrder[resolvePersonnelUnit(a)] ?? 9;
        const ub = unitOrder[resolvePersonnelUnit(b)] ?? 9;
        if (ua !== ub) return ua - ub;
        if (aTitled && bTitled) {
          const fDiff = (a.workloadFactor ?? 1) - (b.workloadFactor ?? 1);
          if (Math.abs(fDiff) > 0.001) return fDiff;
        }
      }
      const aT = isTasra(a);
      const bT = isTasra(b);
      if (aT !== bT) return Number(bT) - Number(aT);
      if (aT && bT) {
        const cityDiff = getBell429TasraCityRank(a) - getBell429TasraCityRank(b);
        if (cityDiff !== 0) return cityDiff;
        const diff = (dutyDaysById.get(a.id) || 0) - (dutyDaysById.get(b.id) || 0);
        if (diff !== 0) return diff;
      }
      return a.orderNo - b.orderNo;
    });
  }, [personnel, assignments, department, scopeFilter, personnelType]);

  const displayedPersonnel = useMemo(() => {
    if (scopeFilter === 'ALL') return sortedPersonnel;
    if (scopeFilter === 'AMIRLIK') {
      return sortedPersonnel.filter(p => isBirimAmiriOrSecondary(p));
    }
    return sortedPersonnel.filter(p => resolvePersonnelUnit(p) === scopeFilter);
  }, [sortedPersonnel, scopeFilter]);

  const displayedLocations = useMemo(() => {
    if (scopeFilter === 'Bell-429' || scopeFilter === 'T-70' || scopeFilter === 'AT-802') {
      return locations.filter(loc => resolveLocationFleetUnit(loc, department) === scopeFilter);
    }
    return locations;
  }, [locations, scopeFilter, department]);

  const hasBell429StandbyInScope = useMemo(
    () => displayedLocations.some(isBell429StandbyRegion),
    [displayedLocations]
  );

  const excuseReasonMap = useMemo(() => {
    const map = new Map<string, string>();
    personnel.forEach(p => {
      getPersonExcuses(p).forEach(exc => {
        map.set(`${p.id}::${exc.date}`, exc.reason || 'Mazeret tanımlı');
      });
    });
    return map;
  }, [personnel]);

  const autoLeaveWeeksByPerson = useMemo(() => {
    const map = new Map<string, number>();
    if (conditions.autoDetectLeaveWeeks === false) return map;
    personnel.forEach(p => {
      const pUnit = resolvePersonnelUnit(p);
      if (pUnit === 'AT-802') {
        const pExcuseDates = new Set(getPersonExcuses(p).map(exc => exc.date));
        const res = detectPostFmiLeaveDates(
          p.id,
          assignments,
          locations,
          allDates,
          pExcuseDates,
          pUnit
        );
        if (res.periods.length > 0) map.set(p.id, res.periods.length);
      } else {
        const wks = detectAnkaraMesaiLeavePeriods(p.id, assignments, locations, allDates, 2);
        if (wks.length > 0) map.set(p.id, wks.length);
      }
    });
    return map;
  }, [personnel, assignments, locations, allDates, conditions.autoDetectLeaveWeeks]);

  const postFmiLeaveDatesByPerson = useMemo(() => {
    const map = new Map<string, Set<string>>();
    personnel.forEach(p => {
      const pExcuseDates = new Set(getPersonExcuses(p).map(exc => exc.date));
      const res = detectPostFmiLeaveDates(
        p.id,
        assignments,
        locations,
        allDates,
        pExcuseDates,
        resolvePersonnelUnit(p)
      );
      if (res.dateSet.size > 0) {
        map.set(p.id, res.dateSet);
      }
    });
    return map;
  }, [personnel, assignments, locations, allDates]);

  const locMap = useMemo(() => {
    const map = new Map<string, Location>();
    locations.forEach(l => map.set(l.id, l));
    return map;
  }, [locations]);

  const personById = useMemo(() => {
    const map = new Map<string, Personnel>();
    personnel.forEach(p => map.set(p.id, p));
    return map;
  }, [personnel]);

  const assignmentsByPerson = useMemo(() => {
    const map = new Map<string, RosterAssignment[]>();
    assignments.forEach(a => {
      const list = map.get(a.personnelId) || [];
      list.push(a);
      map.set(a.personnelId, list);
    });
    return map;
  }, [assignments]);

  const isPhysicallyInAnkara = (personId: string, dateStr: string): boolean => {
    const list = assignmentsByPerson.get(personId) || [];
    const occ = list.find(a => dateStr >= a.startDate && dateStr <= a.endDate);
    if (!occ) return true;
    if (occ.type === 'FMI') return false;
    const loc = occ.locationId ? locMap.get(occ.locationId) : undefined;
    return Boolean(loc && isBell429StandbyRegion(loc));
  };

  // Ankara Pair / Group tracking rows (custom pairs + secondary-role + maintenance group)
  const ankaraTrackRows = useMemo<AnkaraTrackRow[]>(() => {
    const defs: Array<{ id: string; label: string; sublabel: string; memberIds: string[] }> = [];

    (conditions.ankaraPairRules || []).forEach(rule => {
      const pA = personById.get(rule.personAId);
      const pB = personById.get(rule.personBId);
      if (!pA || !pB || pA.id === pB.id) return;
      defs.push({
        id: `pair-${rule.id}`,
        label: rule.label?.trim() || `${pA.name} / ${pB.name}`,
        sublabel: `Çift: ${pA.name} · ${pB.name}`,
        memberIds: [pA.id, pB.id],
      });
    });

    if (conditions.requireSecondaryRoleAnkaraPresence !== false) {
      const secMembers = sortedPersonnel.filter(
        p => p.role.trim() !== '' && !STANDARD_PLAIN_ROLES.has(p.role)
      );
      if (secMembers.length >= 2) {
        defs.push({
          id: 'grp-secondary',
          label: 'Özel İkincil Sorumluluk Grubu',
          sublabel: `${secMembers.length} personel · En az 1 kişi Ankara'da`,
          memberIds: secMembers.map(p => p.id),
        });
      }
    }

    if (
      personnelType === 'Uçuş Teknisyeni' &&
      conditions.requireTechMaintenanceAnkaraRotation !== false
    ) {
      const maintMembers = sortedPersonnel.filter(p => TECH_MAINTENANCE_ROLES.has(p.role));
      if (maintMembers.length >= 2) {
        defs.push({
          id: 'grp-maint',
          label: 'Bakım / Hat Bakım Grubu',
          sublabel: `${maintMembers.length} personel · En az 1 kişi Ankara'da`,
          memberIds: maintMembers.map(p => p.id),
        });
      }
    }

    return defs.map(def => {
      const statusByDate: Record<string, { ok: boolean; inAnkara: string[]; away: string[] }> = {};
      let compliantDays = 0;
      let firstViolationDate: string | null = null;

      allDates.forEach(dateStr => {
        const inAnkara: string[] = [];
        const away: string[] = [];
        def.memberIds.forEach(pid => {
          const pName = personById.get(pid)?.name || '?';
          if (isPhysicallyInAnkara(pid, dateStr)) {
            inAnkara.push(pName);
          } else {
            away.push(pName);
          }
        });
        const ok = inAnkara.length >= 1;
        if (ok) {
          compliantDays += 1;
        } else if (!firstViolationDate) {
          firstViolationDate = dateStr;
        }
        statusByDate[dateStr] = { ok, inAnkara, away };
      });

      return {
        ...def,
        compliantDays,
        totalDays: allDates.length,
        firstViolationDate,
        statusByDate,
      };
    });
  }, [conditions, sortedPersonnel, personnelType, allDates, personById, assignmentsByPerson, locMap]);

  // Weekly plan rows (Görevdekiler / İzindekiler / Mesaidekiler / Özel Sorumluluk Ankara'dakiler)
  const weeklyRows = useMemo(() => {
    const fieldLocations = displayedLocations.filter(l => !isBell429StandbyRegion(l));
    const currentUnit =
      scopeFilter === 'Bell-429' || scopeFilter === 'T-70' || scopeFilter === 'AT-802'
        ? scopeFilter
        : undefined;
    return buildWeeklyPlanRows({
      allDates,
      personnel: displayedPersonnel.map(p => ({
        id: p.id,
        orderNo: p.orderNo,
        fullName: p.name,
        role: p.role,
        unitLabel: resolvePersonnelUnit(p),
        assignments: assignmentsByPerson.get(p.id) || [],
      })),
      locations,
      fieldLocations,
      dutyStartDayOfWeek:
        typeof conditions.dutyStartDayOfWeek === 'number' ? conditions.dutyStartDayOfWeek : 4,
      secondaryRolePersonnelPool: sortedPersonnel.map(p => ({
        id: p.id,
        orderNo: p.orderNo,
        fullName: p.name,
        role: p.role,
        unitLabel: resolvePersonnelUnit(p),
        assignments: assignmentsByPerson.get(p.id) || [],
      })),
      currentUnit,
    });
  }, [allDates, displayedPersonnel, displayedLocations, sortedPersonnel, scopeFilter, assignmentsByPerson, conditions.dutyStartDayOfWeek]);

  const weeklySecondaryRoles = useMemo(() => {
    if (weeklyRows.length === 0) return [];
    return weeklyRows[0].secondaryRoleAnkaraGroups.map(g => g.role);
  }, [weeklyRows]);

  if (assignments.length === 0) return null;

  const DAYS_TO_SHOW = 14;
  const startIndex = weekOffset * 7;
  const safeStartIndex = Math.min(startIndex, Math.max(0, allDates.length - DAYS_TO_SHOW));
  const visibleDates = allDates.slice(safeStartIndex, safeStartIndex + DAYS_TO_SHOW);

  const hasNext = safeStartIndex + DAYS_TO_SHOW < allDates.length;
  const hasPrev = weekOffset > 0;

  const jumpToDate = (dateStr: string) => {
    const idx = allDates.indexOf(dateStr);
    if (idx === -1) return;
    setViewMode('daily');
    setWeekOffset(Math.floor(idx / 7));
  };

  const getStatusForPerson = (personId: string, dateStr: string) => {
    const assignment = (assignmentsByPerson.get(personId) || []).find(
      a => dateStr >= a.startDate && dateStr <= a.endDate
    );

    if (assignment) {
      const loc = assignment.locationId ? locMap.get(assignment.locationId) : undefined;
      return {
        id: assignment.id || null,
        type: assignment.type || 'GOREV',
        label: loc ? loc.name : assignment.type === 'FMI' ? 'FMI' : 'GÖREV',
        locationId: assignment.locationId,
        isSupportDuty: Boolean(assignment.isSupportDuty),
        isFixed: Boolean(assignment.isFixed),
      };
    }

    return {
      id: null,
      type: 'ANKARA' as AssignmentType,
      label: 'Ankara Mesai',
      isSupportDuty: false,
      isFixed: false,
    };
  };

  const handleCellClick = (personId: string, date: string, assignmentId: string | null) => {
    if (!isSwapMode || !onSwapAssignments) return;

    if (!selectedSwapId) {
      if (assignmentId) setSelectedSwapId(assignmentId);
    } else {
      if (selectedSwapId === assignmentId) {
        setSelectedSwapId(null);
      } else {
        onSwapAssignments(selectedSwapId, personId, date);
        setSelectedSwapId(null);
      }
    }
  };

  const handlePrint = () => {
    window.print();
  };

  const handleDownloadCSV = () => {
    const safeType = personnelType === 'Pilot' ? 'Pilot' : 'Teknisyen';
    const safeDept =
      scopeFilter === 'ALL'
        ? department === 'TÜMÜ'
          ? 'Tum_Birimler'
          : department
        : scopeFilter === 'AMIRLIK'
        ? 'Amirler'
        : scopeFilter;

    if (viewMode === 'weekly') {
      const roleHeaders = weeklySecondaryRoles.map(r => `${r} (Ankara'da)`);
      let csv =
        ['Hafta', 'Tarih Aralığı', 'Görevdekiler (Sayi)', 'Görevdekiler', 'İzindekiler (FMI Sayi)', 'İzindekiler (FMI)', 'Mesaidekiler (Ankara Sayi)', 'Mesaidekiler (Ankara)', ...roleHeaders].join(';') +
        '\n';
      weeklyRows.forEach(wk => {
        const dutyTxt = wk.onDutyEntries.map(e => e.text).join(' | ');
        const leaveTxt = wk.onLeaveEntries.map(e => e.text).join(' | ');
        const officeTxt = [
          ...wk.fullWeekAvailable.map(e => e.text),
          ...wk.partialWeekAvailable.map(e => e.text.replace(/^•\s*/, '')),
        ].join(' | ');
        const roleCols = weeklySecondaryRoles.map(roleName => {
          const grp = wk.secondaryRoleAnkaraGroups.find(g => g.role === roleName);
          if (!grp || grp.members.length === 0) return '"YOK (Eksik)"';
          return `"${grp.members.map(m => m.text).join(' | ').replace(/"/g, '""')}"`;
        });
        csv +=
          [
            `"${wk.title}"`,
            `"${wk.dotRangeText}"`,
            wk.onDutyCount,
            `"${dutyTxt.replace(/"/g, '""')}"`,
            wk.onLeaveCount,
            `"${leaveTxt.replace(/"/g, '""')}"`,
            wk.atOfficeCount,
            `"${officeTxt.replace(/"/g, '""')}"`,
            ...roleCols,
          ].join(';') + '\n';
      });
      const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
      const link = document.createElement('a');
      const url = URL.createObjectURL(blob);
      link.setAttribute('href', url);
      link.setAttribute('download', `haftalik_plan_${safeDept}_${safeType}.csv`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      return;
    }

    let csvContent = 'Sıra No;Birim;Personel Adı;Görevi;' + allDates.join(';') + '\n';
    displayedPersonnel.forEach(p => {
      let row = `"${p.orderNo}";"${resolvePersonnelUnit(p)}";"${p.name}";"${p.role}"`;
      allDates.forEach(date => {
        const status = getStatusForPerson(p.id, date);
        const excuseReason = excuseReasonMap.get(`${p.id}::${date}`);
        const isPostFmiLeave =
          status.type === 'ANKARA' &&
          !excuseReason &&
          Boolean(postFmiLeaveDatesByPerson.get(p.id)?.has(date));
        const label = excuseReason
          ? `Mazeret (${excuseReason})`
          : isPostFmiLeave
          ? 'Tahmini Yıllık İzin (FMİ Sonrası)'
          : `${status.label}${status.isFixed ? ' (Sabit)' : ''}`;
        row += `;"${label}"`;
      });
      csvContent += row + '\n';
    });

    const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    const url = URL.createObjectURL(blob);
    link.setAttribute('href', url);
    link.setAttribute('download', `gorev_takvimi_${safeDept}_${safeType}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const renderBottomScopeTabs = () => {
    const scopeTabs: Array<{
      id: ScheduleScopeFilter;
      label: string;
      count: number;
      activeClass: string;
      idleClass: string;
      isAmir?: boolean;
    }> = [
      {
        id: 'ALL',
        label: 'Tümü',
        count: personnel.length,
        activeClass: 'bg-slate-900 text-white border-slate-900 shadow-sm',
        idleClass: 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100',
      },
      ...activeFleetUnits.map(unit => ({
        id: unit as ScheduleScopeFilter,
        label: unit,
        count: unitCounts[unit],
        activeClass:
          unit === 'Bell-429'
            ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
            : unit === 'T-70'
            ? 'bg-amber-600 text-white border-amber-600 shadow-sm'
            : 'bg-indigo-600 text-white border-indigo-600 shadow-sm',
        idleClass:
          unit === 'Bell-429'
            ? 'bg-white text-emerald-800 border-emerald-200 hover:bg-emerald-50'
            : unit === 'T-70'
            ? 'bg-white text-amber-800 border-amber-200 hover:bg-amber-50'
            : 'bg-white text-indigo-800 border-indigo-200 hover:bg-indigo-50',
      })),
    ];

    if (amirlikPersonnelCount > 0) {
      scopeTabs.push({
        id: 'AMIRLIK',
        label: 'Amirler',
        count: amirlikPersonnelCount,
        activeClass: 'bg-teal-700 text-white border-teal-700 shadow-sm',
        idleClass: 'bg-white text-teal-800 border-teal-200 hover:bg-teal-50',
        isAmir: true,
      });
    }

    return (
      <div className="bg-slate-100/90 border-t border-slate-200 px-3 py-2 flex flex-wrap items-center justify-between gap-2 no-print">
        <div className="flex flex-wrap items-center gap-1.5">
          {scopeTabs.map(tab => {
            const active = scopeFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setScopeFilter(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap ${
                  active ? tab.activeClass : tab.idleClass
                }`}
              >
                {tab.isAmir && <Building2 className="w-3.5 h-3.5 shrink-0" />}
                <span>{tab.label}</span>
                <span
                  className={`font-mono tabular-nums text-[10.5px] px-1.5 py-0.2 rounded ${
                    active ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>
        <div className="text-[11px] font-medium text-slate-500">
          Gösterilen:{' '}
          <strong className="text-slate-800 font-mono tabular-nums">
            {displayedPersonnel.length}
          </strong>{' '}
          personel
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-4 print:space-y-0">
      <style>{`
        @media print {
          body * { visibility: hidden; }
          #schedule-container, #schedule-container * { visibility: visible; }
          #schedule-container { position: absolute; left: 0; top: 0; width: 100%; }
          .no-print { display: none !important; }
          .print-full-width { overflow: visible !important; width: 100% !important; }
        }
      `}</style>

      {/* Toolbar */}
      <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-3 bg-white p-4 rounded-xl border border-slate-200 no-print">
        <div className="flex flex-col sm:flex-row sm:items-center gap-3">
          <div>
            <h3 className="font-semibold text-slate-900 flex items-center gap-2 text-sm">
              <Calendar className="w-4 h-4 text-indigo-600" />
              Personel Görev Takvimi
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {scopeFilter === 'ALL' ? department : scopeFilter === 'AMIRLIK' ? 'Amirler' : scopeFilter} · {personnelType} · {displayedLocations.length} Bölge · {weeklyRows.length} Hafta
            </p>
            {(department === 'Bell-429' || department === 'TÜMÜ') &&
              (effectiveBell429Mode || conditions.bell429PilotConditionMode) === 'KOSUL_2' && (
                <div className="mt-1.5 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-amber-100 border border-amber-300 text-amber-950 text-[11px] font-bold">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                  Bell-429 Koşul 2&apos;ye göre hazırlanmıştır
                </div>
              )}
          </div>

          {/* View Mode Toggle */}
          <div className="flex items-center bg-slate-100 p-1 rounded-lg border border-slate-200">
            <button
              type="button"
              onClick={() => setViewMode('daily')}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                viewMode === 'daily'
                  ? 'bg-white text-indigo-700 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Table2 className="w-3.5 h-3.5" />
              Günlük Takvim
            </button>
            <button
              type="button"
              onClick={() => setViewMode('weekly')}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                viewMode === 'weekly'
                  ? 'bg-white text-indigo-700 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ListChecks className="w-3.5 h-3.5" />
              Haftalık Özet ({weeklyRows.length}H)
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onOpenLeaveModal && (
            <button
              type="button"
              onClick={onOpenLeaveModal}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors border bg-indigo-50 text-indigo-800 border-indigo-200 hover:bg-indigo-100 whitespace-nowrap shrink-0"
            >
              <CalendarCheck2 className="w-3.5 h-3.5" />
              Yıllık İzin Listesi
            </button>
          )}
          {(onApplySwapPlan || onSwapAssignments) && (
            <button
              type="button"
              onClick={() => {
                setIsSwapMode(false);
                setSelectedSwapId(null);
                setIsSwapModalOpen(true);
              }}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors border bg-amber-50 text-amber-900 border-amber-300 hover:bg-amber-100 whitespace-nowrap shrink-0"
            >
              <ArrowLeftRight className="w-3.5 h-3.5" />
              Görev Değiştir
            </button>
          )}

          <button
            type="button"
            onClick={handleDownloadCSV}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            {viewMode === 'weekly' ? 'Haftalık CSV' : 'Excel / CSV'}
          </button>
          <button
            type="button"
            onClick={handlePrint}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Printer className="w-3.5 h-3.5" />
            Yazdır
          </button>

          {viewMode === 'daily' && (
            <div className="flex items-center gap-1 bg-slate-50 p-1 rounded-lg border border-slate-200">
              <button
                type="button"
                onClick={() => setWeekOffset(prev => Math.max(0, prev - 1))}
                disabled={!hasPrev}
                className="p-1 rounded hover:bg-white disabled:opacity-30 disabled:cursor-not-allowed text-slate-600"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="text-xs font-mono tabular-nums font-medium text-slate-700 px-2 whitespace-nowrap">
                {visibleDates.length > 0
                  ? `${new Date(visibleDates[0]).toLocaleDateString('tr-TR', {
                      day: 'numeric',
                      month: 'short',
                    })} - ${new Date(visibleDates[visibleDates.length - 1]).toLocaleDateString('tr-TR', {
                      day: 'numeric',
                      month: 'short',
                    })}`
                  : 'Tarih Yok'}
              </span>
              <button
                type="button"
                onClick={() => setWeekOffset(prev => prev + 1)}
                disabled={!hasNext}
                className="p-1 rounded hover:bg-white disabled:opacity-30 disabled:cursor-not-allowed text-slate-600"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Ankara Pair / Group Compliance Strip */}
      {ankaraTrackRows.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 bg-white px-4 py-2.5 rounded-xl border border-slate-200 no-print">
          <span className="text-xs font-semibold text-slate-700 flex items-center gap-1.5 mr-1">
            <ShieldCheck className="w-4 h-4 text-emerald-600" />
            Ankara Eşlik / Çift Takibi:
          </span>
          {ankaraTrackRows.map(tr => {
            const allOk = tr.compliantDays === tr.totalDays;
            return (
              <button
                key={tr.id}
                type="button"
                onClick={() => tr.firstViolationDate && jumpToDate(tr.firstViolationDate)}
                title={
                  allOk
                    ? `${tr.sublabel} — Tüm günlerde uygun`
                    : `${tr.sublabel} — İlk eksiklik: ${tr.firstViolationDate} (gitmek için tıklayın)`
                }
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-medium transition-colors ${
                  allOk
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : 'bg-red-50 text-red-800 border-red-200 hover:bg-red-100 cursor-pointer'
                }`}
              >
                {allOk ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                ) : (
                  <AlertTriangle className="w-3.5 h-3.5 text-red-600 shrink-0" />
                )}
                <span>{tr.label}</span>
                <span className="font-mono tabular-nums text-[11px] font-bold">
                  {tr.compliantDays}/{tr.totalDays}G
                </span>
              </button>
            );
          })}
        </div>
      )}

      {viewMode === 'daily' ? (
        <>
          {/* Location Legend */}
          <div className="flex flex-wrap items-center gap-3 px-1 text-xs text-slate-600 no-print">
            {displayedLocations.map(loc => (
              <div key={loc.id} className="flex items-center gap-1.5">
                <span
                  className={`inline-block w-3 h-3 rounded-sm border ${getLocationStyle(loc.id)}`}
                />
                <span className="font-medium">{loc.name}</span>
              </div>
            ))}
            <span className="text-slate-300">|</span>
            {hasSupportDuties && (scopeFilter === 'ALL' || scopeFilter === 'Bell-429' || scopeFilter === 'AMIRLIK') && (
              <div className="flex items-center gap-1.5">
                <span className="inline-block w-3 h-3 rounded-sm border bg-cyan-100 border-cyan-500" />
                <span className="font-medium text-cyan-800">Bell-429 Dış Görev Destekleme</span>
              </div>
            )}
            <div className="flex items-center gap-1.5">
              <span className="inline-block w-3 h-3 rounded-sm border bg-purple-200 border-purple-300" />
              <span>FMI Dinlenme</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="inline-block w-3 h-3 rounded-sm border bg-emerald-100 border-emerald-400" />
              <span className="font-medium text-emerald-800">Tahmini Yıllık İzin (FMİ Sonrası)</span>
            </div>
            <div className="flex items-center gap-1.5">
              <Pin className="w-3 h-3 text-sky-600" />
              <span>Sabit Atama</span>
            </div>
            {hasBell429StandbyInScope && (
              <span className="text-[11px] text-amber-700 font-medium">
                (AB1/AB2: Bell-429 Ankara Bekleme)
              </span>
            )}
          </div>

          {isSwapMode && (
            <div className="bg-amber-50 text-amber-800 p-2.5 text-xs text-center rounded-lg border border-amber-200 no-print">
              {!selectedSwapId
                ? 'Değiştirmek istediğiniz İLK göreve tıklayın.'
                : 'Şimdi yer değiştireceği İKİNCİ göreve (veya boş alana) tıklayın.'}
            </div>
          )}

          <div
            id="schedule-container"
            className="relative bg-white rounded-xl border border-slate-200 overflow-hidden print:border-0"
          >
            {(department === 'AT-802' ||
              scopeFilter === 'AT-802' ||
              displayedPersonnel.some(p => resolvePersonnelUnit(p) === 'AT-802')) && (
              <div
                aria-hidden="true"
                className="pointer-events-none select-none absolute inset-0 z-10 flex items-center justify-center overflow-hidden"
              >
                <span className="-rotate-12 text-center text-sm sm:text-base font-bold tracking-wide text-emerald-800/15 px-8 max-w-2xl leading-snug">
                  AT802 personellerinin Ankara mesaideki alanları tahmini izne dönüştürülebilir sayı olarak değerlendirilebilir.
                </span>
              </div>
            )}
            <div className="relative overflow-auto max-h-[580px] print-full-width">
              <table className="w-full text-sm border-collapse">
                <thead className="sticky top-0 z-20">
                  <tr>
                    <th className="p-3 bg-slate-50 border-b border-slate-200 text-left font-semibold text-slate-700 min-w-[220px] sticky left-0 top-0 z-30 border-r">
                      Personel
                    </th>
                    {visibleDates.map(date => {
                      const d = new Date(date + 'T00:00:00Z');
                      const isWeekend = d.getUTCDay() === 0 || d.getUTCDay() === 6;
                      return (
                        <th
                          key={date}
                          className={`p-2 border-b border-slate-200 text-center min-w-[46px] border-r last:border-r-0 ${
                            isWeekend ? 'bg-slate-100/70' : 'bg-slate-50'
                          }`}
                        >
                          <div
                            className={`font-mono tabular-nums font-medium text-xs ${
                              isWeekend ? 'text-red-500' : 'text-slate-800'
                            }`}
                          >
                            {d.toLocaleDateString('tr-TR', { day: 'numeric', timeZone: 'UTC' })}
                          </div>
                          <div className="text-[10px] text-slate-400 font-normal">
                            {d
                              .toLocaleDateString('tr-TR', { weekday: 'short', timeZone: 'UTC' })
                              .slice(0, 3)}
                          </div>
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody>
                  {displayedPersonnel.map(p => {
                    const leaveCount = autoLeaveWeeksByPerson.get(p.id) || 0;
                    return (
                    <tr key={p.id} className="border-b border-slate-100 last:border-0 hover:bg-slate-50/50">
                      <td className="p-2.5 border-r border-slate-200 bg-white sticky left-0 z-10">
                        <div className="flex items-baseline gap-2">
                          <span className="text-xs font-mono tabular-nums text-slate-400">
                            {String(p.orderNo).padStart(2, '0')}
                          </span>
                          <span className="text-xs font-semibold text-slate-900 truncate">{p.name}</span>
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5 pl-6 flex items-center gap-1 flex-wrap">
                          {department === 'TÜMÜ' && (
                            <span
                              className={`text-[9px] font-semibold px-1.5 py-0.5 rounded border ${
                                resolvePersonnelUnit(p) === 'Bell-429'
                                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                  : resolvePersonnelUnit(p) === 'T-70'
                                  ? 'bg-amber-50 text-amber-800 border-amber-200'
                                  : 'bg-indigo-50 text-indigo-800 border-indigo-200'
                              }`}
                            >
                              {resolvePersonnelUnit(p)}
                            </span>
                          )}
                          <span
                            className={
                              ROLE_COLORS[p.role]
                                ? ROLE_COLORS[p.role].split(' ').find(c => c.startsWith('text-')) ||
                                  'text-slate-500'
                                : 'text-slate-500'
                            }
                          >
                            {p.role}
                          </span>
                          <span className="text-slate-300">·</span>
                          <span className="font-mono tabular-nums">{p.workloadFactor}</span>
                          {p.amirlik && (
                            <span
                              className={`text-[9px] font-semibold px-1.5 py-0.5 rounded border ${
                                AMIRLIK_COLORS[p.amirlik] || 'bg-slate-100 text-slate-600 border-slate-200'
                              }`}
                            >
                              {p.amirlik.replace(' Amirliği', '')}
                            </span>
                          )}
                          {leaveCount > 0 && (
                            <span
                              title={`Görev, bekleme ve FMİ dışında tespit edilen ${leaveCount} kesintisiz Ankara mesai (izin kullanılabilir) aralığı`}
                              className="text-[9px] font-semibold px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200"
                            >
                              İzin: {leaveCount}P
                            </span>
                          )}
                          {typeof p.targetDutyDays === 'number' && (
                            <span className="text-indigo-600 font-mono">
                              (Hedef:{p.targetDutyDays}G)
                            </span>
                          )}
                        </div>
                      </td>
                      {visibleDates.map(date => {
                        const status = getStatusForPerson(p.id, date);
                        const d = new Date(date + 'T00:00:00Z');
                        const isWeekend = d.getUTCDay() === 0 || d.getUTCDay() === 6;
                        const excuseReason = excuseReasonMap.get(`${p.id}::${date}`);
                        const isPostFmiLeave =
                          status.type === 'ANKARA' &&
                          !excuseReason &&
                          Boolean(postFmiLeaveDatesByPerson.get(p.id)?.has(date));

                        let styleClass = '';
                        let cellContent = '';

                        switch (status.type) {
                          case 'GOREV': {
                            const lowerLbl = status.label.toLocaleLowerCase('tr');
                            if (status.isSupportDuty) {
                              styleClass =
                                'bg-cyan-100 text-cyan-900 border-cyan-500 ring-1 ring-cyan-300/60 font-bold';
                              cellContent = `${getShortLocationCode(status.label)}*`;
                            } else {
                              styleClass = getLocationStyle(status.locationId);
                              if (lowerLbl.includes('ankara') && lowerLbl.includes('1')) {
                                cellContent = 'AB1';
                              } else if (lowerLbl.includes('ankara') && lowerLbl.includes('2')) {
                                cellContent = 'AB2';
                              } else {
                                cellContent = getShortLocationCode(status.label);
                              }
                            }
                            if (status.isFixed) {
                              styleClass += ' ring-2 ring-sky-500/80';
                            }
                            break;
                          }
                          case 'FMI':
                            styleClass = 'bg-purple-200 text-purple-900 border-purple-300 font-bold';
                            cellContent = 'FMI';
                            break;
                          case 'ANKARA':
                          default:
                            if (excuseReason) {
                              styleClass = 'bg-red-50 text-red-700 border-red-300 font-bold';
                              cellContent = 'MAZ';
                            } else if (isPostFmiLeave) {
                              styleClass =
                                'bg-emerald-100 text-emerald-900 border-emerald-400 font-bold';
                              cellContent = 'İZİN';
                            } else {
                              styleClass = isWeekend
                                ? 'bg-slate-100 text-slate-300'
                                : 'bg-white text-slate-300';
                              cellContent = 'ANK';
                            }
                            break;
                        }

                        const isSelected = selectedSwapId && status.id === selectedSwapId;
                        const canClick = isSwapMode;
                        const baseLabel = isPostFmiLeave
                          ? 'Tahmini Yıllık İzin (FMİ Sonrası)'
                          : status.label;

                        return (
                          <td
                            key={`${p.id}-${date}`}
                            className={`p-0.5 border-r border-slate-100 last:border-r-0 align-middle text-center h-11 ${
                              isWeekend && status.type === 'ANKARA' && !isPostFmiLeave
                                ? 'bg-slate-50/30'
                                : ''
                            }`}
                            onClick={() => handleCellClick(p.id, date, status.id)}
                          >
                            <div
                              title={`${baseLabel}${
                                excuseReason ? ` · MAZERET: ${excuseReason}` : ''
                              }${
                                status.isFixed ? ' (Sabit Atama)' : ''
                              }${
                                status.isSupportDuty ? ' (Bell-429 Dış Görev Destekleme)' : ''
                              } (${date})`}
                              className={`relative h-full w-full flex items-center justify-center text-[10px] font-mono font-semibold rounded border transition-all ${styleClass} ${
                                status.type === 'ANKARA' && !excuseReason && !isPostFmiLeave
                                  ? 'border-transparent font-normal'
                                  : ''
                              } ${canClick ? 'cursor-pointer hover:opacity-80' : ''} ${
                                isSelected ? 'ring-2 ring-indigo-600 ring-offset-1 z-10' : ''
                              } ${excuseReason ? 'ring-1 ring-red-400' : ''}`}
                            >
                              {status.isFixed && (
                                <Pin className="w-2.5 h-2.5 text-sky-700 absolute top-0.5 right-0.5" />
                              )}
                              {excuseReason && (
                                <CalendarX className="w-2.5 h-2.5 text-red-600 absolute top-0.5 left-0.5" />
                              )}
                              {status.type === 'ANKARA' && !excuseReason && !isPostFmiLeave
                                ? '·'
                                : cellContent}
                            </div>
                          </td>
                        );
                      })}
                    </tr>
                  );})}
                </tbody>

                {/* Aligned Ankara Pair / Group Daily Tracking Rows */}
                {ankaraTrackRows.length > 0 && (
                  <tfoot className="border-t-2 border-slate-300">
                    {ankaraTrackRows.map(tr => (
                      <tr key={tr.id} className="bg-slate-50/90 border-b border-slate-200 last:border-0">
                        <td className="p-2.5 border-r border-slate-200 bg-slate-50 sticky left-0 z-10">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-slate-800 truncate flex items-center gap-1.5">
                              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                              {tr.label}
                            </span>
                            <span
                              className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded shrink-0 ${
                                tr.compliantDays === tr.totalDays
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : 'bg-red-100 text-red-800'
                              }`}
                            >
                              {tr.compliantDays}/{tr.totalDays}
                            </span>
                          </div>
                          <div className="text-[10px] text-slate-500 mt-0.5 truncate pl-5">
                            {tr.sublabel}
                          </div>
                        </td>
                        {visibleDates.map(date => {
                          const cell = tr.statusByDate[date];
                          const ok = Boolean(cell?.ok);
                          const tip = ok
                            ? `${date} · Ankara'da: ${cell.inAnkara.join(', ')}${
                                cell.away.length > 0 ? ` | Dışarıda/FMI: ${cell.away.join(', ')}` : ''
                              }`
                            : `${date} · EKSİK! Kimse Ankara'da değil (${cell?.away.join(', ')})`;
                          return (
                            <td
                              key={`${tr.id}-${date}`}
                              className="p-1 border-r border-slate-100 last:border-r-0 text-center"
                            >
                              <div
                                title={tip}
                                className={`h-7 w-full rounded flex items-center justify-center text-[11px] font-bold border ${
                                  ok
                                    ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                                    : 'bg-red-100 text-red-700 border-red-300'
                                }`}
                              >
                                {ok ? '✓' : '✗'}
                              </div>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tfoot>
                )}
              </table>
            </div>
            {(department === 'AT-802' ||
              scopeFilter === 'AT-802' ||
              displayedPersonnel.some(p => resolvePersonnelUnit(p) === 'AT-802')) && (
              <div className="px-4 py-2.5 bg-emerald-50 border-t border-emerald-200 text-xs font-medium text-emerald-900 italic">
                <strong>Not:</strong> AT802 personellerinin Ankara mesaideki alanları tahmini izne dönüştürülebilir sayı olarak değerlendirilebilir.
              </div>
            )}
            {renderBottomScopeTabs()}
          </div>
        </>
      ) : (
        /* Weekly Summary Table: Görevdekiler / İzindekiler (FMI) / Mesaidekiler (Ankara) + per-secondary-role Ankara columns */
        <div
          id="schedule-container"
          className="bg-white rounded-xl border border-slate-200 overflow-hidden print:border-0"
        >
          <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-slate-800">
              {weeklyRows.length} Haftalık Plan Özeti — Görevdekiler · İzindekiler (FMI) · Mesaidekiler (Ankara)
              {weeklySecondaryRoles.length > 0 && ' · Özel Sorumluluk (Ankara)'}
            </span>
            <span className="text-slate-500">
              Perşembe başlangıçlı haftalık dağılım
            </span>
          </div>
          <div className="overflow-x-auto max-h-[650px] print-full-width">
            <table className="w-full text-xs border-collapse">
              <thead className="sticky top-0 z-20">
                <tr>
                  <th className="py-2.5 px-3 border border-slate-300 bg-slate-200 text-slate-900 font-bold text-center min-w-[165px] sticky left-0 z-30">
                    Hafta &amp; Tarih
                  </th>
                  <th className="py-2.5 px-3 border border-slate-300 bg-indigo-100 text-indigo-950 font-bold text-left min-w-[260px]">
                    Görevdekiler (Bölge &amp; İsim)
                  </th>
                  <th className="py-2.5 px-3 border border-slate-300 bg-purple-100 text-purple-950 font-bold text-left min-w-[220px]">
                    İzindekiler (FMI)
                  </th>
                  <th className="py-2.5 px-3 border border-slate-300 bg-emerald-100 text-emerald-950 font-bold text-left min-w-[250px]">
                    Mesaidekiler (Ankara)
                  </th>
                  {weeklySecondaryRoles.map(roleName => (
                    <th
                      key={`wk-role-h-${roleName}`}
                      className="py-2.5 px-3 border border-slate-300 bg-teal-100 text-teal-950 font-bold text-center min-w-[190px]"
                    >
                      <div>{roleName}</div>
                      <div className="text-[10px] font-semibold opacity-80">Ankara&apos;da Olanlar</div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {weeklyRows.map((wk, idx) => (
                  <tr key={wk.weekKey} className={idx % 2 === 1 ? 'bg-slate-50/70' : 'bg-white'}>
                    <td className="py-2.5 px-3 border border-slate-200 text-center align-top sticky left-0 z-10 bg-slate-100">
                      <div className="font-bold text-slate-900">{wk.title}</div>
                      <div className="text-[11px] font-mono tabular-nums text-slate-700 mt-0.5">
                        {wk.dotRangeText}
                      </div>
                      <div className="text-[10px] text-slate-500 mt-0.5">{wk.weekdaySpanText}</div>
                    </td>

                    <td className="py-2 px-3 border border-slate-200 align-top">
                      <div className="flex items-center justify-between mb-1.5">
                        <span className="text-[10px] font-bold uppercase tracking-wide text-indigo-700">
                          {wk.onDutyCount} kişi görevde
                        </span>
                      </div>
                      {wk.onDutyEntries.length === 0 ? (
                        <div className="text-slate-400 italic">—</div>
                      ) : (
                        <div className="space-y-1">
                          {wk.onDutyEntries.map((e, eIdx) => (
                            <div key={`${wk.weekKey}-d-${eIdx}`} className="leading-snug text-slate-800">
                              <span className="font-semibold">{e.fullName}</span>
                              <span className="text-slate-500"> · {e.locationName}</span>
                              {e.isFixed && (
                                <span className="ml-1 text-[10px] font-semibold text-sky-700">
                                  [Sabit]
                                </span>
                              )}
                              {e.isSupportDuty && (
                                <span className="ml-1 text-[10px] font-semibold text-cyan-700">
                                  [Destek]
                                </span>
                              )}
                              {e.daysCount < wk.daysCount && (
                                <span className="ml-1 text-[10px] font-mono text-slate-500">
                                  ({e.rangeText})
                                </span>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </td>

                    <td className="py-2 px-3 border border-slate-200 align-top bg-purple-50/40">
                      <div className="flex items-center justify-between mb-1.5">
                        <span className="text-[10px] font-bold uppercase tracking-wide text-purple-700">
                          {wk.onLeaveCount} kişi FMI
                        </span>
                      </div>
                      {wk.onLeaveEntries.length === 0 ? (
                        <div className="text-slate-400 italic">—</div>
                      ) : (
                        <div className="space-y-1">
                          {wk.onLeaveEntries.map((lv, lIdx) => (
                            <div key={`${wk.weekKey}-l-${lIdx}`} className="leading-snug text-purple-950">
                              <span className="font-semibold">{lv.fullName}</span>
                              {lv.secondaryRole && (
                                <span className="ml-1 text-[10px] text-purple-700">
                                  ({lv.secondaryRole})
                                </span>
                              )}
                              <div className="text-[10.5px] font-mono text-purple-700/90">
                                {lv.rangeText} · {lv.daysCount}G
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </td>

                    <td className="py-2 px-3 border border-slate-200 align-top bg-emerald-50/40">
                      <div className="flex items-center justify-between mb-1.5">
                        <span className="text-[10px] font-bold uppercase tracking-wide text-emerald-700">
                          {wk.atOfficeCount} kişi mesaide
                        </span>
                      </div>
                      {wk.fullWeekAvailable.length === 0 && wk.partialWeekAvailable.length === 0 ? (
                        <div className="text-slate-400 italic">Müsait personel yok</div>
                      ) : (
                        <div className="space-y-1">
                          {wk.fullWeekAvailable.map((av, aIdx) => (
                            <div key={`${wk.weekKey}-a-${aIdx}`} className="text-emerald-950 leading-snug">
                              <span className="font-semibold">{av.fullName}</span>
                              {av.secondaryRole && (
                                <span className="ml-1 text-[10.5px] text-emerald-700 font-medium">
                                  ({av.secondaryRole})
                                </span>
                              )}
                            </div>
                          ))}
                          {wk.partialWeekAvailable.length > 0 && (
                            <div className={wk.fullWeekAvailable.length > 0 ? 'pt-1 mt-1 border-t border-emerald-200 space-y-0.5' : 'space-y-0.5'}>
                              {wk.partialWeekAvailable.map((av, pIdx) => (
                                <div key={`${wk.weekKey}-pa-${pIdx}`} className="text-[11px] text-emerald-900/90 leading-snug">
                                  • {av.fullName}
                                  {av.secondaryRole && ` (${av.secondaryRole})`}
                                  {av.rangeText && (
                                    <span className="text-slate-600 ml-1">
                                      [{av.rangeText}{av.hasFmiInWeek ? ' · FMI dışı' : ''}]
                                    </span>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </td>

                    {weeklySecondaryRoles.map(roleName => {
                      const grp = wk.secondaryRoleAnkaraGroups.find(g => g.role === roleName);
                      const hasGap = !grp || grp.missingDaysCount > 0;
                      return (
                        <td
                          key={`${wk.weekKey}-role-${roleName}`}
                          className={`py-2 px-3 border border-slate-200 align-top ${
                            !grp || grp.members.length === 0
                              ? 'bg-red-50/70'
                              : hasGap
                              ? 'bg-amber-50/60'
                              : 'bg-teal-50/40'
                          }`}
                        >
                          {!grp || grp.members.length === 0 ? (
                            <div className="text-center text-red-700 font-semibold text-[11px] py-1">
                              Ankara&apos;da Yok!
                            </div>
                          ) : (
                            <div className="space-y-1">
                              <div className="flex items-center justify-between text-[10px] font-bold">
                                <span className={hasGap ? 'text-amber-800' : 'text-teal-700'}>
                                  {grp.presentCount}/{grp.totalInRole} kişi
                                </span>
                                {hasGap && (
                                  <span className="text-red-600 font-mono">
                                    {grp.missingDaysCount}G eksik
                                  </span>
                                )}
                              </div>
                              {grp.members.map((m, mIdx) => (
                                <div
                                  key={`${wk.weekKey}-role-${roleName}-${mIdx}`}
                                  className={`leading-snug ${
                                    m.isB60Support
                                      ? 'bg-amber-200/90 text-amber-950 px-1.5 py-0.5 rounded border border-amber-300'
                                      : 'text-teal-950'
                                  }`}
                                >
                                  <span className="font-semibold">{m.displayName || m.fullName}</span>
                                  {!m.isFullWeek && (
                                    <span className="ml-1 text-[10.5px] font-mono text-slate-700">
                                      [{m.rangeText}]
                                    </span>
                                  )}
                                  {m.hasStandby && (
                                    <span className="ml-1 text-[10px] font-semibold text-amber-700">
                                      (AB)
                                    </span>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {renderBottomScopeTabs()}
        </div>
      )}

      <DutySwapModal
        isOpen={isSwapModalOpen}
        onClose={() => setIsSwapModalOpen(false)}
        personnel={personnel}
        locations={locations}
        assignments={assignments}
        conditions={conditions}
        onConfirmSwap={payload => {
          if (onApplySwapPlan) {
            onApplySwapPlan(payload);
          } else if (onSwapAssignments && payload.sourceAssignmentId) {
            onSwapAssignments(
              payload.sourceAssignmentId,
              payload.targetPersonId,
              payload.targetStart
            );
          }
        }}
      />
    </div>
  );
};

export default ScheduleView;