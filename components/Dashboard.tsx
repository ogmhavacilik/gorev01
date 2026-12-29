import React, { useState, useMemo } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
} from 'recharts';
import {
  RosterAssignment,
  Personnel,
  FMIPostponement,
  DepartmentType,
  FleetDepartment,
  PersonnelType,
  Location,
  PlanningConditions,
} from '../types';
import {
  FileText,
  Clock,
  MapPin,
  Calendar,
  User,
  FileSpreadsheet,
  Table2,
  BarChart3,
  ListChecks,
  Layers,
  Globe,
  Grid3X3,
  Building2,
  ShieldCheck,
  CalendarCheck2,
} from 'lucide-react';
import {
  STANDARD_PLAIN_ROLES,
  TECH_MAINTENANCE_ROLES,
  WEEKDAY_OPTIONS,
  getBell429TasraCityRank,
  getPersonExcuses,
  getRegionsForDepartment,
  getShortLocationCode,
  isBell429StandbyRegion,
  isBell429TasraPerson,
  resolveLocationFleetUnit,
  resolvePersonnelUnit,
  DEFAULT_SEASON_DATES,
} from '../constants/planningConfig';
import {
  downloadStatisticsReportExcel,
  ExcelPersonStat,
  ExportStatisticsParams,
} from '../utils/excelStatisticsExport';
import { downloadStatisticsReportHtml } from '../utils/htmlReportExport';
import { detectPostFmiLeaveDates } from '../utils/rosterAnalytics';
import { buildWeeklyPlanRows, WeeklyPlanRowData } from '../utils/weeklyPlanBuilder';
import AmirlikAndRulesPanel from './AmirlikAndRulesPanel';

interface DashboardProps {
  department: DepartmentType;
  personnelType: PersonnelType;
  locations: Location[];
  conditions: PlanningConditions;
  assignments: RosterAssignment[];
  personnel: Personnel[];
  fmiPostponements?: FMIPostponement[];
  effectiveBell429Mode?: 'KOSUL_1' | 'KOSUL_2';
  onOpenLeaveModal?: () => void;
}

type ReportTab = 'ALL' | 'SHEET1' | 'SHEET2' | 'SHEET3' | 'SHEET4' | 'SHEET5' | 'AMIRLIK' | 'RULES';
type UnitLabel = FleetDepartment | 'Diğer';

const UNIT_DISPLAY_ORDER: UnitLabel[] = ['Bell-429', 'AT-802', 'T-70', 'Diğer'];
const getUnitRank = (u: UnitLabel): number => {
  const idx = UNIT_DISPLAY_ORDER.indexOf(u);
  return idx >= 0 ? idx : 99;
};
const UNIT_UI_STYLES: Record<UnitLabel, { cell: string; badge: string; head: string }> = {
  'AT-802': {
    cell: 'bg-indigo-100/90 text-indigo-950 border-indigo-300',
    badge: 'bg-indigo-50 text-indigo-800 border-indigo-200',
    head: 'bg-indigo-950 text-white border-indigo-900',
  },
  'T-70': {
    cell: 'bg-amber-100/90 text-amber-950 border-amber-300',
    badge: 'bg-amber-50 text-amber-900 border-amber-200',
    head: 'bg-amber-900 text-white border-amber-800',
  },
  'Bell-429': {
    cell: 'bg-emerald-100/90 text-emerald-950 border-emerald-300',
    badge: 'bg-emerald-50 text-emerald-900 border-emerald-200',
    head: 'bg-emerald-900 text-white border-emerald-800',
  },
  Diğer: {
    cell: 'bg-slate-200 text-slate-900 border-slate-300',
    badge: 'bg-slate-100 text-slate-800 border-slate-200',
    head: 'bg-slate-800 text-white border-slate-700',
  },
};

const colIndexToLetter = (idx: number): string => {
  let n = idx + 1;
  let result = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    result = String.fromCharCode(65 + rem) + result;
    n = Math.floor((n - 1) / 26);
  }
  return result;
};

const Dashboard: React.FC<DashboardProps> = ({
  department,
  personnelType,
  locations,
  conditions,
  assignments,
  personnel,
  fmiPostponements = [],
  effectiveBell429Mode,
  onOpenLeaveModal,
}) => {
  const [selectedPersonnelId, setSelectedPersonnelId] = useState<string | null>(null);
  const [activeReportTab, setActiveReportTab] = useState<ReportTab>('ALL');
  const [sheet2FilterMode, setSheet2FilterMode] = useState<'ALL' | 'SELECTED'>('ALL');
  const [isExporting, setIsExporting] = useState(false);

  const isAllUnits = department === 'TÜMÜ';
  const deptDisplayLabel = isAllUnits ? 'Tüm Birimler' : department;
  const hasBell429Context =
    department === 'Bell-429' || department === 'TÜMÜ';
  const ankaraLabel = 'Ankara Mesai';
  const standbyBarLabel = 'Ankara 1/2 Bekleme';
  const supportBarLabel = 'Bell-429 Dış Görev Destekleme';

  const getDaysDiff = (start: string, end: string) => {
    const s = new Date(start + 'T00:00:00Z');
    const e = new Date(end + 'T00:00:00Z');
    const diffTime = Math.abs(e.getTime() - s.getTime());
    return Math.ceil(diffTime / (1000 * 60 * 60 * 24)) + 1;
  };

  const formatDateRange = (startStr: string, endStr: string) => {
    try {
      const s = new Date(startStr + 'T00:00:00Z');
      const e = new Date(endStr + 'T00:00:00Z');
      const sFmt = s.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', timeZone: 'UTC' });
      const eFmt = e.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', timeZone: 'UTC' });
      if (sFmt === eFmt) return sFmt;
      return `${sFmt} - ${eFmt}`;
    } catch {
      return `${startStr} / ${endStr}`;
    }
  };

  const fieldLocations = useMemo(
    () => locations.filter(loc => !(hasBell429Context && isBell429StandbyRegion(loc))),
    [locations, hasBell429Context]
  );

  const hasStandbyLocations = useMemo(
    () => hasBell429Context && locations.some(isBell429StandbyRegion),
    [locations, hasBell429Context]
  );

  const hasSupportDuties = useMemo(
    () =>
      assignments.some(a => a.isSupportDuty) ||
      ((department === 'Bell-429' || department === 'TÜMÜ') &&
        personnelType === 'Uçuş Teknisyeni'),
    [assignments, department, personnelType]
  );

  const standbyPeriodDays = useMemo(() => {
    const sbLoc = locations.find(isBell429StandbyRegion);
    return Math.max(1, sbLoc?.rotationDays || 7);
  }, [locations]);

  const {
    TOTAL_SEASON_DAYS,
    seasonStartStr,
    seasonEndStr,
    allDates,
    personnelRowsOrdered,
    chartData,
  } = useMemo(() => {
    let minDate = new Date((conditions.startDate || DEFAULT_SEASON_DATES.startDate) + 'T00:00:00Z');
    let maxDate = new Date((conditions.endDate || DEFAULT_SEASON_DATES.endDate) + 'T00:00:00Z');

    assignments.forEach(a => {
      const s = new Date(a.startDate + 'T00:00:00Z');
      const e = new Date(a.endDate + 'T00:00:00Z');
      if (!isNaN(s.getTime()) && s < minDate) minDate = s;
      if (!isNaN(e.getTime()) && e > maxDate) maxDate = e;
    });

    const totalDays =
      Math.ceil(Math.abs(maxDate.getTime() - minDate.getTime()) / (1000 * 60 * 60 * 24)) + 1;

    const datesList: string[] = [];
    const curDate = new Date(minDate);
    while (curDate <= maxDate && datesList.length < 400) {
      datesList.push(curDate.toISOString().split('T')[0]);
      curDate.setUTCDate(curDate.getUTCDate() + 1);
    }

    const locById = new Map<string, Location>();
    locations.forEach(l => locById.set(l.id, l));
    const isStandbyAssignment = (a: RosterAssignment) =>
      Boolean(a.locationId && isBell429StandbyRegion(locById.get(a.locationId) || { id: a.locationId }));

    const computed = personnel.map(p => {
      const personAssignments = assignments
        .filter(a => a.personnelId === p.id)
        .sort((a, b) => a.startDate.localeCompare(b.startDate));

      const fieldAssignments = personAssignments.filter(
        a =>
          a.type === 'GOREV' &&
          !a.isSupportDuty &&
          !(hasBell429Context && isStandbyAssignment(a))
      );
      const supportAssignments = personAssignments.filter(
        a => a.type === 'GOREV' && Boolean(a.isSupportDuty)
      );
      const ankaraStandbyAssignments = personAssignments.filter(
        a =>
          a.type === 'GOREV' &&
          hasBell429Context &&
          (department === 'Bell-429' || resolvePersonnelUnit({ id: p.id, fullName: p.name }) === 'Bell-429') &&
          isStandbyAssignment(a)
      );

      const dutyDays = fieldAssignments.reduce(
        (acc, curr) => acc + getDaysDiff(curr.startDate, curr.endDate),
        0
      );
      const dutyPeriods = fieldAssignments.length;

      const supportDutyDays = supportAssignments.reduce(
        (acc, curr) => acc + getDaysDiff(curr.startDate, curr.endDate),
        0
      );
      const supportDutyPeriods = supportAssignments.length;

      const ankaraStandbyDays = ankaraStandbyAssignments.reduce(
        (acc, curr) => acc + getDaysDiff(curr.startDate, curr.endDate),
        0
      );
      const ankaraStandbyPeriods = ankaraStandbyAssignments.reduce((acc, curr) => {
        const d = getDaysDiff(curr.startDate, curr.endDate);
        return acc + Math.max(1, Math.ceil(d / standbyPeriodDays));
      }, 0);

      const fmiAssignments = personAssignments.filter(a => a.type === 'FMI');
      const fmiDays = fmiAssignments.reduce(
        (acc, curr) => acc + getDaysDiff(curr.startDate, curr.endDate),
        0
      );
      const fmiPeriods = fmiAssignments.length;

      const excuseDates = new Set(getPersonExcuses(p).map(e => e.date));
      const grossAnkaraDays = Math.max(
        0,
        totalDays -
          dutyDays -
          supportDutyDays -
          fmiDays -
          (hasStandbyLocations ? ankaraStandbyDays : 0)
      );
      const pUnit = resolvePersonnelUnit(p);
      const isAt802 = pUnit === 'AT-802';
      const postFmiLeave = detectPostFmiLeaveDates(
        p.id,
        personAssignments,
        locations,
        datesList,
        excuseDates,
        pUnit
      );
      const plannedLeaveDays = isAt802
        ? grossAnkaraDays
        : Math.min(grossAnkaraDays, postFmiLeave.totalDays);
      const ankaraDays = isAt802
        ? grossAnkaraDays
        : Math.max(0, grossAnkaraDays - plannedLeaveDays);

      const isSpecialRole = p.workloadFactor < 1.0;
      const shortName = p.name.split(' ').slice(-1)[0];
      const displayName = isSpecialRole ? `${shortName} (${p.role})` : shortName;

      const byLocation: Record<string, { periods: number; days: number }> = {};
      fieldLocations.forEach(loc => {
        const locItems = fieldAssignments.filter(a => a.locationId === loc.id);
        byLocation[loc.id] = {
          periods: locItems.length,
          days: locItems.reduce((acc, curr) => acc + getDaysDiff(curr.startDate, curr.endDate), 0),
        };
      });

      return {
        id: p.id,
        orderNo: p.orderNo,
        name: displayName,
        fullName: p.name,
        role: p.role,
        unit: resolvePersonnelUnit(p) as UnitLabel,
        dutyFactor: p.workloadFactor,
        ankaraFactor: p.ankaraFactor,
        dutyDays,
        dutyPeriods,
        supportDutyDays,
        supportDutyPeriods,
        ankaraStandbyDays,
        ankaraStandbyPeriods,
        fmiDays,
        fmiPeriods,
        plannedLeaveDays,
        plannedLeaveDates: isAt802 ? new Set<string>() : postFmiLeave.dateSet,
        excuseDates,
        ankaraDays,
        totalDays:
          dutyDays +
          supportDutyDays +
          (isAt802 ? 0 : plannedLeaveDays) +
          ankaraDays +
          fmiDays +
          ankaraStandbyDays,
        assignments: personAssignments,
        fieldAssignments,
        byLocation,
      };
    });

    const isTasraRow = (p: (typeof computed)[number]) =>
      (department === 'Bell-429' || p.unit === 'Bell-429') &&
      isBell429TasraPerson({ fullName: p.fullName });
    const tasraSortKey = (p: (typeof computed)[number]) =>
      p.dutyDays + p.supportDutyDays + p.ankaraStandbyDays;

    const byOrder = isAllUnits
      ? [...computed].sort(
          (a, b) =>
            Number(isTasraRow(b)) - Number(isTasraRow(a)) ||
            (isTasraRow(a) && isTasraRow(b)
              ? getBell429TasraCityRank({ fullName: a.fullName }) -
                  getBell429TasraCityRank({ fullName: b.fullName }) ||
                tasraSortKey(a) - tasraSortKey(b) ||
                a.orderNo - b.orderNo
              : 0) ||
            getUnitRank(a.unit) - getUnitRank(b.unit) ||
            a.orderNo - b.orderNo
        )
      : [...computed].sort(
          (a, b) =>
            Number(isTasraRow(b)) - Number(isTasraRow(a)) ||
            (isTasraRow(a) && isTasraRow(b)
              ? getBell429TasraCityRank({ fullName: a.fullName }) -
                  getBell429TasraCityRank({ fullName: b.fullName }) ||
                tasraSortKey(a) - tasraSortKey(b)
              : 0) ||
            a.orderNo - b.orderNo
        );
    const byDuty = isAllUnits
      ? [...computed].sort(
          (a, b) =>
            Number(isTasraRow(b)) - Number(isTasraRow(a)) ||
            (isTasraRow(a) && isTasraRow(b)
              ? getBell429TasraCityRank({ fullName: a.fullName }) -
                  getBell429TasraCityRank({ fullName: b.fullName }) ||
                tasraSortKey(a) - tasraSortKey(b)
              : 0) ||
            getUnitRank(a.unit) - getUnitRank(b.unit) ||
            b.dutyDays - a.dutyDays ||
            a.orderNo - b.orderNo
        )
      : [...computed].sort(
          (a, b) =>
            Number(isTasraRow(b)) - Number(isTasraRow(a)) ||
            (isTasraRow(a) && isTasraRow(b)
              ? getBell429TasraCityRank({ fullName: a.fullName }) -
                  getBell429TasraCityRank({ fullName: b.fullName }) ||
                tasraSortKey(a) - tasraSortKey(b)
              : b.dutyDays - a.dutyDays)
        );

    return {
      TOTAL_SEASON_DAYS: totalDays,
      seasonStartStr: minDate.toLocaleDateString('tr-TR', {
        day: 'numeric',
        month: 'long',
        timeZone: 'UTC',
      }),
      seasonEndStr: maxDate.toLocaleDateString('tr-TR', {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
        timeZone: 'UTC',
      }),
      allDates: datesList,
      personnelRowsOrdered: byOrder,
      chartData: byDuty,
    };
  }, [
    assignments,
    personnel,
    conditions.startDate,
    conditions.endDate,
    hasBell429Context,
    hasStandbyLocations,
    standbyPeriodDays,
    fieldLocations,
    isAllUnits,
    department,
  ]);

  const unitGroups = useMemo(() => {
    const groups: Array<{
      unit: UnitLabel;
      startIdx: number;
      endIdx: number;
      items: typeof personnelRowsOrdered;
    }> = [];
    if (!isAllUnits) return groups;
    personnelRowsOrdered.forEach((p, idx) => {
      const prev = groups[groups.length - 1];
      if (prev && prev.unit === p.unit) {
        prev.endIdx = idx;
        prev.items.push(p);
      } else {
        groups.push({ unit: p.unit, startIdx: idx, endIdx: idx, items: [p] });
      }
    });
    return groups;
  }, [isAllUnits, personnelRowsOrdered]);

  const weeklyPlanRows = useMemo(
    () =>
      buildWeeklyPlanRows({
        allDates,
        personnel: personnelRowsOrdered,
        locations,
        fieldLocations,
        dutyStartDayOfWeek: conditions.dutyStartDayOfWeek ?? 4,
      }),
    [
      allDates,
      personnelRowsOrdered,
      locations,
      fieldLocations,
      conditions.dutyStartDayOfWeek,
    ]
  );

  const unitSections = useMemo(() => {
    if (!isAllUnits) return [];
    return unitGroups.map(g => {
      const unitPersonnel = g.items;
      const nativeIds = new Set(
        g.unit !== 'Diğer'
          ? getRegionsForDepartment(g.unit, personnelType)
              .filter(l => !isBell429StandbyRegion(l))
              .map(l => l.id)
          : []
      );
      const unitFieldLocations = fieldLocations.filter(l => {
        if (g.unit === 'Diğer') return false;
        if (l.fleetUnit) return l.fleetUnit === g.unit;
        return resolveLocationFleetUnit(l, department) === g.unit || nativeIds.has(l.id);
      });
      const unitHasStandby = hasStandbyLocations && g.unit === 'Bell-429';
      const unitWeeklyPlanRows = buildWeeklyPlanRows({
        allDates,
        personnel: unitPersonnel.map(p => ({ ...p, unitLabel: p.unit })),
        locations,
        fieldLocations: unitFieldLocations,
        dutyStartDayOfWeek: conditions.dutyStartDayOfWeek ?? 4,
        secondaryRolePersonnelPool: personnelRowsOrdered.map(p => ({ ...p, unitLabel: p.unit })),
        currentUnit: g.unit,
      });
      return {
        unit: g.unit,
        unitPersonnel,
        unitFieldLocations,
        unitHasStandby,
        unitWeeklyPlanRows,
      };
    });
  }, [
    isAllUnits,
    unitGroups,
    personnelRowsOrdered,
    personnelType,
    fieldLocations,
    hasStandbyLocations,
    allDates,
    locations,
    conditions.dutyStartDayOfWeek,
  ]);

  if (assignments.length === 0) return null;

  const totalPersonnelCount = personnel.length;
  const experiencedCount = personnel.filter(p => p.experience === 'Tecrübeli').length;
  const newCount = personnel.filter(p => p.experience === 'Yeni').length;
  const nfCount = personnel.filter(p => p.experience === 'N/F').length;

  const standardTechs = chartData.filter(d => d.dutyFactor === 1.0);
  const specialTechs = chartData.filter(d => d.dutyFactor < 1.0);

  const avgStandardDuty = Math.round(
    standardTechs.reduce((acc, c) => acc + c.dutyDays, 0) / (standardTechs.length || 1)
  );
  const avgSpecialDuty = Math.round(
    specialTechs.reduce((acc, c) => acc + c.dutyDays, 0) / (specialTechs.length || 1)
  );

  const selectedPersonData =
    personnelRowsOrdered.find(d => d.id === selectedPersonnelId) || personnelRowsOrdered[0];

  const handleBarSelect = (data: any) => {
    const id = data?.id || data?.payload?.id;
    if (id) setSelectedPersonnelId(id);
  };

  const buildExportParams = (): ExportStatisticsParams => {
    const statsForExcel: ExcelPersonStat[] = personnelRowsOrdered.map(d => ({
      id: d.id,
      orderNo: d.orderNo,
      fullName: d.fullName,
      role: d.role,
      unit: d.unit,
      dutyDays: d.dutyDays,
      dutyPeriods: d.dutyPeriods,
      supportDutyDays: d.supportDutyDays,
      supportDutyPeriods: d.supportDutyPeriods,
      ankaraStandbyDays: d.ankaraStandbyDays,
      ankaraStandbyPeriods: d.ankaraStandbyPeriods,
      fmiDays: d.fmiDays,
      fmiPeriods: d.fmiPeriods,
      plannedLeaveDays: d.plannedLeaveDays,
      plannedLeaveDates: Array.from(d.plannedLeaveDates),
      ankaraDays: d.ankaraDays,
      totalDays: d.totalDays,
      assignments: d.assignments,
    }));

    return {
      department,
      personnelType,
      locations,
      fieldLocations,
      hasStandbyLocations,
      hasSupportDuties,
      ankaraLabel,
      standbyBarLabel,
      supportBarLabel,
      seasonStartDate: conditions.startDate,
      seasonEndDate: conditions.endDate,
      seasonRangeLabel: `${seasonStartStr} – ${seasonEndStr}`,
      totalSeasonDays: TOTAL_SEASON_DAYS,
      rotationDays: conditions.rotationDays || 14,
      fmiDays: conditions.fmiDays ?? 5,
      dutyStartDayOfWeek: conditions.dutyStartDayOfWeek ?? 4,
      personnelStats: statsForExcel,
      getDaysDiff,
      formatDateRange,
      rawPersonnel: personnel,
      rawAssignments: assignments,
      conditions,
    };
  };

  const handleDownloadStatisticsExcel = async () => {
    try {
      setIsExporting(true);
      await downloadStatisticsReportExcel(buildExportParams());
    } finally {
      setIsExporting(false);
    }
  };

  const handleDownloadStatisticsHtml = () => {
    downloadStatisticsReportHtml(buildExportParams());
  };

  // Calculate Sheet 1 total column count for Excel column letters (A, B, C...)
  const sheet1FixedCols = isAllUnits ? 4 : 3;
  const sheet1ColCount =
    sheet1FixedCols +
    fieldLocations.length * 2 +
    2 +
    (hasSupportDuties ? 2 : 0) +
    (hasStandbyLocations ? 2 : 0) +
    2 +
    1 +
    1 +
    1;

  // Sheet 1 column totals
  const sheet1Totals = {
    byLocation: fieldLocations.reduce<Record<string, { periods: number; days: number }>>(
      (acc, loc) => {
        acc[loc.id] = {
          periods: personnelRowsOrdered.reduce(
            (sum, r) => sum + (r.byLocation[loc.id]?.periods || 0),
            0
          ),
          days: personnelRowsOrdered.reduce(
            (sum, r) => sum + (r.byLocation[loc.id]?.days || 0),
            0
          ),
        };
        return acc;
      },
      {}
    ),
    dutyPeriods: personnelRowsOrdered.reduce((s, r) => s + r.dutyPeriods, 0),
    dutyDays: personnelRowsOrdered.reduce((s, r) => s + r.dutyDays, 0),
    supportDutyPeriods: personnelRowsOrdered.reduce((s, r) => s + r.supportDutyPeriods, 0),
    supportDutyDays: personnelRowsOrdered.reduce((s, r) => s + r.supportDutyDays, 0),
    ankaraStandbyPeriods: personnelRowsOrdered.reduce((s, r) => s + r.ankaraStandbyPeriods, 0),
    ankaraStandbyDays: personnelRowsOrdered.reduce((s, r) => s + r.ankaraStandbyDays, 0),
    fmiPeriods: personnelRowsOrdered.reduce((s, r) => s + r.fmiPeriods, 0),
    fmiDays: personnelRowsOrdered.reduce((s, r) => s + r.fmiDays, 0),
    plannedLeaveDays: personnelRowsOrdered.reduce((s, r) => s + r.plannedLeaveDays, 0),
    ankaraDays: personnelRowsOrdered.reduce((s, r) => s + r.ankaraDays, 0),
    totalDays: personnelRowsOrdered.reduce((s, r) => s + r.totalDays, 0),
  };

  const sheet2TargetPersonnel =
    sheet2FilterMode === 'SELECTED' && selectedPersonData
      ? [selectedPersonData]
      : personnelRowsOrdered;

  const sheet2ChronologyRows = sheet2TargetPersonnel.flatMap(person =>
    person.assignments.map(a => {
      const loc = locations.find(l => l.id === a.locationId);
      const days = getDaysDiff(a.startDate, a.endDate);
      const isStandby =
        hasBell429Context &&
        Boolean(a.locationId && isBell429StandbyRegion(loc || { id: a.locationId }));
      const isSupport = Boolean(a.isSupportDuty);
      return {
        key: `${person.id}-${a.id || a.startDate}-${a.locationId || a.type}-${isSupport ? 'sup' : 'std'}`,
        personId: person.id,
        orderNo: person.orderNo,
        unit: person.unit,
        fullName: person.fullName,
        role: person.role,
        kind:
          a.type === 'FMI'
            ? 'FMI Dinlenme'
            : isStandby
            ? standbyBarLabel
            : isSupport
            ? supportBarLabel
            : 'Dış Görev',
        kindCode: a.type === 'FMI' ? 'FMI' : isStandby ? 'STANDBY' : isSupport ? 'SUPPORT' : 'FIELD',
        regionName: loc ? loc.name : a.type === 'FMI' ? 'FMI' : ankaraLabel,
        dateRangeText: formatDateRange(a.startDate, a.endDate),
        startDate: a.startDate,
        endDate: a.endDate,
        days,
      };
    })
  );

  const showSheet1 = activeReportTab === 'ALL' || activeReportTab === 'SHEET1';
  const showSheet2 = activeReportTab === 'ALL' || activeReportTab === 'SHEET2';
  const showSheet3 = activeReportTab === 'ALL' || activeReportTab === 'SHEET3';
  const showSheet4 = activeReportTab === 'ALL' || activeReportTab === 'SHEET4';
  const showSheet5 = activeReportTab === 'ALL' || activeReportTab === 'SHEET5';

  const unitGroupStartMap = new Map<number, { unit: UnitLabel; span: number }>();
  if (isAllUnits) {
    unitGroups.forEach(g => {
      unitGroupStartMap.set(g.startIdx, { unit: g.unit, span: g.items.length });
    });
  }

  return (
    <div className="space-y-6">
      {/* Operations Summary Header + Excel Workbook Navigation Bar */}
      <div className="bg-white p-6 rounded-xl border border-slate-200 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-100 pb-4">
          <div className="flex items-center gap-2.5">
            <FileText className="w-5 h-5 text-indigo-600 shrink-0" />
            <div>
              <h3 className="text-base font-bold text-slate-900">
                {deptDisplayLabel} · {personnelType} İstatistik Raporu
              </h3>
              <p className="text-xs font-mono tabular-nums text-slate-500 mt-0.5">
                {seasonStartStr} – {seasonEndStr} · {TOTAL_SEASON_DAYS} Gün
              </p>
              {(department === 'Bell-429' || department === 'TÜMÜ') &&
                (effectiveBell429Mode || conditions.bell429PilotConditionMode) === 'KOSUL_2' && (
                  <div className="mt-1.5 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-amber-100 border border-amber-300 text-amber-950 text-[11px] font-bold">
                    Bell-429 Koşul 2&apos;ye göre hazırlanmıştır
                  </div>
                )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {onOpenLeaveModal && (
              <button
                type="button"
                onClick={onOpenLeaveModal}
                className="px-3.5 py-2.5 bg-teal-50 hover:bg-teal-100 text-teal-800 border border-teal-200 rounded-lg text-xs font-semibold flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
              >
                <CalendarCheck2 className="w-4 h-4" />
                Yıllık İzin Listesi
              </button>
            )}
            <button
              type="button"
              disabled={isExporting}
              onClick={handleDownloadStatisticsExcel}
              className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white rounded-lg text-xs font-semibold flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 shadow-sm"
            >
              <FileSpreadsheet className="w-4 h-4" />
              {isExporting
                ? 'Excel Hazırlanıyor...'
                : 'Excel Raporu İndir (.xlsx)'}
            </button>
            <button
              type="button"
              onClick={handleDownloadStatisticsHtml}
              className="px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-semibold flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 shadow-sm"
            >
              <Globe className="w-4 h-4" />
              Web HTML Rapor İndir (.html)
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <div className="p-4 rounded-lg bg-slate-50 border border-slate-200">
            <div className="text-xs text-slate-500">Toplam Kadro</div>
            <div className="text-xl font-bold text-slate-900 font-mono tabular-nums mt-1">
              {totalPersonnelCount} Kişi
            </div>
            <div className="text-xs text-slate-500 mt-1">
              {personnelType === 'Pilot'
                ? 'Karma kadro (tecrübe ayrımı yok)'
                : `${experiencedCount} Tecrübeli · ${newCount} Yeni${nfCount > 0 ? ` · ${nfCount} N/F` : ''}`}
            </div>
          </div>
          <div className="p-4 rounded-lg bg-slate-50 border border-slate-200">
            <div className="text-xs text-slate-500">Aktif Bölge</div>
            <div className="text-xl font-bold text-slate-900 font-mono tabular-nums mt-1">
              {locations.length} Bölge
            </div>
            <div className="text-xs text-slate-500 mt-1 truncate">
              {locations.map(l => l.name).join(', ')}
            </div>
          </div>
          <div className="p-4 rounded-lg bg-slate-50 border border-slate-200">
            <div className="text-xs text-slate-500">Standart (1.0) Ort.</div>
            <div className="text-xl font-bold text-indigo-700 font-mono tabular-nums mt-1">
              {avgStandardDuty} Gün
            </div>
            <div className="text-xs text-slate-500 mt-1">Dış görev ortalaması</div>
          </div>
          <div className="p-4 rounded-lg bg-slate-50 border border-slate-200">
            <div className="text-xs text-slate-500">Özel Rol (&lt; 1.0) Ort.</div>
            <div className="text-xl font-bold text-emerald-700 font-mono tabular-nums mt-1">
              {specialTechs.length > 0 ? `${avgSpecialDuty} Gün` : '—'}
            </div>
            <div className="text-xs text-slate-500 mt-1">Yönetici ve özel görevliler</div>
          </div>
        </div>

        <p className="text-xs text-slate-600 leading-relaxed">
          Görev dağılımı;{' '}
          {WEEKDAY_OPTIONS.find(w => w.value === (conditions.dutyStartDayOfWeek ?? 1))?.label ||
            'Perşembe'}{' '}
          başlangıçlı {conditions.rotationDays} gün görev / {conditions.fmiDays} gün FMI
          {conditions.requireAnkaraAfterFmi
            ? ` · FMI dönüşü en az ${conditions.minAnkaraDaysAfterFmi ?? 1} gün ${ankaraLabel}`
            : ''}
          {conditions.equalizeStandardPersonnel !== false
            ? ' · 1.0 / 1.0 eşit dağılım'
            : ''}
          {conditions.requireSecondaryRoleAnkaraPresence !== false
            ? ` · ikincil görevlilerde en az 1 kişi ${ankaraLabel}`
            : ''}
          {hasBell429Context ? ' · Bell-429 Ankara 1 & 2 Bekleme ayrı tutulur, en az 2 personel Ankara bekler' : ''}
          {conditions.staggeredStart ? ' · bindirmeli başlangıç' : ''} kuralları ve katsayı
          dengesiyle kapalı devre olarak hesaplanmıştır.
        </p>

        {/* Excel-Workbook Style Page Tabs in Web UI */}
        <div className="flex flex-wrap items-center gap-1 border-t border-slate-200 pt-3">
          {[
            { id: 'ALL' as ReportTab, label: 'Tüm Rapor (5 Sayfa)', icon: Layers },
            { id: 'SHEET1' as ReportTab, label: 'Sayfa 1 · Özet İstatistik Tablosu', icon: Table2 },
            { id: 'SHEET2' as ReportTab, label: 'Sayfa 2 · Görev ve FMI Periyotları', icon: ListChecks },
            { id: 'SHEET3' as ReportTab, label: 'Sayfa 3 · Grafik Analizi (Köprülü)', icon: BarChart3 },
            { id: 'SHEET4' as ReportTab, label: 'Sayfa 4 · Program Takvimi (Grid)', icon: Grid3X3 },
            { id: 'SHEET5' as ReportTab, label: 'Sayfa 5 · Yangın Sezonu Haftalık Planlar', icon: Calendar },
            { id: 'AMIRLIK' as ReportTab, label: 'Birim Amirlikleri', icon: Building2 },
            { id: 'RULES' as ReportTab, label: 'Kurallar ve Talimatlar', icon: ShieldCheck },
          ].map(tab => {
            const Icon = tab.icon;
            const active = activeReportTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveReportTab(tab.id)}
                className={`px-3.5 py-2 text-xs font-semibold rounded-t-lg border-b-2 flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                  active
                    ? 'border-emerald-600 bg-emerald-50/70 text-emerald-800'
                    : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Birim Amirlikleri & Kurallar / Word İndirme Sekmeleri */}
      {activeReportTab === 'AMIRLIK' && (
        <AmirlikAndRulesPanel
          mode="AMIRLIK"
          department={department}
          personnelType={personnelType}
          conditions={conditions}
          assignments={assignments}
          locations={locations}
          personnel={personnel}
        />
      )}
      {activeReportTab === 'RULES' && (
        <AmirlikAndRulesPanel
          mode="RULES"
          department={department}
          personnelType={personnelType}
          conditions={conditions}
          assignments={assignments}
          locations={locations}
          personnel={personnel}
        />
      )}

      {/* FMI Defer Report */}
      {fmiPostponements.length > 0 && activeReportTab !== 'AMIRLIK' && activeReportTab !== 'RULES' && (
        <div className="bg-white p-6 rounded-xl border border-slate-200">
          <div className="flex items-center gap-2 mb-4">
            <Clock className="w-5 h-5 text-purple-600" />
            <h3 className="text-base font-bold text-slate-900">FMI Erteleme ve İstisna Raporu</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse border border-slate-200">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="p-2.5 border border-slate-200 font-semibold">Personel</th>
                  <th className="p-2.5 border border-slate-200 font-semibold">Ertelenen Gün</th>
                  <th className="p-2.5 border border-slate-200 font-semibold">Nedeni</th>
                  <th className="p-2.5 border border-slate-200 font-semibold">Detay</th>
                </tr>
              </thead>
              <tbody>
                {fmiPostponements.map(post => {
                  const p = personnel.find(per => per.id === post.personnelId);
                  const dateStr = new Date(post.originalFmiDate).toLocaleDateString('tr-TR', {
                    day: 'numeric',
                    month: 'short',
                  });
                  return (
                    <tr key={post.id} className="hover:bg-slate-50">
                      <td className="p-2.5 border border-slate-200 font-medium text-slate-800">{p?.name}</td>
                      <td className="p-2.5 border border-slate-200 font-mono tabular-nums text-slate-600">
                        {post.daysDeferred} Gün
                      </td>
                      <td className="p-2.5 border border-slate-200 font-medium text-slate-700">
                        {post.reason === 'ANKARA_MESAI' ? ankaraLabel : 'Ekstra Görev'}
                      </td>
                      <td className="p-2.5 border border-slate-200 text-slate-500">
                        {post.reason === 'EKSTRA_GOREV' && post.extraTaskLocation
                          ? `İstisna Görev Yeri: ${post.extraTaskLocation}`
                          : `FMI yerine ${ankaraLabel}`}{' '}
                        · Ref: FMI-{dateStr}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SAYFA 1: Web HTML Excel Grid (Özet İstatistik Tablosu) */}
      {showSheet1 && (
        <div className="bg-white rounded-xl border border-slate-300 overflow-hidden shadow-sm">
          <div className="px-5 py-3.5 bg-emerald-50/70 border-b border-slate-300 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Table2 className="w-4 h-4 text-emerald-700" />
              <h3 className="text-sm font-bold text-slate-900">
                Sayfa 1 · Özet İstatistikler (Web Excel Görünümü)
              </h3>
            </div>
            <span className="text-[11px] text-slate-600">
              Satıra tıklayarak personelin bölge dağılımını ve tarihlerini aşağıda inceleyebilirsiniz.
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse font-sans">
              <thead>
                {/* Excel Column Letters Row */}
                <tr className="bg-slate-200/80 text-slate-500 font-mono text-[10px] text-center select-none">
                  <th className="py-1 px-1.5 border border-slate-300 w-9 min-w-[36px] bg-slate-200 sticky left-0 z-30">#</th>
                  {Array.from({ length: sheet1ColCount }).map((_, idx) => {
                    const nameIdx = isAllUnits ? 2 : 1;
                    const stickyClass =
                      idx === 0
                        ? 'w-12 min-w-[48px] sticky left-[36px] z-30 bg-slate-200'
                        : isAllUnits && idx === 1
                        ? 'w-11 min-w-[44px] sticky left-[84px] z-30 bg-slate-200'
                        : idx === nameIdx
                        ? `min-w-[210px] sticky ${
                            isAllUnits ? 'left-[128px]' : 'left-[84px]'
                          } z-30 bg-slate-200 shadow-[2px_0_4px_-2px_rgba(0,0,0,0.08)]`
                        : '';
                    return (
                      <th
                        key={idx}
                        className={`py-1 px-2 border border-slate-300 font-semibold ${stickyClass}`}
                      >
                        {colIndexToLetter(idx)}
                      </th>
                    );
                  })}
                </tr>

                {/* Grouped Column Headers */}
                <tr className="bg-slate-100 text-slate-800">
                  <th rowSpan={2} className="py-2 px-1.5 border border-slate-300 w-9 min-w-[36px] bg-slate-200/90 font-mono text-[10px] text-slate-500 text-center sticky left-0 z-20">
                    1
                  </th>
                  <th rowSpan={2} className="py-2 px-2 border border-slate-300 w-12 min-w-[48px] text-center font-bold whitespace-nowrap sticky left-[36px] z-20 bg-slate-100">
                    Sıra
                  </th>
                  {isAllUnits && (
                    <th rowSpan={2} className="py-2 px-1 border border-slate-300 w-11 min-w-[44px] text-center font-bold whitespace-nowrap sticky left-[84px] z-20 bg-slate-200">
                      Birim
                    </th>
                  )}
                  <th
                    rowSpan={2}
                    className={`py-2 px-3 border border-slate-300 text-left font-bold min-w-[210px] sticky ${
                      isAllUnits ? 'left-[128px]' : 'left-[84px]'
                    } z-20 bg-slate-100 shadow-[2px_0_4px_-2px_rgba(0,0,0,0.08)]`}
                  >
                    Personel Adı
                  </th>
                  <th rowSpan={2} className="py-2 px-3 border border-slate-300 text-left font-bold min-w-[155px] whitespace-nowrap">
                    Görevi
                  </th>
                  {fieldLocations.map(loc => (
                    <th
                      key={loc.id}
                      colSpan={2}
                      className="py-1.5 px-2 border border-slate-300 text-center font-bold bg-indigo-50/70 text-indigo-950 whitespace-nowrap"
                    >
                      {loc.name}
                    </th>
                  ))}
                  <th
                    colSpan={2}
                    className="py-1.5 px-2 border border-slate-300 text-center font-bold bg-indigo-100/80 text-indigo-950 whitespace-nowrap"
                  >
                    Toplam Dış Görev
                  </th>
                  {hasSupportDuties && (
                    <th
                      colSpan={2}
                      className="py-1.5 px-2 border border-slate-300 text-center font-bold bg-cyan-50 text-cyan-950 whitespace-nowrap"
                    >
                      {supportBarLabel}
                    </th>
                  )}
                  {hasStandbyLocations && (
                    <th
                      colSpan={2}
                      className="py-1.5 px-2 border border-slate-300 text-center font-bold bg-amber-50 text-amber-950 whitespace-nowrap"
                    >
                      {standbyBarLabel}
                    </th>
                  )}
                  <th
                    colSpan={2}
                    className="py-1.5 px-2 border border-slate-300 text-center font-bold bg-purple-50 text-purple-950 whitespace-nowrap"
                  >
                    FMI Dinlenme
                  </th>
                  <th
                    rowSpan={2}
                    className="py-2 px-2.5 border border-slate-300 text-center font-bold bg-emerald-50 text-emerald-950 whitespace-nowrap"
                  >
                    Tahmini Yıllık İzin (Gün)
                  </th>
                  <th
                    rowSpan={2}
                    className="py-2 px-2.5 border border-slate-300 text-center font-bold bg-sky-50 text-sky-950 whitespace-nowrap"
                  >
                    {ankaraLabel} (Gün)
                  </th>
                  <th
                    rowSpan={2}
                    className="py-2 px-2.5 border border-slate-300 text-center font-bold bg-slate-200/80 text-slate-900 whitespace-nowrap"
                  >
                    Toplam Gün Sayısı
                  </th>
                </tr>

                {/* Sub-Headers: Periyot | Gün */}
                <tr className="bg-slate-50 text-[11px] text-slate-600">
                  {fieldLocations.map(loc => (
                    <React.Fragment key={`${loc.id}-sub`}>
                      <th className="py-1.5 px-2 border border-slate-300 text-center font-semibold bg-indigo-50/40 whitespace-nowrap">
                        Periyot
                      </th>
                      <th className="py-1.5 px-2 border border-slate-300 text-center font-semibold bg-indigo-50/40 whitespace-nowrap">
                        Gün
                      </th>
                    </React.Fragment>
                  ))}
                  <th className="py-1.5 px-2 border border-slate-300 text-center font-semibold bg-indigo-100/50 whitespace-nowrap">
                    Periyot
                  </th>
                  <th className="py-1.5 px-2 border border-slate-300 text-center font-semibold bg-indigo-100/50 whitespace-nowrap">
                    Gün
                  </th>
                  {hasSupportDuties && (
                    <>
                      <th className="py-1.5 px-2 border border-slate-300 text-center font-semibold bg-cyan-50/60 whitespace-nowrap">
                        Periyot
                      </th>
                      <th className="py-1.5 px-2 border border-slate-300 text-center font-semibold bg-cyan-50/60 whitespace-nowrap">
                        Gün
                      </th>
                    </>
                  )}
                  {hasStandbyLocations && (
                    <>
                      <th className="py-1.5 px-2 border border-slate-300 text-center font-semibold bg-amber-50/50 whitespace-nowrap">
                        Periyot
                      </th>
                      <th className="py-1.5 px-2 border border-slate-300 text-center font-semibold bg-amber-50/50 whitespace-nowrap">
                        Gün
                      </th>
                    </>
                  )}
                  <th className="py-1.5 px-2 border border-slate-300 text-center font-semibold bg-purple-50/50 whitespace-nowrap">
                    Periyot
                  </th>
                  <th className="py-1.5 px-2 border border-slate-300 text-center font-semibold bg-purple-50/50 whitespace-nowrap">
                    Gün
                  </th>
                </tr>
              </thead>

              <tbody>
                {personnelRowsOrdered.map((person, rIdx) => {
                  const isSelected = selectedPersonData?.id === person.id;
                  const rowBg = isSelected
                    ? 'bg-indigo-50'
                    : rIdx % 2 === 1
                    ? 'bg-slate-50/60'
                    : 'bg-white';
                  const unitStartInfo = isAllUnits ? unitGroupStartMap.get(rIdx) : undefined;
                  const isUnitDivider = isAllUnits && rIdx > 0 && Boolean(unitStartInfo);
                  return (
                    <tr
                      key={person.id}
                      onClick={() => setSelectedPersonnelId(person.id)}
                      className={`cursor-pointer transition-colors hover:bg-indigo-50/60 ${rowBg} ${
                        isUnitDivider ? 'border-t-2 border-t-slate-400' : ''
                      }`}
                    >
                      <td className="py-2 px-1.5 border border-slate-200 w-9 min-w-[36px] bg-slate-100 font-mono text-[10px] text-slate-500 text-center select-none sticky left-0 z-10">
                        {rIdx + 2}
                      </td>
                      <td
                        className={`py-2 px-2 border border-slate-200 w-12 min-w-[48px] font-mono tabular-nums text-center text-slate-600 sticky left-[36px] z-10 ${rowBg}`}
                      >
                        {person.orderNo}
                      </td>
                      {isAllUnits && unitStartInfo && (
                        <td
                          rowSpan={unitStartInfo.span}
                          onClick={e => e.stopPropagation()}
                          className={`py-2 px-1 border border-slate-300 w-11 min-w-[44px] text-center align-middle sticky left-[84px] z-10 select-none ${UNIT_UI_STYLES[unitStartInfo.unit].cell}`}
                        >
                          <span className="inline-block [writing-mode:vertical-rl] rotate-180 font-bold tracking-wider text-[11px]">
                            {unitStartInfo.unit}
                          </span>
                        </td>
                      )}
                      <td
                        className={`py-2 px-3 border border-slate-200 min-w-[210px] font-semibold text-slate-900 whitespace-nowrap sticky ${
                          isAllUnits ? 'left-[128px]' : 'left-[84px]'
                        } z-10 shadow-[2px_0_4px_-2px_rgba(0,0,0,0.06)] ${rowBg}`}
                      >
                        {person.fullName}
                      </td>
                      <td className="py-2 px-3 border border-slate-200 min-w-[155px] text-slate-600 whitespace-nowrap">
                        {person.role}
                      </td>

                      {fieldLocations.map(loc => {
                        const cell = person.byLocation[loc.id] || { periods: 0, days: 0 };
                        return (
                          <React.Fragment key={`${person.id}-${loc.id}`}>
                            <td
                              className={`py-2 px-2 border border-slate-200 text-right font-mono tabular-nums ${
                                cell.periods > 0 ? 'text-slate-800 font-medium' : 'text-slate-300'
                              }`}
                            >
                              {cell.periods}
                            </td>
                            <td
                              className={`py-2 px-2 border border-slate-200 text-right font-mono tabular-nums ${
                                cell.days > 0 ? 'text-slate-900 font-semibold' : 'text-slate-300'
                              }`}
                            >
                              {cell.days}
                            </td>
                          </React.Fragment>
                        );
                      })}

                      <td className="py-2 px-2 border border-slate-200 text-right font-mono tabular-nums font-bold text-indigo-700 bg-indigo-50/30">
                        {person.dutyPeriods}
                      </td>
                      <td className="py-2 px-2 border border-slate-200 text-right font-mono tabular-nums font-bold text-indigo-800 bg-indigo-50/40">
                        {person.dutyDays}
                      </td>

                      {hasSupportDuties && (
                        <>
                          <td
                            className={`py-2 px-2 border border-slate-200 text-right font-mono tabular-nums ${
                              person.supportDutyPeriods > 0
                                ? 'text-cyan-800 font-semibold bg-cyan-50/40'
                                : 'text-slate-300'
                            }`}
                          >
                            {person.supportDutyPeriods}
                          </td>
                          <td
                            className={`py-2 px-2 border border-slate-200 text-right font-mono tabular-nums ${
                              person.supportDutyDays > 0
                                ? 'text-cyan-900 font-bold bg-cyan-50/60'
                                : 'text-slate-300'
                            }`}
                          >
                            {person.supportDutyDays}
                          </td>
                        </>
                      )}

                      {hasStandbyLocations && (
                        <>
                          <td
                            className={`py-2 px-2 border border-slate-200 text-right font-mono tabular-nums ${
                              person.ankaraStandbyPeriods > 0
                                ? 'text-amber-800 font-semibold bg-amber-50/30'
                                : 'text-slate-300'
                            }`}
                          >
                            {person.ankaraStandbyPeriods}
                          </td>
                          <td
                            className={`py-2 px-2 border border-slate-200 text-right font-mono tabular-nums ${
                              person.ankaraStandbyDays > 0
                                ? 'text-amber-900 font-bold bg-amber-50/40'
                                : 'text-slate-300'
                            }`}
                          >
                            {person.ankaraStandbyDays}
                          </td>
                        </>
                      )}

                      <td className="py-2 px-2 border border-slate-200 text-right font-mono tabular-nums text-purple-700 font-medium">
                        {person.fmiPeriods}
                      </td>
                      <td className="py-2 px-2 border border-slate-200 text-right font-mono tabular-nums text-purple-800 font-semibold">
                        {person.fmiDays}
                      </td>
                      <td className="py-2 px-2.5 border border-slate-200 text-right font-mono tabular-nums text-emerald-700 font-semibold bg-emerald-50/30">
                        {person.plannedLeaveDays}
                      </td>
                      <td className="py-2 px-2.5 border border-slate-200 text-right font-mono tabular-nums text-sky-700 font-semibold">
                        {person.ankaraDays}
                      </td>
                      <td className="py-2 px-2.5 border border-slate-200 text-right font-mono tabular-nums font-bold text-slate-900 bg-slate-100/70">
                        {person.totalDays}
                      </td>
                    </tr>
                  );
                })}
              </tbody>

              <tfoot>
                <tr className="bg-slate-100 font-bold text-slate-900 border-t-2 border-slate-300">
                  <td className="py-2.5 px-1.5 border border-slate-300 w-9 min-w-[36px] bg-slate-200 font-mono text-[10px] text-slate-500 text-center sticky left-0 z-10">
                    {personnelRowsOrdered.length + 2}
                  </td>
                  <td className="py-2.5 px-2 border border-slate-300 w-12 min-w-[48px] text-center sticky left-[36px] z-10 bg-slate-100">
                    Σ
                  </td>
                  {isAllUnits && (
                    <td className="py-2.5 px-1 border border-slate-300 w-11 min-w-[44px] text-center text-[11px] font-bold sticky left-[84px] z-10 bg-slate-200">
                      TÜMÜ
                    </td>
                  )}
                  <td
                    className={`py-2.5 px-3 border border-slate-300 min-w-[210px] sticky ${
                      isAllUnits ? 'left-[128px]' : 'left-[84px]'
                    } z-10 bg-slate-100 shadow-[2px_0_4px_-2px_rgba(0,0,0,0.06)]`}
                  >
                    TOPLAM ({personnelRowsOrdered.length} Personel)
                  </td>
                  <td className="py-2.5 px-3 border border-slate-300 text-slate-500 font-normal whitespace-nowrap">
                    Genel Toplam
                  </td>
                  {fieldLocations.map(loc => {
                    const tot = sheet1Totals.byLocation[loc.id] || { periods: 0, days: 0 };
                    return (
                      <React.Fragment key={`tot-${loc.id}`}>
                        <td className="py-2.5 px-2 border border-slate-300 text-right font-mono tabular-nums">
                          {tot.periods}
                        </td>
                        <td className="py-2.5 px-2 border border-slate-300 text-right font-mono tabular-nums">
                          {tot.days}
                        </td>
                      </React.Fragment>
                    );
                  })}
                  <td className="py-2.5 px-2 border border-slate-300 text-right font-mono tabular-nums text-indigo-800 bg-indigo-100/50">
                    {sheet1Totals.dutyPeriods}
                  </td>
                  <td className="py-2.5 px-2 border border-slate-300 text-right font-mono tabular-nums text-indigo-900 bg-indigo-100/60">
                    {sheet1Totals.dutyDays}
                  </td>
                  {hasSupportDuties && (
                    <>
                      <td className="py-2.5 px-2 border border-slate-300 text-right font-mono tabular-nums text-cyan-800 bg-cyan-100/40">
                        {sheet1Totals.supportDutyPeriods}
                      </td>
                      <td className="py-2.5 px-2 border border-slate-300 text-right font-mono tabular-nums text-cyan-900 bg-cyan-100/50">
                        {sheet1Totals.supportDutyDays}
                      </td>
                    </>
                  )}
                  {hasStandbyLocations && (
                    <>
                      <td className="py-2.5 px-2 border border-slate-300 text-right font-mono tabular-nums text-amber-800 bg-amber-100/40">
                        {sheet1Totals.ankaraStandbyPeriods}
                      </td>
                      <td className="py-2.5 px-2 border border-slate-300 text-right font-mono tabular-nums text-amber-900 bg-amber-100/50">
                        {sheet1Totals.ankaraStandbyDays}
                      </td>
                    </>
                  )}
                  <td className="py-2.5 px-2 border border-slate-300 text-right font-mono tabular-nums text-purple-800">
                    {sheet1Totals.fmiPeriods}
                  </td>
                  <td className="py-2.5 px-2 border border-slate-300 text-right font-mono tabular-nums text-purple-900">
                    {sheet1Totals.fmiDays}
                  </td>
                  <td className="py-2.5 px-2.5 border border-slate-300 text-right font-mono tabular-nums text-emerald-800 bg-emerald-100/40">
                    {sheet1Totals.plannedLeaveDays}
                  </td>
                  <td className="py-2.5 px-2.5 border border-slate-300 text-right font-mono tabular-nums text-sky-800">
                    {sheet1Totals.ankaraDays}
                  </td>
                  <td className="py-2.5 px-2.5 border border-slate-300 text-right font-mono tabular-nums text-slate-950 bg-slate-200/70">
                    {sheet1Totals.totalDays}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}

      {/* SAYFA 3: Linked Chart (Grafik Analizi) */}
      {showSheet3 && (
        <div className="bg-white p-6 rounded-xl border border-slate-200 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div>
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <BarChart3 className="w-4 h-4 text-indigo-600" />
                Sayfa 3 · Grafik Analizi (Sayfa 1 Verilerine Köprülü)
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Grafik doğrudan Sayfa 1 özet tablosuna bağlıdır. Barların üzerine tıklayarak ilgili personelin görev tarihlerini inceleyebilirsiniz.
              </p>
            </div>
          </div>

          <div className="h-[400px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={chartData}
                margin={{ top: 20, right: 30, left: 20, bottom: 80 }}
                onClick={(e: any) => {
                  if (e && e.activePayload && e.activePayload.length > 0) {
                    setSelectedPersonnelId(e.activePayload[0].payload.id);
                  }
                }}
              >
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis
                  dataKey="name"
                  interval={0}
                  angle={-45}
                  textAnchor="end"
                  height={80}
                  tick={{ fontSize: 10, fill: '#475569' }}
                />
                <YAxis
                  label={{ value: 'Gün Sayısı', angle: -90, position: 'insideLeft' }}
                  domain={[0, TOTAL_SEASON_DAYS]}
                />
                <Tooltip
                  cursor={{ fill: '#f8fafc' }}
                  content={({ active, payload }) => {
                    if (active && payload && payload.length) {
                      const data = payload[0].payload;
                      return (
                        <div className="bg-white p-3 border border-slate-200 shadow-lg rounded-lg text-xs z-50">
                          <div className="flex items-center gap-1.5">
                            {isAllUnits && (
                              <span
                                className={`px-1.5 py-0.5 text-[10px] font-bold rounded border ${UNIT_UI_STYLES[data.unit as UnitLabel].badge}`}
                              >
                                {data.unit}
                              </span>
                            )}
                            <p className="font-bold text-slate-900">{data.fullName}</p>
                          </div>
                          <p className="text-slate-500 mb-2">
                            {data.role} · Gör: {data.dutyFactor} / Ank: {data.ankaraFactor}
                          </p>
                          <div className="space-y-1 font-mono tabular-nums">
                            <div className="flex justify-between gap-4 font-semibold text-indigo-600">
                              <span>Dış Görev:</span>
                              <span>
                                {data.dutyDays} Gün ({data.dutyPeriods} Periyot)
                              </span>
                            </div>
                            {hasSupportDuties && (
                              <div className="flex justify-between gap-4 font-semibold text-cyan-700">
                                <span>{supportBarLabel}:</span>
                                <span>
                                  {data.supportDutyDays} Gün ({data.supportDutyPeriods} Periyot)
                                </span>
                              </div>
                            )}
                            {hasStandbyLocations && (
                              <div className="flex justify-between gap-4 text-amber-600">
                                <span>{standbyBarLabel}:</span>
                                <span>
                                  {data.ankaraStandbyDays} Gün ({data.ankaraStandbyPeriods} Periyot)
                                </span>
                              </div>
                            )}
                            <div className="flex justify-between gap-4 text-emerald-600">
                              <span>Tahmini Yıllık İzin:</span>
                              <span>{data.plannedLeaveDays} Gün</span>
                            </div>
                            <div className="flex justify-between gap-4 text-sky-600">
                              <span>{ankaraLabel}:</span>
                              <span>{data.ankaraDays} Gün</span>
                            </div>
                            <div className="flex justify-between gap-4 text-purple-600">
                              <span>FMI Dinlenme:</span>
                              <span>
                                {data.fmiDays} Gün ({data.fmiPeriods} Periyot)
                              </span>
                            </div>
                            <div className="flex justify-between gap-4 text-slate-500 mt-1 pt-1 border-t">
                              <span>Toplam:</span>
                              <span>{data.totalDays} Gün</span>
                            </div>
                          </div>
                        </div>
                      );
                    }
                    return null;
                  }}
                />
                <Legend wrapperStyle={{ paddingTop: '10px' }} />
                <Bar
                  dataKey="dutyDays"
                  stackId="a"
                  fill="#4f46e5"
                  name="Dış Görev Günü"
                  cursor="pointer"
                  onClick={handleBarSelect}
                />
                {hasSupportDuties && (
                  <Bar
                    dataKey="supportDutyDays"
                    stackId="a"
                    fill="#0891b2"
                    name={supportBarLabel}
                    cursor="pointer"
                    onClick={handleBarSelect}
                  />
                )}
                {hasStandbyLocations && (
                  <Bar
                    dataKey="ankaraStandbyDays"
                    stackId="a"
                    fill="#d97706"
                    name={standbyBarLabel}
                    cursor="pointer"
                    onClick={handleBarSelect}
                  />
                )}
                <Bar
                  dataKey="fmiDays"
                  stackId="a"
                  fill="#9333ea"
                  name="FMI Dinlenme"
                  cursor="pointer"
                  onClick={handleBarSelect}
                />
                <Bar
                  dataKey="plannedLeaveDays"
                  stackId="a"
                  fill="#10b981"
                  name="Tahmini Yıllık İzin"
                  cursor="pointer"
                  onClick={handleBarSelect}
                />
                <Bar
                  dataKey="ankaraDays"
                  stackId="a"
                  fill="#0ea5e9"
                  name={ankaraLabel}
                  cursor="pointer"
                  onClick={handleBarSelect}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>

          {isAllUnits && (
            <div className="border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-700">
                Grafik Analizi Veri Özeti (Birim Bazlı)
              </div>
              <div className="overflow-x-auto max-h-[280px]">
                <table className="w-full text-xs border-collapse">
                  <thead className="bg-slate-100 text-slate-700 sticky top-0 z-10">
                    <tr>
                      <th className="py-2 px-2.5 border border-slate-200 text-center font-bold">Birim</th>
                      <th className="py-2 px-3 border border-slate-200 text-left font-bold">Personel Adı</th>
                      <th className="py-2 px-2.5 border border-slate-200 text-right font-bold bg-indigo-50 text-indigo-900">Dış Görev Günü</th>
                      {hasSupportDuties && (
                        <th className="py-2 px-2.5 border border-slate-200 text-right font-bold bg-cyan-50 text-cyan-900">{supportBarLabel}</th>
                      )}
                      {hasStandbyLocations && (
                        <th className="py-2 px-2.5 border border-slate-200 text-right font-bold bg-amber-50 text-amber-900">{standbyBarLabel}</th>
                      )}
                      <th className="py-2 px-2.5 border border-slate-200 text-right font-bold bg-purple-50 text-purple-900">FMI Dinlenme</th>
                      <th className="py-2 px-2.5 border border-slate-200 text-right font-bold bg-emerald-50 text-emerald-900">Tahmini Yıllık İzin</th>
                      <th className="py-2 px-2.5 border border-slate-200 text-right font-bold bg-sky-50 text-sky-900">{ankaraLabel}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {personnelRowsOrdered.map((p, idx) => (
                      <tr
                        key={`s3-tbl-${p.id}`}
                        onClick={() => setSelectedPersonnelId(p.id)}
                        className={`cursor-pointer hover:bg-indigo-50/50 ${
                          idx % 2 === 1 ? 'bg-slate-50/60' : 'bg-white'
                        }`}
                      >
                        <td className={`py-1.5 px-2.5 border border-slate-200 text-center font-bold whitespace-nowrap ${UNIT_UI_STYLES[p.unit].badge}`}>
                          {p.unit}
                        </td>
                        <td className="py-1.5 px-3 border border-slate-200 font-semibold text-slate-900 whitespace-nowrap">
                          {p.fullName}
                        </td>
                        <td className="py-1.5 px-2.5 border border-slate-200 text-right font-mono tabular-nums font-bold text-indigo-700">
                          {p.dutyDays}
                        </td>
                        {hasSupportDuties && (
                          <td className="py-1.5 px-2.5 border border-slate-200 text-right font-mono tabular-nums text-cyan-800">
                            {p.supportDutyDays}
                          </td>
                        )}
                        {hasStandbyLocations && (
                          <td className="py-1.5 px-2.5 border border-slate-200 text-right font-mono tabular-nums text-amber-800">
                            {p.ankaraStandbyDays}
                          </td>
                        )}
                        <td className="py-1.5 px-2.5 border border-slate-200 text-right font-mono tabular-nums text-purple-800">
                          {p.fmiDays}
                        </td>
                        <td className="py-1.5 px-2.5 border border-slate-200 text-right font-mono tabular-nums font-semibold text-emerald-800 bg-emerald-50/30">
                          {p.plannedLeaveDays}
                        </td>
                        <td className="py-1.5 px-2.5 border border-slate-200 text-right font-mono tabular-nums text-sky-800">
                          {p.ankaraDays}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Selected Personnel Detailed Breakdown Card (always visible when selecting in Sayfa 1, 2, 3, or 4) */}
      {selectedPersonData && (
        <div className="bg-white p-6 rounded-xl border border-indigo-200 space-y-4 shadow-sm">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
            <div className="flex items-center gap-3">
              <div className="p-2.5 bg-indigo-50 text-indigo-600 rounded-lg">
                <User className="w-5 h-5" />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h4 className="text-base font-bold text-slate-900">
                    #{selectedPersonData.orderNo} {selectedPersonData.fullName}
                  </h4>
                  {isAllUnits && (
                    <span
                      className={`text-xs px-2 py-0.5 font-bold rounded border ${UNIT_UI_STYLES[selectedPersonData.unit].badge}`}
                    >
                      {selectedPersonData.unit}
                    </span>
                  )}
                  <span className="text-xs px-2 py-0.5 bg-indigo-50 text-indigo-700 font-medium rounded">
                    {selectedPersonData.role}
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  Dış Görev:{' '}
                  <strong className="text-indigo-700 font-mono">
                    {selectedPersonData.dutyDays} Gün
                  </strong>{' '}
                  ({selectedPersonData.dutyPeriods} Periyot)
                  {hasSupportDuties ? (
                    <>
                      {' '}
                      · {supportBarLabel}:{' '}
                      <strong className="text-cyan-700 font-mono">
                        {selectedPersonData.supportDutyDays} Gün
                      </strong>{' '}
                      ({selectedPersonData.supportDutyPeriods} Periyot)
                    </>
                  ) : null}
                  {hasStandbyLocations ? (
                    <>
                      {' '}
                      · {standbyBarLabel}:{' '}
                      <strong className="text-amber-700 font-mono">
                        {selectedPersonData.ankaraStandbyDays} Gün
                      </strong>{' '}
                      ({selectedPersonData.ankaraStandbyPeriods} Periyot)
                    </>
                  ) : null}
                  {' '}· Tahmini Yıllık İzin:{' '}
                  <strong className="text-emerald-700 font-mono">
                    {selectedPersonData.plannedLeaveDays} Gün
                  </strong>{' '}
                  · {ankaraLabel}:{' '}
                  <strong className="text-sky-700 font-mono">
                    {selectedPersonData.ankaraDays} Gün
                  </strong>{' '}
                  · FMI:{' '}
                  <strong className="text-purple-700 font-mono">
                    {selectedPersonData.fmiDays} Gün
                  </strong>{' '}
                  ({selectedPersonData.fmiPeriods} Periyot)
                </p>
              </div>
            </div>

            <select
              value={selectedPersonData.id}
              onChange={e => setSelectedPersonnelId(e.target.value)}
              className="px-3 py-1.5 border border-slate-300 rounded-lg text-xs font-medium text-slate-800 bg-white outline-none focus:border-indigo-500"
            >
              {personnelRowsOrdered.map(p => (
                <option key={p.id} value={p.id}>
                  #{p.orderNo} {p.fullName} ({p.dutyDays} Gün / {p.dutyPeriods} Periyot)
                </option>
              ))}
            </select>
          </div>

          {/* Regional Distribution Summary */}
          {(() => {
            const regionSummary = locations
              .map(loc => {
                const isStandby = hasBell429Context && isBell429StandbyRegion(loc);
                const items = selectedPersonData.assignments.filter(
                  a => a.type === 'GOREV' && !a.isSupportDuty && a.locationId === loc.id
                );
                if (items.length === 0) return null;
                const days = items.reduce((s, a) => s + getDaysDiff(a.startDate, a.endDate), 0);
                const periods = isStandby
                  ? items.reduce(
                      (s, a) =>
                        s +
                        Math.max(
                          1,
                          Math.ceil(
                            getDaysDiff(a.startDate, a.endDate) / (loc.rotationDays || standbyPeriodDays)
                          )
                        ),
                      0
                    )
                  : items.length;
                return {
                  id: loc.id,
                  name: loc.name,
                  periods,
                  days,
                  isStandby,
                };
              })
              .filter(Boolean) as Array<{
              id: string;
              name: string;
              periods: number;
              days: number;
              isStandby: boolean;
            }>;

            if (regionSummary.length === 0 && selectedPersonData.supportDutyDays === 0) return null;
            return (
              <div className="flex flex-wrap gap-2">
                {regionSummary.map(reg => (
                  <div
                    key={reg.id}
                    className={`px-3 py-1.5 rounded-lg border text-xs flex items-center gap-2 ${
                      reg.isStandby
                        ? 'bg-amber-50 border-amber-200 text-amber-900'
                        : 'bg-indigo-50 border-indigo-200 text-indigo-900'
                    }`}
                  >
                    <MapPin className="w-3.5 h-3.5 shrink-0" />
                    <span className="font-semibold">{reg.name}:</span>
                    <span className="font-mono tabular-nums font-bold">{reg.days} Gün</span>
                    <span className="text-[11px] opacity-75">({reg.periods} Periyot)</span>
                  </div>
                ))}
                {selectedPersonData.supportDutyDays > 0 && (
                  <div className="px-3 py-1.5 rounded-lg border text-xs flex items-center gap-2 bg-cyan-50 border-cyan-300 text-cyan-900">
                    <MapPin className="w-3.5 h-3.5 shrink-0" />
                    <span className="font-semibold">{supportBarLabel}:</span>
                    <span className="font-mono tabular-nums font-bold">
                      {selectedPersonData.supportDutyDays} Gün
                    </span>
                    <span className="text-[11px] opacity-75">
                      ({selectedPersonData.supportDutyPeriods} Periyot)
                    </span>
                  </div>
                )}
              </div>
            );
          })()}

          <div className="space-y-2">
            <div className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
              <Calendar className="w-4 h-4 text-indigo-600" />
              Personel Görev ve Bölge Dağılım Kronolojisi
            </div>

            {selectedPersonData.assignments.length === 0 ? (
              <p className="text-xs text-slate-400 py-4 text-center">Atanmış görev bulunmuyor.</p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {selectedPersonData.assignments
                  .slice()
                  .sort((a, b) => a.startDate.localeCompare(b.startDate))
                  .map(a => {
                    const loc = locations.find(l => l.id === a.locationId);
                    const days = getDaysDiff(a.startDate, a.endDate);
                    const dateRangeText = formatDateRange(a.startDate, a.endDate);
                    const isStandby =
                      hasBell429Context && a.locationId && isBell429StandbyRegion({ id: a.locationId });

                    let badgeColor = 'bg-slate-100 text-slate-700 border-slate-200';
                    let typeLabel = 'Görev';
                    if (a.type === 'FMI') {
                      badgeColor = 'bg-purple-100 text-purple-800 border-purple-200';
                      typeLabel = 'FMI Dinlenme';
                    } else if (isStandby) {
                      badgeColor = 'bg-amber-100 text-amber-800 border-amber-200';
                      typeLabel = standbyBarLabel;
                    } else if (a.isSupportDuty) {
                      badgeColor = 'bg-cyan-100 text-cyan-900 border-cyan-300';
                      typeLabel = `${loc ? loc.name : 'Destek'} · Dış Görev Destekleme`;
                    } else if (a.type === 'GOREV') {
                      badgeColor = 'bg-indigo-100 text-indigo-800 border-indigo-200';
                      typeLabel = loc ? loc.name : 'Dış Görev';
                    }

                    return (
                      <div
                        key={a.id || `${a.startDate}-${a.personnelId}-${a.locationId || a.type}-${a.isSupportDuty ? 'sup' : 'std'}`}
                        className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/50 flex flex-col justify-between gap-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span
                            className={`text-[10px] font-semibold px-2 py-0.5 rounded border ${badgeColor}`}
                          >
                            {typeLabel}
                          </span>
                          <span className="text-xs font-mono font-bold text-indigo-700 tabular-nums">
                            {days} Gün
                          </span>
                        </div>
                        <div className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                          {a.type === 'GOREV' && (
                            <MapPin className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                          )}
                          <span>
                            {dateRangeText} ·{' '}
                            {loc ? loc.name : a.type === 'FMI' ? 'FMI Dinlenme' : ankaraLabel} ·{' '}
                            {days} Gün
                          </span>
                        </div>
                      </div>
                    );
                  })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SAYFA 2: Görev ve FMI Periyotları Tablosu (Web HTML Excel Görünümü) */}
      {showSheet2 && (
        <div className="bg-white rounded-xl border border-slate-300 overflow-hidden shadow-sm">
          <div className="px-5 py-3.5 bg-indigo-50/60 border-b border-slate-300 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <ListChecks className="w-4 h-4 text-indigo-700" />
              <h3 className="text-sm font-bold text-slate-900">
                Sayfa 2 · Görev ve FMI Periyotları (Tarihli Excel Tablosu)
              </h3>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSheet2FilterMode('ALL')}
                className={`px-2.5 py-1 text-xs font-medium rounded border transition-colors ${
                  sheet2FilterMode === 'ALL'
                    ? 'bg-indigo-600 text-white border-indigo-600'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                Tüm Personel ({personnelRowsOrdered.length})
              </button>
              {selectedPersonData && (
                <button
                  type="button"
                  onClick={() => setSheet2FilterMode('SELECTED')}
                  className={`px-2.5 py-1 text-xs font-medium rounded border transition-colors ${
                    sheet2FilterMode === 'SELECTED'
                      ? 'bg-indigo-600 text-white border-indigo-600'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  Sadece Seçili: {selectedPersonData.fullName}
                </button>
              )}
            </div>
          </div>

          <div className="overflow-x-auto max-h-[480px]">
            <table className="w-full text-xs border-collapse">
              <thead className="sticky top-0 z-10">
                <tr className="bg-slate-200/90 text-slate-500 font-mono text-[10px] text-center select-none">
                  <th className="py-1 px-1.5 border border-slate-300 w-9">#</th>
                  {(isAllUnits
                    ? ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J']
                    : ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I']
                  ).map(col => (
                    <th key={col} className="py-1 px-2 border border-slate-300 font-semibold">
                      {col}
                    </th>
                  ))}
                </tr>
                <tr className="bg-slate-100 text-slate-800">
                  <th className="py-2 px-1.5 border border-slate-300 bg-slate-200/70 font-mono text-[10px] text-slate-500">
                    1
                  </th>
                  <th className="py-2 px-2.5 border border-slate-300 text-center font-bold">Sıra No</th>
                  {isAllUnits && (
                    <th className="py-2 px-2.5 border border-slate-300 text-center font-bold">Birim</th>
                  )}
                  <th className="py-2 px-3 border border-slate-300 text-left font-bold">Personel Adı</th>
                  <th className="py-2 px-3 border border-slate-300 text-left font-bold">Görevi</th>
                  <th className="py-2 px-3 border border-slate-300 text-left font-bold">Tür</th>
                  <th className="py-2 px-3 border border-slate-300 text-left font-bold">Bölge</th>
                  <th className="py-2 px-3 border border-slate-300 text-left font-bold">Tarih Aralığı</th>
                  <th className="py-2 px-2.5 border border-slate-300 text-center font-bold">Başlangıç</th>
                  <th className="py-2 px-2.5 border border-slate-300 text-center font-bold">Bitiş</th>
                  <th className="py-2 px-2.5 border border-slate-300 text-right font-bold">Gün</th>
                </tr>
              </thead>
              <tbody>
                {sheet2ChronologyRows.map((row, idx) => {
                  const badgeBg =
                    row.kindCode === 'FMI'
                      ? 'bg-purple-50 text-purple-800'
                      : row.kindCode === 'STANDBY'
                      ? 'bg-amber-50 text-amber-800'
                      : row.kindCode === 'SUPPORT'
                      ? 'bg-cyan-50 text-cyan-800'
                      : 'bg-indigo-50 text-indigo-800';
                  return (
                    <tr
                      key={row.key}
                      onClick={() => setSelectedPersonnelId(row.personId)}
                      className={`cursor-pointer hover:bg-indigo-50/50 ${
                        idx % 2 === 1 ? 'bg-slate-50/60' : 'bg-white'
                      }`}
                    >
                      <td className="py-1.5 px-1.5 border border-slate-200 bg-slate-100 font-mono text-[10px] text-slate-500 text-center">
                        {idx + 2}
                      </td>
                      <td className="py-1.5 px-2.5 border border-slate-200 text-center font-mono tabular-nums text-slate-500">
                        {row.orderNo}
                      </td>
                      {isAllUnits && (
                        <td
                          className={`py-1.5 px-2.5 border border-slate-200 text-center font-bold whitespace-nowrap ${UNIT_UI_STYLES[row.unit].badge}`}
                        >
                          {row.unit}
                        </td>
                      )}
                      <td className="py-1.5 px-3 border border-slate-200 font-semibold text-slate-900 whitespace-nowrap">
                        {row.fullName}
                      </td>
                      <td className="py-1.5 px-3 border border-slate-200 text-slate-600 whitespace-nowrap">
                        {row.role}
                      </td>
                      <td className={`py-1.5 px-3 border border-slate-200 font-medium whitespace-nowrap ${badgeBg}`}>
                        {row.kind}
                      </td>
                      <td className="py-1.5 px-3 border border-slate-200 font-medium text-slate-800 whitespace-nowrap">
                        {row.regionName}
                      </td>
                      <td className="py-1.5 px-3 border border-slate-200 font-mono text-slate-700 whitespace-nowrap">
                        {row.dateRangeText}
                      </td>
                      <td className="py-1.5 px-2.5 border border-slate-200 text-center font-mono tabular-nums text-slate-500">
                        {row.startDate}
                      </td>
                      <td className="py-1.5 px-2.5 border border-slate-200 text-center font-mono tabular-nums text-slate-500">
                        {row.endDate}
                      </td>
                      <td className="py-1.5 px-2.5 border border-slate-200 text-right font-mono tabular-nums font-bold text-slate-900">
                        {row.days}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SAYFA 4: Program Takvimi (Günlük Grid Görünümü) */}
      {showSheet4 && allDates.length > 0 && (() => {
        const monthSpans: Array<{ label: string; count: number }> = [];
        allDates.forEach(dt => {
          const d = new Date(dt + 'T00:00:00Z');
          const lbl = d.toLocaleDateString('tr-TR', {
            month: 'long',
            year: 'numeric',
            timeZone: 'UTC',
          });
          const prev = monthSpans[monthSpans.length - 1];
          if (prev && prev.label === lbl) prev.count += 1;
          else monthSpans.push({ label: lbl, count: 1 });
        });

        const gridPalette = [
          'bg-orange-100 text-orange-800',
          'bg-lime-100 text-lime-800',
          'bg-indigo-100 text-indigo-800',
          'bg-fuchsia-100 text-fuchsia-800',
          'bg-rose-100 text-rose-800',
          'bg-teal-100 text-teal-800',
          'bg-violet-100 text-violet-800',
        ];
        const locIdxMap = new Map<string, number>();
        const locNameMap = new Map<string, string>();
        locations.forEach((l, i) => {
          locIdxMap.set(l.id, i);
          locNameMap.set(l.id, l.name);
        });

        const renderGridCard = (
          cardTitle: string,
          unitPersonnel: typeof personnelRowsOrdered,
          keyPrefix: string,
          showStandbyLegend: boolean,
          showSupportLegend: boolean
        ) => {
          if (unitPersonnel.length === 0) return null;
          const dailyFieldCounts = new Array<number>(allDates.length).fill(0);

          const bodyRows = unitPersonnel.map((p, rIdx) => {
            const isSelected = selectedPersonData?.id === p.id;
            const rowBg = isSelected
              ? 'bg-indigo-50'
              : rIdx % 2 === 1
              ? 'bg-slate-50/60'
              : 'bg-white';

            const cells = allDates.map((dt, dIdx) => {
              const a = p.assignments.find(item => dt >= item.startDate && dt <= item.endDate);
              const d = new Date(dt + 'T00:00:00Z');
              const isWk = d.getUTCDay() === 0 || d.getUTCDay() === 6;

              if (!a) {
                if (p.excuseDates.has(dt)) {
                  return (
                    <td
                      key={`${keyPrefix}-${p.id}-${dt}`}
                      title={`Mazeret / İzinli (${dt})`}
                      className="border border-red-300 bg-red-100 text-red-900 text-center font-mono font-bold text-[9.5px] px-1 py-1 min-w-[34px]"
                    >
                      MAZ
                    </td>
                  );
                }
                if (p.plannedLeaveDates.has(dt)) {
                  return (
                    <td
                      key={`${keyPrefix}-${p.id}-${dt}`}
                      title={`Tahmini Yıllık İzin (FMİ Sonrası) (${dt})`}
                      className="border border-emerald-400 bg-emerald-100 text-emerald-900 text-center font-mono font-bold text-[9.5px] px-1 py-1 min-w-[34px]"
                    >
                      İZİN
                    </td>
                  );
                }
                return (
                  <td
                    key={`${keyPrefix}-${p.id}-${dt}`}
                    title={`${ankaraLabel} (${dt})`}
                    className={`border border-slate-200 text-center font-mono text-[10px] px-1 py-1 min-w-[34px] ${
                      isWk ? 'bg-slate-100 text-slate-300' : 'bg-white text-slate-300'
                    }`}
                  >
                    ·
                  </td>
                );
              }

              if (a.type === 'FMI') {
                return (
                  <td
                    key={`${keyPrefix}-${p.id}-${dt}`}
                    title={`FMI Dinlenme (${dt})`}
                    className="border border-purple-200 bg-purple-100 text-purple-900 text-center font-mono font-bold text-[9.5px] px-1 py-1 min-w-[34px]"
                  >
                    FMI
                  </td>
                );
              }

              dailyFieldCounts[dIdx] += 1;
              const locName = (a.locationId && locNameMap.get(a.locationId)) || 'GÖR';
              const lowerLbl = locName.toLocaleLowerCase('tr');

              if (a.isSupportDuty) {
                const code = `${getShortLocationCode(locName)}*`;
                return (
                  <td
                    key={`${keyPrefix}-${p.id}-${dt}`}
                    title={`${locName} (${supportBarLabel}) (${dt})`}
                    className="border border-cyan-300 bg-cyan-100 text-cyan-900 text-center font-mono font-bold text-[9.5px] px-1 py-1 min-w-[34px]"
                  >
                    {code}
                  </td>
                );
              }

              if (a.locationId && isBell429StandbyRegion({ id: a.locationId, name: locName })) {
                const code = lowerLbl.includes('1') ? 'AB1' : lowerLbl.includes('2') ? 'AB2' : 'AB';
                return (
                  <td
                    key={`${keyPrefix}-${p.id}-${dt}`}
                    title={`${locName} (${dt})`}
                    className="border border-amber-200 bg-amber-100 text-amber-900 text-center font-mono font-bold text-[9.5px] px-1 py-1 min-w-[34px]"
                  >
                    {code}
                  </td>
                );
              }

              const code = getShortLocationCode(locName);
              const cIdx = (a.locationId ? locIdxMap.get(a.locationId) : undefined) ?? 0;
              return (
                <td
                  key={`${keyPrefix}-${p.id}-${dt}`}
                  title={`${locName} (${dt})`}
                  className={`border border-slate-200 text-center font-mono font-bold text-[9.5px] px-1 py-1 min-w-[34px] ${
                    gridPalette[cIdx % gridPalette.length]
                  }`}
                >
                  {code}
                </td>
              );
            });

            return (
              <tr
                key={`${keyPrefix}-grid-${p.id}`}
                onClick={() => setSelectedPersonnelId(p.id)}
                className={`cursor-pointer hover:bg-indigo-50/40 ${rowBg}`}
              >
                <td
                  className={`py-1.5 px-2 border border-slate-200 w-10 min-w-[40px] text-center font-mono tabular-nums text-slate-500 sticky left-0 z-10 ${rowBg}`}
                >
                  {p.orderNo}
                </td>
                <td
                  className={`py-1.5 px-3 border border-slate-200 min-w-[195px] font-semibold text-slate-900 whitespace-nowrap sticky left-[40px] z-10 shadow-[2px_0_4px_-2px_rgba(0,0,0,0.06)] ${rowBg}`}
                >
                  {p.fullName}
                </td>
                <td className="py-1.5 px-2.5 border border-slate-200 min-w-[140px] text-slate-600 whitespace-nowrap">
                  {p.role}
                </td>
                {cells}
              </tr>
            );
          });

          const isAt802Card =
            keyPrefix.includes('AT-802') ||
            (!isAllUnits && department === 'AT-802') ||
            (unitPersonnel.length > 0 && unitPersonnel.every(p => p.unit === 'AT-802'));

          return (
            <div key={keyPrefix} className="bg-white rounded-xl border border-slate-300 overflow-hidden shadow-sm">
              <div className="px-5 py-3.5 bg-slate-100 border-b border-slate-300 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Grid3X3 className="w-4 h-4 text-slate-800" />
                  <h3 className="text-sm font-bold text-slate-900">
                    {cardTitle}
                  </h3>
                </div>
                <span className="text-[11px] text-slate-600">
                  {[
                    ...(showStandbyLegend ? ['AB1/AB2: Ankara Bekleme'] : []),
                    ...(showSupportLegend ? [`* : ${supportBarLabel}`] : []),
                    'FMI: Dinlenme',
                    isAt802Card
                      ? 'Tahmini Yıllık İzin: Ankara mesaide kalan toplam gün sayısı'
                      : 'İZİN: Tahmini Yıllık İzin (FMİ Sonrası)',
                    `· : ${ankaraLabel}`,
                  ].join(' · ')}
                </span>
              </div>

              <div className="relative overflow-x-auto max-h-[540px]">
                {isAt802Card && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none select-none sticky left-0 top-0 z-10 h-0 overflow-visible"
                  >
                    <div className="flex items-center justify-center w-full min-h-[260px] pt-24">
                      <span className="-rotate-12 text-center text-sm md:text-lg font-extrabold tracking-wide text-emerald-800/15 uppercase whitespace-nowrap px-6">
                        AT802 personellerinin Ankara mesaideki alanları tahmini izne dönüştürülebilir sayı olarak değerlendirilebilir.
                      </span>
                    </div>
                  </div>
                )}
                <table className="w-full text-xs border-collapse font-sans">
                  <thead className="sticky top-0 z-20">
                    <tr className="bg-slate-100 text-slate-800">
                      <th
                        rowSpan={3}
                        className="py-2 px-2 border border-slate-300 w-10 min-w-[40px] text-center font-bold sticky left-0 z-30 bg-slate-100"
                      >
                        Sıra
                      </th>
                      <th
                        rowSpan={3}
                        className="py-2 px-3 border border-slate-300 text-left font-bold min-w-[195px] sticky left-[40px] z-30 bg-slate-100 shadow-[2px_0_4px_-2px_rgba(0,0,0,0.08)]"
                      >
                        Personel Adı
                      </th>
                      <th
                        rowSpan={3}
                        className="py-2 px-2.5 border border-slate-300 text-left font-bold min-w-[140px] bg-slate-100 whitespace-nowrap"
                      >
                        Görevi
                      </th>
                      {monthSpans.map((span, idx) => (
                        <th
                          key={`${keyPrefix}-${span.label}-${idx}`}
                          colSpan={span.count}
                          className={`py-1 px-2 border border-slate-300 text-center font-bold text-[11px] whitespace-nowrap ${
                            idx % 2 === 0
                              ? 'bg-indigo-100/80 text-indigo-950'
                              : 'bg-sky-100/80 text-sky-950'
                          }`}
                        >
                          {span.label.toLocaleUpperCase('tr')}
                        </th>
                      ))}
                    </tr>
                    <tr className="bg-slate-50 text-[10px]">
                      {allDates.map(dt => {
                        const d = new Date(dt + 'T00:00:00Z');
                        const isWk = d.getUTCDay() === 0 || d.getUTCDay() === 6;
                        return (
                          <th
                            key={`${keyPrefix}-d-${dt}`}
                            className={`py-1 px-1 border border-slate-300 font-mono font-bold text-center min-w-[34px] ${
                              isWk ? 'bg-red-50 text-red-600' : 'bg-slate-50 text-slate-800'
                            }`}
                          >
                            {d.getUTCDate()}
                          </th>
                        );
                      })}
                    </tr>
                    <tr className="bg-slate-50 text-[9px]">
                      {allDates.map(dt => {
                        const d = new Date(dt + 'T00:00:00Z');
                        const isWk = d.getUTCDay() === 0 || d.getUTCDay() === 6;
                        const wd = d
                          .toLocaleDateString('tr-TR', { weekday: 'short', timeZone: 'UTC' })
                          .slice(0, 3);
                        return (
                          <th
                            key={`${keyPrefix}-w-${dt}`}
                            className={`py-0.5 px-1 border border-slate-300 font-normal text-center min-w-[34px] ${
                              isWk ? 'bg-red-50 text-red-500' : 'bg-slate-50 text-slate-500'
                            }`}
                          >
                            {wd}
                          </th>
                        );
                      })}
                    </tr>
                  </thead>
                  <tbody>{bodyRows}</tbody>
                  <tfoot>
                    <tr className="bg-slate-100 font-bold text-slate-900 border-t-2 border-slate-300">
                      <td className="py-2 px-2 border border-slate-300 w-10 min-w-[40px] text-center sticky left-0 z-10 bg-slate-100">
                        Σ
                      </td>
                      <td className="py-2 px-3 border border-slate-300 min-w-[195px] sticky left-[40px] z-10 bg-slate-100 shadow-[2px_0_4px_-2px_rgba(0,0,0,0.06)]">
                        GÜNLÜK SAHADAKİ PERSONEL
                      </td>
                      <td className="py-2 px-2.5 border border-slate-300 text-slate-600 font-normal whitespace-nowrap">
                        {unitPersonnel.length} Kadro
                      </td>
                      {dailyFieldCounts.map((cnt, i) => (
                        <td
                          key={`${keyPrefix}-cnt-${allDates[i]}`}
                          className="py-2 px-1 border border-slate-300 text-center font-mono tabular-nums text-[10px] bg-indigo-50 text-indigo-900"
                        >
                          {cnt}
                        </td>
                      ))}
                    </tr>
                    {(() => {
                      type PresenceTrackRow = Pick<ExcelPersonStat, 'id' | 'fullName' | 'role' | 'assignments'>;
                      const trackDefs: Array<{ id: string; label: string; memberRows: PresenceTrackRow[] }> = [];
                      const unitById = new Map<string, PresenceTrackRow>();
                      unitPersonnel.forEach(p => unitById.set(p.id, p));

                      (conditions.ankaraPairRules || []).forEach(rule => {
                        const pA = unitById.get(rule.personAId);
                        const pB = unitById.get(rule.personBId);
                        if (!pA || !pB || pA.id === pB.id) return;
                        trackDefs.push({
                          id: `pair-${rule.id}`,
                          label: rule.label?.trim() || `${pA.fullName} / ${pB.fullName}`,
                          memberRows: [pA, pB],
                        });
                      });

                      if (conditions.requireSecondaryRoleAnkaraPresence !== false) {
                        const secRows = unitPersonnel.filter(
                          p => p.role.trim() !== '' && !STANDARD_PLAIN_ROLES.has(p.role)
                        );
                        if (secRows.length >= 2) {
                          trackDefs.push({
                            id: 'sec-group',
                            label: 'İkincil Sorumluluk Grubu (En az 1 Ankara)',
                            memberRows: secRows,
                          });
                        }
                      }

                      if (
                        personnelType === 'Uçuş Teknisyeni' &&
                        conditions.requireTechMaintenanceAnkaraRotation !== false
                      ) {
                        const maintRows = unitPersonnel.filter(p => TECH_MAINTENANCE_ROLES.has(p.role));
                        if (maintRows.length >= 2) {
                          trackDefs.push({
                            id: 'maint-group',
                            label: 'Bakım / Hat Bakım Grubu (En az 1 Ankara)',
                            memberRows: maintRows,
                          });
                        }
                      }

                      return trackDefs.map(def => {
                        let okDays = 0;
                        const dayStates = allDates.map(dt => {
                          const inAnkara: string[] = [];
                          def.memberRows.forEach(m => {
                            const occ = m.assignments.find(a => a.startDate <= dt && a.endDate >= dt);
                            if (!occ) {
                              inAnkara.push(m.fullName);
                            } else if (occ.type === 'GOREV' && occ.locationId) {
                              const loc = locations.find(l => l.id === occ.locationId);
                              if (loc && isBell429StandbyRegion(loc)) inAnkara.push(m.fullName);
                            }
                          });
                          const ok = inAnkara.length > 0;
                          if (ok) okDays += 1;
                          return { ok, inAnkara };
                        });

                        return (
                          <tr key={`${keyPrefix}-trk-${def.id}`} className="text-[10px]">
                            <td className="py-1.5 px-2 border border-slate-300 text-center sticky left-0 z-10 bg-emerald-50 font-bold text-emerald-800">
                              AK
                            </td>
                            <td className="py-1.5 px-3 border border-slate-300 sticky left-[40px] z-10 bg-emerald-50 font-semibold text-slate-800 truncate max-w-[220px]">
                              {def.label}
                            </td>
                            <td
                              className={`py-1.5 px-2.5 border border-slate-300 font-mono font-bold whitespace-nowrap ${
                                okDays === allDates.length
                                  ? 'bg-emerald-50 text-emerald-800'
                                  : 'bg-red-50 text-red-700'
                              }`}
                            >
                              {okDays}/{allDates.length}G
                            </td>
                            {dayStates.map((st, idx) => (
                              <td
                                key={`${keyPrefix}-trk-${def.id}-${allDates[idx]}`}
                                title={
                                  st.ok
                                    ? `${allDates[idx]} · Ankara'da: ${st.inAnkara.join(', ')}`
                                    : `${allDates[idx]} · EKSİK! Kimse Ankara'da değil`
                                }
                                className={`py-1 px-0.5 border border-slate-300 text-center font-bold ${
                                  st.ok
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : 'bg-red-100 text-red-700'
                                }`}
                              >
                                {st.ok ? '✓' : '✗'}
                              </td>
                            ))}
                          </tr>
                        );
                      });
                    })()}
                  </tfoot>
                </table>
              </div>
              {isAt802Card && (
                <div className="px-5 py-2.5 bg-emerald-50 border-t border-emerald-200 text-xs text-emerald-900">
                  <strong>Not:</strong> AT802 personellerinin Ankara mesaideki alanları tahmini izne dönüştürülebilir sayı olarak değerlendirilebilir.
                </div>
              )}
            </div>
          );
        };

        if (isAllUnits) {
          return (
            <div className="space-y-6">
              {unitSections.map(sec =>
                renderGridCard(
                  `Sayfa 4 · ${sec.unit} · Program Takvimi (Sezonluk Günlük Grid)`,
                  sec.unitPersonnel,
                  `grid-unit-${sec.unit}`,
                  sec.unitHasStandby,
                  hasSupportDuties && sec.unit === 'Bell-429'
                )
              )}
            </div>
          );
        }

        return renderGridCard(
          'Sayfa 4 · Program Takvimi (Sezonluk Günlük Grid)',
          personnelRowsOrdered,
          'grid-single',
          hasStandbyLocations,
          hasSupportDuties && department === 'Bell-429'
        );
      })()}

      {/* SAYFA 5: Yangın Sezonu Haftalık Planlar */}
      {showSheet5 && allDates.length > 0 && (() => {
        const weekLocHeaderPalette = [
          'bg-orange-100 text-orange-900',
          'bg-lime-100 text-lime-900',
          'bg-indigo-100 text-indigo-900',
          'bg-fuchsia-100 text-fuchsia-900',
          'bg-rose-100 text-rose-900',
          'bg-teal-100 text-teal-900',
          'bg-violet-100 text-violet-900',
          'bg-blue-100 text-blue-900',
        ];
        const wkStartLabel =
          WEEKDAY_OPTIONS.find(w => w.value === (conditions.dutyStartDayOfWeek ?? 4))?.label ||
          'Perşembe';
        const fmtDot = (ds: string) => {
          const [y, m, d] = ds.split('-');
          return `${d}.${m}.${y}`;
        };
        const seasonRangeLabel =
          allDates.length > 0
            ? `${fmtDot(allDates[0])} – ${fmtDot(allDates[allDates.length - 1])}`
            : '';

        const renderWeeklyPlanCard = (
          cardTitle: string,
          unitWeeklyRows: WeeklyPlanRowData[],
          unitFieldLocs: Location[],
          unitHasStandby: boolean,
          keyPrefix: string,
          headerClass = 'bg-indigo-950 text-white border-indigo-900'
        ) => {
          if (unitWeeklyRows.length === 0) return null;
          const secondaryRoles = unitWeeklyRows[0].secondaryRoleAnkaraGroups.map(g => g.role);
          const totalGapByRole = new Map<string, number>();
          secondaryRoles.forEach(rName => {
            const totalMissing = unitWeeklyRows.reduce((sum, wk) => {
              const g = wk.secondaryRoleAnkaraGroups.find(item => item.role === rName);
              return sum + (g ? g.missingDaysCount : wk.daysCount);
            }, 0);
            totalGapByRole.set(rName, totalMissing);
          });
          return (
            <div key={keyPrefix} className="bg-white rounded-xl border border-slate-300 overflow-hidden shadow-sm">
              {/* Row 1 Banner (matches Excel A1:lastCol) */}
              <div className={`px-5 py-3 border-b flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${headerClass}`}>
                <div className="flex items-center gap-2">
                  <Calendar className="w-4 h-4 opacity-85 shrink-0" />
                  <h3 className="text-sm font-bold">{cardTitle}</h3>
                </div>
                <button
                  type="button"
                  onClick={handleDownloadStatisticsExcel}
                  className="inline-flex items-center gap-1.5 px-3 py-1 bg-white/15 hover:bg-white/25 text-white border border-white/25 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  Excel&apos;e İndir
                </button>
              </div>
              {/* Row 2 Subtitle Strip (matches Excel A2:lastCol) */}
              <div className="px-5 py-2 bg-indigo-50 border-b border-indigo-200 flex flex-wrap items-center justify-between gap-2 text-[11px] italic text-indigo-950">
                <span>
                  Sezon: {seasonRangeLabel} ({allDates.length} Gün) &nbsp;|&nbsp; {wkStartLabel} Başlangıçlı Haftalık Görev Dağılımı · Görevdekiler · İzindekiler (FMI) · Mesaidekiler (Ankara)
                  {secondaryRoles.length > 0 ? ' · Özel Sorumluluk (Ankara)' : ''}
                </span>
                <span className="not-italic font-mono font-semibold text-indigo-800">
                  {unitWeeklyRows.length} Hafta
                </span>
              </div>

              <div className="overflow-x-auto max-h-[75vh]">
                <table className="w-full text-xs border-collapse font-sans">
                  <thead className="sticky top-0 z-20">
                    <tr>
                      <th className="py-2.5 px-3 border border-slate-300 bg-slate-200 text-slate-900 text-center font-bold min-w-[185px] sticky left-0 z-30 shadow-[2px_0_4px_-2px_rgba(0,0,0,0.08)]">
                        Yangın Sezonu Haftaları
                      </th>
                      {unitFieldLocs.map((loc, idx) => (
                        <th
                          key={`${keyPrefix}-w5-h-${loc.id}`}
                          className={`py-2.5 px-3 border border-slate-300 text-center font-bold min-w-[200px] ${
                            weekLocHeaderPalette[idx % weekLocHeaderPalette.length]
                          }`}
                        >
                          {loc.name}
                        </th>
                      ))}
                      {unitHasStandby && (
                        <th className="py-2.5 px-3 border border-slate-300 bg-amber-100 text-amber-900 text-center font-bold min-w-[215px]">
                          Ankara Bekleme (AB1 / AB2)
                        </th>
                      )}
                      <th className="py-2.5 px-3 border border-slate-300 bg-purple-100 text-purple-950 text-center font-bold min-w-[210px]">
                        İzindekiler (FMI)
                      </th>
                      <th className="py-2.5 px-3 border border-slate-300 bg-emerald-100 text-emerald-900 text-center font-bold min-w-[260px]">
                        Ankara&apos;da Mesaide Müsait Olanlar
                      </th>
                      {secondaryRoles.map(roleName => (
                        <th
                          key={`${keyPrefix}-w5-role-h-${roleName}`}
                          className="py-2.5 px-3 border border-slate-300 bg-teal-100 text-teal-950 text-center font-bold min-w-[190px]"
                        >
                          <div>{roleName}</div>
                          <div className="text-[10px] font-semibold opacity-85">(Ankara&apos;da Olanlar)</div>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {unitWeeklyRows.map((wk, wIdx) => {
                      const rowBg = wk.isOpening || wIdx % 2 === 1 ? 'bg-slate-50/70' : 'bg-white';
                      return (
                        <tr key={`${keyPrefix}-${wk.weekKey}`} className={rowBg}>
                          <td
                            className={`py-2.5 px-3 border border-slate-200 text-center align-middle sticky left-0 z-10 shadow-[2px_0_4px_-2px_rgba(0,0,0,0.06)] ${
                              wk.isOpening ? 'bg-slate-200/80' : 'bg-slate-100'
                            }`}
                          >
                            <div className="font-bold text-slate-900">{wk.title}</div>
                            <div className="text-[11px] font-mono tabular-nums text-slate-700 mt-0.5">
                              {wk.dotRangeText}
                            </div>
                            <div className="text-[10px] text-slate-500 mt-0.5">
                              ({wk.weekdaySpanText})
                            </div>
                            <div className="text-[10px] font-mono font-semibold text-slate-600 mt-1 flex items-center justify-center gap-1.5">
                              <span className="text-indigo-700">G:{wk.onDutyCount}</span>
                              <span>·</span>
                              <span className="text-purple-700">İ:{wk.onLeaveCount}</span>
                              <span>·</span>
                              <span className="text-emerald-700">M:{wk.atOfficeCount}</span>
                            </div>
                          </td>

                          {unitFieldLocs.map(loc => {
                            const entries = wk.byLocation[loc.id] || [];
                            return (
                              <td
                                key={`${keyPrefix}-${wk.weekKey}-${loc.id}`}
                                className="py-2 px-3 border border-slate-200 align-top"
                              >
                                {entries.length === 0 ? (
                                  <div className="text-center text-slate-400 py-1">—</div>
                                ) : (
                                  <div className="space-y-1">
                                    {entries.map((e, eIdx) => (
                                      <div
                                        key={`${keyPrefix}-${wk.weekKey}-${loc.id}-${eIdx}`}
                                        className="text-slate-800 font-medium leading-snug"
                                      >
                                        <span>{e.fullName}</span>
                                        {e.suffix && (
                                          <span
                                            className={`ml-1 text-[10.5px] font-normal ${
                                              e.isSupportDuty ? 'text-cyan-700 font-semibold' : 'text-slate-500'
                                            }`}
                                          >
                                            {e.suffix}
                                          </span>
                                        )}
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </td>
                            );
                          })}

                          {unitHasStandby && (
                            <td className="py-2 px-3 border border-slate-200 align-top bg-amber-50/40">
                              {wk.standbyEntries.length === 0 ? (
                                <div className="text-center text-slate-400 py-1">—</div>
                              ) : (
                                <div className="space-y-1">
                                  {wk.standbyEntries.map((sb, sIdx) => (
                                    <div
                                      key={`${keyPrefix}-${wk.weekKey}-sb-${sIdx}`}
                                      className="text-amber-950 font-medium leading-snug"
                                    >
                                      <span className="inline-block px-1 py-0.5 mr-1 text-[10px] font-bold rounded bg-amber-200/80 text-amber-900 font-mono">
                                        {sb.abTag}
                                      </span>
                                      <span>{sb.fullName}</span>
                                      {sb.dateNote && (
                                        <span className="ml-1 text-[10.5px] font-normal text-amber-800/80">
                                          {sb.dateNote}
                                        </span>
                                      )}
                                    </div>
                                  ))}
                                </div>
                              )}
                            </td>
                          )}

                          <td className="py-2 px-3 border border-slate-200 align-top bg-purple-50/40">
                            {wk.onLeaveEntries.length === 0 ? (
                              <div className="text-center text-slate-400 py-1">—</div>
                            ) : (
                              <div className="space-y-1">
                                <div className="text-[10px] font-bold uppercase tracking-wide text-purple-700">
                                  {wk.onLeaveCount} kişi izinde
                                </div>
                                {wk.onLeaveEntries.map((lv, lIdx) => (
                                  <div
                                    key={`${keyPrefix}-${wk.weekKey}-lv-${lIdx}`}
                                    className="text-purple-950 font-medium leading-snug"
                                  >
                                    <span>{lv.fullName}</span>
                                    {lv.secondaryRole && (
                                      <span className="ml-1 text-[10px] text-purple-700">
                                        ({lv.secondaryRole})
                                      </span>
                                    )}
                                    <span className="ml-1 text-[10px] font-mono text-purple-700/90">
                                      [{lv.rangeText} · {lv.daysCount}G]
                                    </span>
                                  </div>
                                ))}
                              </div>
                            )}
                          </td>

                          <td className="py-2 px-3 border border-slate-200 align-top bg-emerald-50/50">
                            {wk.fullWeekAvailable.length === 0 && wk.partialWeekAvailable.length === 0 ? (
                              <div className="text-slate-400 italic py-1">Müsait personel yok</div>
                            ) : (
                              <div className="space-y-1">
                                <div className="text-[10px] font-bold uppercase tracking-wide text-emerald-700">
                                  {wk.atOfficeCount} kişi mesaide
                                </div>
                                {wk.fullWeekAvailable.map((av, aIdx) => (
                                  <div
                                    key={`${keyPrefix}-${wk.weekKey}-av-${aIdx}`}
                                    className="text-emerald-950 font-medium leading-snug"
                                  >
                                    <span>{av.fullName}</span>
                                    {av.secondaryRole && (
                                      <span className="ml-1 text-[10.5px] font-semibold text-emerald-700">
                                        ({av.secondaryRole})
                                      </span>
                                    )}
                                  </div>
                                ))}
                                {wk.partialWeekAvailable.length > 0 && (
                                  <div className={wk.fullWeekAvailable.length > 0 ? 'pt-1.5 mt-1.5 border-t border-emerald-200/80 space-y-1' : 'space-y-1'}>
                                    {wk.fullWeekAvailable.length > 0 && (
                                      <div className="text-[10px] font-semibold uppercase tracking-wide text-emerald-700/80">
                                        — Kısmi Gün Müsait —
                                      </div>
                                    )}
                                    {wk.partialWeekAvailable.map((av, pIdx) => (
                                      <div
                                        key={`${keyPrefix}-${wk.weekKey}-pav-${pIdx}`}
                                        className="text-emerald-900/90 text-[11px] leading-snug"
                                      >
                                        <span>• {av.fullName}</span>
                                        {av.secondaryRole && (
                                          <span className="ml-1 font-medium text-emerald-700">
                                            ({av.secondaryRole})
                                          </span>
                                        )}
                                        {av.rangeText && (
                                          <span className="ml-1 text-slate-600">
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

                          {secondaryRoles.map(roleName => {
                            const grp = wk.secondaryRoleAnkaraGroups.find(g => g.role === roleName);
                            const hasGap = !grp || grp.missingDaysCount > 0;
                            return (
                              <td
                                key={`${keyPrefix}-${wk.weekKey}-role-${roleName}`}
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
                                        key={`${keyPrefix}-${wk.weekKey}-role-${roleName}-${mIdx}`}
                                        className={`font-medium leading-snug ${
                                          m.isB60Support
                                            ? 'bg-amber-200/90 text-amber-950 px-1.5 py-0.5 rounded border border-amber-300'
                                            : 'text-teal-950'
                                        }`}
                                      >
                                        <span>{m.displayName || m.fullName}</span>
                                        {!m.isFullWeek && (
                                          <span className="ml-1 text-[10px] font-mono text-slate-700">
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
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="bg-slate-100 font-bold text-slate-800 border-t-2 border-slate-300 text-[11px]">
                      <td className="py-2 px-3 border border-slate-300 text-center sticky left-0 z-10 bg-slate-200">
                        Σ {unitWeeklyRows.length} Hafta
                      </td>
                      {unitFieldLocs.map(loc => {
                        const coveredWks = unitWeeklyRows.filter(
                          wk => (wk.byLocation[loc.id] || []).length > 0
                        ).length;
                        return (
                          <td
                            key={`${keyPrefix}-foot-${loc.id}`}
                            className="py-2 px-3 border border-slate-300 text-center font-mono text-slate-700"
                          >
                            {coveredWks}/{unitWeeklyRows.length} hafta dolu
                          </td>
                        );
                      })}
                      {unitHasStandby && (
                        <td className="py-2 px-3 border border-slate-300 text-center font-mono text-amber-800 bg-amber-50/70">
                          {unitWeeklyRows.filter(wk => wk.standbyEntries.length > 0).length}/{unitWeeklyRows.length} hafta dolu
                        </td>
                      )}
                      <td className="py-2 px-3 border border-slate-300 text-center font-mono text-purple-800 bg-purple-50/70">
                        {unitWeeklyRows.filter(wk => wk.onLeaveEntries.length > 0).length} haftada FMI
                      </td>
                      <td className="py-2 px-3 border border-slate-300 text-center font-mono text-emerald-800 bg-emerald-50/70">
                        Ort.{' '}
                        {(
                          unitWeeklyRows.reduce((s, wk) => s + wk.atOfficeCount, 0) /
                          Math.max(1, unitWeeklyRows.length)
                        ).toFixed(1)}{' '}
                        kişi/hafta
                      </td>
                      {secondaryRoles.map(roleName => {
                        const missingTotal = totalGapByRole.get(roleName) || 0;
                        return (
                          <td
                            key={`${keyPrefix}-foot-role-${roleName}`}
                            className={`py-2 px-3 border border-slate-300 text-center font-mono ${
                              missingTotal === 0
                                ? 'bg-teal-50 text-teal-800'
                                : 'bg-red-50 text-red-700'
                            }`}
                          >
                            {missingTotal === 0 ? 'Tamamı Uygun' : `${missingTotal}G Eksik`}
                          </td>
                        );
                      })}
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          );
        };

        if (isAllUnits) {
          return (
            <div className="space-y-6">
              {unitSections.map(sec =>
                renderWeeklyPlanCard(
                  `Sayfa 5 · ${sec.unit} · Yangın Sezonu Haftalık Planlar`,
                  sec.unitWeeklyPlanRows,
                  sec.unitFieldLocations,
                  sec.unitHasStandby,
                  `wk-unit-${sec.unit}`,
                  UNIT_UI_STYLES[sec.unit].head
                )
              )}
            </div>
          );
        }

        return renderWeeklyPlanCard(
          'Sayfa 5 · Yangın Sezonu Haftalık Planlar',
          weeklyPlanRows,
          fieldLocations,
          hasStandbyLocations,
          'wk-single'
        );
      })()}
    </div>
  );
};

export default Dashboard;