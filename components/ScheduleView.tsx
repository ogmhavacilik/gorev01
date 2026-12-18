import React, { useState, useMemo } from 'react';
import {
  RosterAssignment,
  Location,
  Personnel,
  AssignmentType,
  DepartmentType,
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
} from 'lucide-react';
import { ROLE_COLORS, getShortLocationCode, isBell429StandbyRegion } from '../constants/planningConfig';

interface ScheduleViewProps {
  department: DepartmentType;
  personnelType: PersonnelType;
  conditions: PlanningConditions;
  assignments: RosterAssignment[];
  locations: Location[];
  personnel: Personnel[];
  onSwapAssignments?: (sourceId: string, targetPersonId: string, targetDate: string) => void;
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

const ScheduleView: React.FC<ScheduleViewProps> = ({
  department,
  personnelType,
  conditions,
  assignments,
  locations,
  personnel,
  onSwapAssignments,
}) => {
  const [weekOffset, setWeekOffset] = useState(0);
  const [isSwapMode, setIsSwapMode] = useState(false);
  const [selectedSwapId, setSelectedSwapId] = useState<string | null>(null);

  const hasBell429Context =
    department === 'Bell-429' ||
    department === 'TÜMÜ' ||
    locations.some(isBell429StandbyRegion);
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
    let min = new Date((conditions.startDate || '2026-05-01') + 'T00:00:00Z');
    let max = new Date((conditions.endDate || '2026-11-15') + 'T00:00:00Z');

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

  if (assignments.length === 0) return null;

  const DAYS_TO_SHOW = 14;
  const startIndex = weekOffset * 7;
  const safeStartIndex = Math.min(startIndex, Math.max(0, allDates.length - DAYS_TO_SHOW));
  const visibleDates = allDates.slice(safeStartIndex, safeStartIndex + DAYS_TO_SHOW);

  const hasNext = safeStartIndex + DAYS_TO_SHOW < allDates.length;
  const hasPrev = weekOffset > 0;

  const getStatusForPerson = (personId: string, dateStr: string) => {
    const assignment = assignments.find(
      a => a.personnelId === personId && dateStr >= a.startDate && dateStr <= a.endDate
    );

    if (assignment) {
      const loc = locations.find(l => l.id === assignment.locationId);
      return {
        id: assignment.id || null,
        type: assignment.type || 'GOREV',
        label: loc ? loc.name : assignment.type === 'FMI' ? 'FMI' : 'GÖREV',
        locationId: assignment.locationId,
        isSupportDuty: Boolean(assignment.isSupportDuty),
      };
    }

    return {
      id: null,
      type: 'ANKARA' as AssignmentType,
      label: hasBell429Context ? 'Ankara Bekleme' : 'ANKARA',
      isSupportDuty: false,
    };
  };

  const sortedPersonnel = [...personnel].sort((a, b) => a.orderNo - b.orderNo);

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
    let csvContent = 'Sıra No;Personel Adı;Görevi;' + allDates.join(';') + '\n';

    sortedPersonnel.forEach(p => {
      let row = `"${p.orderNo}";"${p.name}";"${p.role}"`;
      allDates.forEach(date => {
        const status = getStatusForPerson(p.id, date);
        row += `;"${status.label}"`;
      });
      csvContent += row + '\n';
    });

    const safeType = personnelType === 'Pilot' ? 'Pilot' : 'Teknisyen';
    const safeDept = department === 'TÜMÜ' ? 'Tum_Birimler' : department;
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
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 bg-white p-4 rounded-xl border border-slate-200 no-print">
        <div>
          <h3 className="font-semibold text-slate-900 flex items-center gap-2 text-sm">
            <Calendar className="w-4 h-4 text-indigo-600" />
            Personel Görev Takvimi
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            {department} · {personnelType} · {locations.length} Bölge
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onSwapAssignments && (
            <button
              type="button"
              onClick={() => {
                setIsSwapMode(!isSwapMode);
                setSelectedSwapId(null);
              }}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-colors border whitespace-nowrap shrink-0 ${
                isSwapMode
                  ? 'bg-amber-100 text-amber-800 border-amber-300'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              }`}
            >
              <ArrowLeftRight className="w-3.5 h-3.5" />
              {isSwapMode ? 'Değişim Modu Aktif' : 'Görev Değiştir'}
            </button>
          )}

          <button
            type="button"
            onClick={handleDownloadCSV}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Excel / CSV
          </button>
          <button
            type="button"
            onClick={handlePrint}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Printer className="w-3.5 h-3.5" />
            Yazdır
          </button>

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
        </div>
      </div>

      {/* Location Legend */}
      <div className="flex flex-wrap items-center gap-3 px-1 text-xs text-slate-600 no-print">
        {locations.map(loc => (
          <div key={loc.id} className="flex items-center gap-1.5">
            <span
              className={`inline-block w-3 h-3 rounded-sm border ${getLocationStyle(loc.id)}`}
            />
            <span className="font-medium">{loc.name}</span>
          </div>
        ))}
        <span className="text-slate-300">|</span>
        {hasSupportDuties && (
          <div className="flex items-center gap-1.5">
            <span className="inline-block w-3 h-3 rounded-sm border bg-cyan-100 border-cyan-500" />
            <span className="font-medium text-cyan-800">Bell-429 Dış Görev Destekleme</span>
          </div>
        )}
        <div className="flex items-center gap-1.5">
          <span className="inline-block w-3 h-3 rounded-sm border bg-purple-200 border-purple-300" />
          <span>FMI Dinlenme</span>
        </div>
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
        className="bg-white rounded-xl border border-slate-200 overflow-hidden print:border-0"
      >
        <div className="overflow-x-auto print-full-width">
          <table className="w-full text-sm border-collapse">
            <thead>
              <tr>
                <th className="p-3 bg-slate-50 border-b border-slate-200 text-left font-semibold text-slate-700 min-w-[220px] sticky left-0 z-10 border-r">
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
              {sortedPersonnel.map(p => (
                <tr key={p.id} className="border-b border-slate-100 last:border-0 hover:bg-slate-50/50">
                  <td className="p-2.5 border-r border-slate-200 bg-white sticky left-0 z-10">
                    <div className="flex items-baseline gap-2">
                      <span className="text-xs font-mono tabular-nums text-slate-400">
                        {String(p.orderNo).padStart(2, '0')}
                      </span>
                      <span className="text-xs font-semibold text-slate-900 truncate">{p.name}</span>
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5 pl-6 truncate">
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
                      <span className="mx-1 text-slate-300">·</span>
                      <span className="font-mono tabular-nums">{p.workloadFactor}</span>
                    </div>
                  </td>
                  {visibleDates.map(date => {
                    const status = getStatusForPerson(p.id, date);
                    const d = new Date(date + 'T00:00:00Z');
                    const isWeekend = d.getUTCDay() === 0 || d.getUTCDay() === 6;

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
                        break;
                      }
                      case 'FMI':
                        styleClass = 'bg-purple-200 text-purple-900 border-purple-300 font-bold';
                        cellContent = 'FMI';
                        break;
                      case 'ANKARA':
                      default:
                        styleClass = isWeekend
                          ? 'bg-slate-100 text-slate-300'
                          : 'bg-white text-slate-300';
                        cellContent = 'ANK';
                        break;
                    }

                    const isSelected = selectedSwapId && status.id === selectedSwapId;
                    const canClick = isSwapMode;

                    return (
                      <td
                        key={`${p.id}-${date}`}
                        className={`p-0.5 border-r border-slate-100 last:border-r-0 align-middle text-center h-11 ${
                          isWeekend && status.type === 'ANKARA' ? 'bg-slate-50/30' : ''
                        }`}
                        onClick={() => handleCellClick(p.id, date, status.id)}
                      >
                        <div
                          title={`${status.label}${
                            status.isSupportDuty ? ' (Bell-429 Dış Görev Destekleme)' : ''
                          } (${date})`}
                          className={`h-full w-full flex items-center justify-center text-[10px] font-mono font-semibold rounded border transition-all ${styleClass} ${
                            status.type === 'ANKARA' ? 'border-transparent font-normal' : ''
                          } ${canClick ? 'cursor-pointer hover:opacity-80' : ''} ${
                            isSelected ? 'ring-2 ring-indigo-600 ring-offset-1 z-10' : ''
                          }`}
                        >
                          {status.type === 'ANKARA' ? '·' : cellContent}
                        </div>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

export default ScheduleView;