import React, { useState, useEffect, useMemo } from 'react';
import {
  Users,
  Play,
  Save,
  Calendar,
  Plus,
  Trash2,
  MapPin,
  ArrowLeftRight,
  Clock,
  SlidersHorizontal,
  RefreshCw,
  Pin,
  ShieldCheck,
} from 'lucide-react';
import {
  AnkaraPairRule,
  DepartmentType,
  FixedAssignmentRule,
  GenerationProgress,
  Location,
  Personnel,
  PersonnelType,
  PlanningConditions,
  RosterAssignment,
  YoklamaSyncResponse,
} from '../types';
import {
  ROLE_COLORS,
  WEEKDAY_OPTIONS,
  calculateTargetStats,
  getRoleDefinitions,
  isBell429StandbyRegion,
  normalizeBell429Pilot,
  resolvePersonnelUnit,
  DEFAULT_SEASON_DATES,
} from '../constants/planningConfig';
import StudentPilotInfoModal from './StudentPilotInfoModal';

interface ConfigurationFormProps {
  department: DepartmentType;
  personnelType: PersonnelType;
  personnel: Personnel[];
  setPersonnel: React.Dispatch<React.SetStateAction<Personnel[]>>;
  locations: Location[];
  setLocations: React.Dispatch<React.SetStateAction<Location[]>>;
  conditions: PlanningConditions;
  setConditions: React.Dispatch<React.SetStateAction<PlanningConditions>>;
  onGenerate: (nextConditions?: PlanningConditions) => void;
  onOpenWizard: (step?: number) => void;
  isGenerating: boolean;
  generationProgress?: GenerationProgress | null;
  schedule: RosterAssignment[];
  onSwapAssignments: (sourceId: string, targetPersonId: string, targetDate: string) => void;
  onDeferFMI: (
    fmiAssignmentId: string,
    daysToDefer: number,
    reason: 'ANKARA_MESAI' | 'EKSTRA_GOREV',
    extraLocationId?: string
  ) => void;
  liveSyncEnabled?: boolean;
  setLiveSyncEnabled?: React.Dispatch<React.SetStateAction<boolean>>;
  yoklamaData?: YoklamaSyncResponse | null;
  isSyncingYoklama?: boolean;
  onSyncYoklama?: (silent?: boolean) => Promise<void> | void;
}

const TURKISH_MONTHS = [
  'Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran',
  'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık',
];

const TaskForm: React.FC<ConfigurationFormProps> = ({
  department,
  personnelType,
  personnel,
  setPersonnel,
  locations,
  setLocations,
  conditions,
  setConditions,
  onGenerate,
  onOpenWizard,
  isGenerating,
  generationProgress,
  schedule,
  onSwapAssignments,
  onDeferFMI,
  liveSyncEnabled = true,
  setLiveSyncEnabled,
  yoklamaData,
  isSyncingYoklama = false,
  onSyncYoklama,
}) => {
  const [activeTab, setActiveTab] = useState<'personnel' | 'locations' | 'fixed' | 'swaps' | 'fmi'>('personnel');
  const [formError, setFormError] = useState<string | null>(null);
  const [studentPilotModalPerson, setStudentPilotModalPerson] = useState<string | null>(null);

  // Leave Form State
  const [selectedPersonnelId, setSelectedPersonnelId] = useState<string>('');
  const [leaveStartDate, setLeaveStartDate] = useState<string>(conditions.startDate || '2026-06-01');

  // Fixed Assignment & Ankara Pair Form State
  const [fixedPersonId, setFixedPersonId] = useState<string>('');
  const [fixedLocationId, setFixedLocationId] = useState<string>('');
  const [fixedStartDate, setFixedStartDate] = useState<string>(conditions.startDate || DEFAULT_SEASON_DATES.startDate);
  const [fixedEndDate, setFixedEndDate] = useState<string>(conditions.startDate || DEFAULT_SEASON_DATES.startDate);
  const [fixedIncludeFmi, setFixedIncludeFmi] = useState<boolean>(true);
  const [fixedNote, setFixedNote] = useState<string>('');
  const [pairPersonAId, setPairPersonAId] = useState<string>('');
  const [pairPersonBId, setPairPersonBId] = useState<string>('');
  const [pairLabel, setPairLabel] = useState<string>('');

  // Swap Form State
  const [swapSourceId, setSwapSourceId] = useState<string>('');
  const [swapAssignmentId, setSwapAssignmentId] = useState<string>('');
  const [swapTargetId, setSwapTargetId] = useState<string>('');

  // FMI Defer Form State
  const [fmiPersonId, setFmiPersonId] = useState<string>('');
  const [fmiAssignmentId, setFmiAssignmentId] = useState<string>('');
  const [fmiDaysToDefer, setFmiDaysToDefer] = useState<number>(3);
  const [fmiReason, setFmiReason] = useState<'ANKARA_MESAI' | 'EKSTRA_GOREV'>('ANKARA_MESAI');
  const [fmiExtraLocationId, setFmiExtraLocationId] = useState<string>('');

  // Query Month State
  const startDateObj = useMemo(() => new Date(conditions.startDate + 'T00:00:00'), [conditions.startDate]);
  const endDateObj = useMemo(() => new Date(conditions.endDate + 'T00:00:00'), [conditions.endDate]);

  const seasonMonths = useMemo(() => {
    const months: Array<{ year: number; month: number; label: string }> = [];
    if (isNaN(startDateObj.getTime()) || isNaN(endDateObj.getTime())) return months;
    const cursor = new Date(startDateObj.getFullYear(), startDateObj.getMonth(), 1);
    const limit = new Date(endDateObj.getFullYear(), endDateObj.getMonth(), 1);
    while (cursor <= limit && months.length < 18) {
      months.push({
        year: cursor.getFullYear(),
        month: cursor.getMonth(),
        label: `${TURKISH_MONTHS[cursor.getMonth()]} ${cursor.getFullYear()}`,
      });
      cursor.setMonth(cursor.getMonth() + 1);
    }
    return months;
  }, [startDateObj, endDateObj]);

  const [queryMonthKey, setQueryMonthKey] = useState<string>('');
  const [showQueryCalendar, setShowQueryCalendar] = useState(false);

  useEffect(() => {
    if (seasonMonths.length > 0 && !queryMonthKey) {
      const m = seasonMonths[Math.min(1, seasonMonths.length - 1)];
      setQueryMonthKey(`${m.year}-${m.month}`);
    }
  }, [seasonMonths, queryMonthKey]);

  const roleDefinitions = useMemo(
    () => getRoleDefinitions(personnelType, department),
    [personnelType, department]
  );

  // Local editing state
  const [localPersonnel, setLocalPersonnel] = useState<Personnel[]>(personnel);
  const [localLocations, setLocalLocations] = useState<Location[]>(locations);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);

  useEffect(() => {
    setLocalPersonnel(personnel);
  }, [personnel]);

  useEffect(() => {
    setLocalLocations(locations);
  }, [locations]);

  const handleSaveChanges = () => {
    setPersonnel(localPersonnel);
    setLocations(localLocations);
    setHasUnsavedChanges(false);
  };

  const handleGenerateClick = () => {
    setFormError(null);
    if (hasUnsavedChanges) handleSaveChanges();

    const start = new Date(conditions.startDate);
    const end = new Date(conditions.endDate);
    if (isNaN(start.getTime()) || isNaN(end.getTime()) || end <= start) {
      setFormError('Bitiş tarihi başlangıç tarihinden sonra olmalıdır.');
      return;
    }

    onGenerate(conditions);
  };

  const liveTargetStats = useMemo(
    () =>
      calculateTargetStats(
        localPersonnel,
        localLocations,
        conditions.startDate,
        conditions.endDate,
        conditions
      ),
    [localPersonnel, localLocations, conditions]
  );

  const updatePerson = (
    id: string,
    field: keyof Personnel,
    value: string | number | undefined
  ) => {
    const targetPerson = localPersonnel.find(p => p.id === id);
    if (field === 'role' && value === 'Öğrenci Pilot' && personnelType === 'Pilot' && targetPerson) {
      setStudentPilotModalPerson(targetPerson.name);
    }
    setLocalPersonnel(prev =>
      prev.map(p => {
        if (p.id !== id) return p;
        const updated: Personnel = { ...p, [field]: value };

        if (field === 'role' && roleDefinitions[value as string]) {
          const personUnit = resolvePersonnelUnit(p);
          const effectiveDept = personUnit === 'Bell-429' ? 'Bell-429' : department;
          const def =
            getRoleDefinitions(personnelType, effectiveDept)[value as string] ||
            roleDefinitions[value as string];
          updated.workloadFactor = def.duty;
          updated.experience = def.exp;
          updated.ankaraFactor = def.ankara;
          return normalizeBell429Pilot(updated, personnelType, department);
        }

        if (field === 'workloadFactor') {
          const val = Number(value);
          if (!isNaN(val)) {
            const safeVal = Math.max(0, Math.min(2, val));
            updated.workloadFactor = safeVal;
            updated.ankaraFactor = Number(Math.max(0, Math.min(2, 2.0 - safeVal)).toFixed(1));
          }
        } else if (field === 'ankaraFactor') {
          const val = Number(value);
          if (!isNaN(val)) {
            const safeVal = Math.max(0, Math.min(2, val));
            updated.ankaraFactor = safeVal;
            updated.workloadFactor = Number(Math.max(0, Math.min(2, 2.0 - safeVal)).toFixed(1));
          }
        }

        if (field === 'targetDutyDays') {
          if (value === undefined || value === '') {
            delete updated.targetDutyDays;
          } else {
            const num = parseInt(String(value), 10);
            if (!isNaN(num) && num >= 0) {
              updated.targetDutyDays = num;
            }
          }
        }

        return updated;
      })
    );
    setHasUnsavedChanges(true);
  };

  const handleAddFixedRule = () => {
    setFormError(null);
    if (!fixedPersonId || !fixedLocationId || !fixedStartDate || !fixedEndDate) {
      setFormError('Sabit atama için personel, yer ve tarih aralığı seçiniz.');
      return;
    }
    if (fixedEndDate < fixedStartDate) {
      setFormError('Bitiş tarihi başlangıç tarihinden önce olamaz.');
      return;
    }
    const overlap = (conditions.fixedAssignments || []).some(
      r =>
        r.personnelId === fixedPersonId &&
        r.startDate <= fixedEndDate &&
        r.endDate >= fixedStartDate
    );
    if (overlap) {
      setFormError('Bu personel için seçilen tarihlerde zaten sabit atama mevcut.');
      return;
    }
    const nextRule: FixedAssignmentRule = {
      id: `fix-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      personnelId: fixedPersonId,
      locationId: fixedLocationId,
      startDate: fixedStartDate,
      endDate: fixedEndDate,
      includeFmiAfter: fixedIncludeFmi,
      note: fixedNote.trim() || undefined,
    };
    setConditions(prev => ({
      ...prev,
      fixedAssignments: [...(prev.fixedAssignments || []), nextRule],
    }));
    setFixedNote('');
  };

  const handleRemoveFixedRule = (id: string) => {
    setConditions(prev => ({
      ...prev,
      fixedAssignments: (prev.fixedAssignments || []).filter(r => r.id !== id),
    }));
  };

  const handleAddPairRule = () => {
    setFormError(null);
    if (!pairPersonAId || !pairPersonBId || pairPersonAId === pairPersonBId) {
      setFormError('Ankara çift takibi için farklı iki personel seçiniz.');
      return;
    }
    const exists = (conditions.ankaraPairRules || []).some(
      r =>
        (r.personAId === pairPersonAId && r.personBId === pairPersonBId) ||
        (r.personAId === pairPersonBId && r.personBId === pairPersonAId)
    );
    if (exists) {
      setFormError('Bu personel çifti zaten tanımlı.');
      return;
    }
    const nextPair: AnkaraPairRule = {
      id: `pair-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      personAId: pairPersonAId,
      personBId: pairPersonBId,
      label: pairLabel.trim() || undefined,
    };
    setConditions(prev => ({
      ...prev,
      ankaraPairRules: [...(prev.ankaraPairRules || []), nextPair],
    }));
    setPairLabel('');
  };

  const handleRemovePairRule = (id: string) => {
    setConditions(prev => ({
      ...prev,
      ankaraPairRules: (prev.ankaraPairRules || []).filter(r => r.id !== id),
    }));
  };

  const updateLocation = (id: string, field: keyof Location, value: number) => {
    const safeVal = Math.max(0, isNaN(value) ? 0 : value);
    setLocalLocations(prev => prev.map(l => (l.id === id ? { ...l, [field]: safeVal } : l)));
    setHasUnsavedChanges(true);
  };


  const handleManualSwap = () => {
    if (!swapSourceId || !swapAssignmentId || !swapTargetId) return;
    const assignment = schedule.find(a => a.id === swapAssignmentId);
    if (assignment) {
      onSwapAssignments(swapAssignmentId, swapTargetId, assignment.startDate);
      setSwapAssignmentId('');
    }
  };

  const handleFmiDefer = () => {
    setFormError(null);
    if (!fmiAssignmentId || !fmiDaysToDefer) return;
    if (fmiReason === 'EKSTRA_GOREV' && !fmiExtraLocationId) {
      setFormError('Lütfen ekstra görev yerini seçiniz.');
      return;
    }
    onDeferFMI(fmiAssignmentId, fmiDaysToDefer, fmiReason, fmiExtraLocationId);
    setFmiAssignmentId('');
    setFmiReason('ANKARA_MESAI');
    setFmiExtraLocationId('');
  };

  const sourceAssignments = useMemo(() => {
    if (!swapSourceId) return [];
    return schedule
      .filter(a => a.personnelId === swapSourceId && a.type !== 'ANKARA')
      .sort((a, b) => a.startDate.localeCompare(b.startDate));
  }, [swapSourceId, schedule]);

  const personFmiAssignments = useMemo(() => {
    if (!fmiPersonId) return [];
    return schedule
      .filter(a => a.personnelId === fmiPersonId && a.type === 'FMI')
      .sort((a, b) => a.startDate.localeCompare(b.startDate));
  }, [fmiPersonId, schedule]);

  const availableSwapTargets = useMemo(() => {
    if (!swapAssignmentId) return [];
    const assignment = schedule.find(a => a.id === swapAssignmentId);
    if (!assignment) return [];
    const { startDate, endDate } = assignment;

    return localPersonnel.filter(targetPerson => {
      if (targetPerson.id === swapSourceId) return false;
      const isBusy = schedule.some(item => {
        if (item.personnelId !== targetPerson.id) return false;
        return item.startDate <= endDate && item.endDate >= startDate;
      });
      return !isBusy;
    });
  }, [swapAssignmentId, swapSourceId, schedule, localPersonnel]);

  const queryCalendarData = useMemo(() => {
    if (!selectedPersonnelId || !queryMonthKey) return [];
    const [yStr, mStr] = queryMonthKey.split('-');
    const year = Number(yStr);
    const month = Number(mStr);
    if (isNaN(year) || isNaN(month)) return [];

    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const firstDay = new Date(year, month, 1).getDay();
    const offset = firstDay === 0 ? 6 : firstDay - 1;

    const days: Array<{ day: number; dateStr: string; status: string; label: string } | null> = [];
    for (let i = 0; i < offset; i++) days.push(null);

    for (let i = 1; i <= daysInMonth; i++) {
      const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(i).padStart(2, '0')}`;
      let status = 'AVAILABLE';
      let label = 'Ankara';

      const assignment = schedule.find(
        a => a.personnelId === selectedPersonnelId && dateStr >= a.startDate && dateStr <= a.endDate
      );

      if (assignment) {
        if (assignment.type === 'GOREV') {
          status = 'BUSY_DUTY';
          label = 'Görev';
        } else if (assignment.type === 'FMI') {
          status = 'BUSY_FMI';
          label = 'FMI';
        }
      }

      const yesterday = new Date(dateStr + 'T00:00:00Z');
      yesterday.setUTCDate(yesterday.getUTCDate() - 1);
      const yStr = yesterday.toISOString().split('T')[0];

      const prevFmi = schedule.find(
        a => a.personnelId === selectedPersonnelId && a.type === 'FMI' && a.endDate === yStr
      );

      if (status === 'AVAILABLE' && prevFmi) {
        status = 'RECOMMENDED';
        label = 'Önerilen';
      }

      days.push({ day: i, dateStr, status, label });
    }

    return days;
  }, [selectedPersonnelId, queryMonthKey, schedule]);

  return (
    <div className="bg-white rounded-xl border border-slate-200 flex flex-col h-full relative">
      <div className="p-4 border-b border-slate-200 flex justify-between items-center bg-slate-50 rounded-t-xl">
        <div>
          <h2 className="font-semibold text-sm text-slate-900 flex items-center gap-2">
            <Users className="w-4 h-4 text-indigo-600" />
            Planlama Parametreleri
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {department} · {personnelType} · {localLocations.length} Bölge
          </p>
        </div>
        <button
          type="button"
          onClick={() => onOpenWizard(1)}
          className="text-xs font-medium text-indigo-600 hover:text-indigo-800 flex items-center gap-1 whitespace-nowrap shrink-0"
        >
          <SlidersHorizontal className="w-3.5 h-3.5" /> Kurulum
        </button>
      </div>

      <div className="p-4 border-b border-slate-200 space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-500 mb-1">Sezon Başlangıcı</label>
            <input
              type="date"
              value={conditions.startDate}
              onChange={e => setConditions(prev => ({ ...prev, startDate: e.target.value }))}
              className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs font-mono focus:ring-2 focus:ring-indigo-500 outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-500 mb-1">Sezon Bitişi</label>
            <input
              type="date"
              value={conditions.endDate}
              min={conditions.startDate}
              onChange={e => setConditions(prev => ({ ...prev, endDate: e.target.value }))}
              className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs font-mono focus:ring-2 focus:ring-indigo-500 outline-none"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-500 mb-1">Görev Başlangıç Günü</label>
            <select
              value={conditions.dutyStartDayOfWeek ?? 1}
              onChange={e =>
                setConditions(prev => ({ ...prev, dutyStartDayOfWeek: Number(e.target.value) }))
              }
              className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs bg-white focus:ring-2 focus:ring-indigo-500 outline-none"
            >
              {WEEKDAY_OPTIONS.map(opt => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-500 mb-1">FMI Süresi (Gün)</label>
            <input
              type="number"
              min={0}
              max={14}
              value={conditions.fmiDays}
              onChange={e =>
                setConditions(prev => ({
                  ...prev,
                  fmiDays: Math.max(0, parseInt(e.target.value) || 0),
                }))
              }
              className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs font-mono tabular-nums focus:ring-2 focus:ring-indigo-500 outline-none"
            />
          </div>
        </div>

        <div className="space-y-1.5 pt-1">
          <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(conditions.requireAnkaraAfterFmi)}
              onChange={e =>
                setConditions(prev => ({ ...prev, requireAnkaraAfterFmi: e.target.checked }))
              }
              className="w-3.5 h-3.5 text-indigo-600 rounded border-slate-300"
            />
            <span>FMI dönüşü Ankara mesai zorunlu ({conditions.minAnkaraDaysAfterFmi ?? 1} gün)</span>
          </label>
          <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={conditions.equalizeStandardPersonnel !== false}
              onChange={e =>
                setConditions(prev => ({
                  ...prev,
                  equalizeStandardPersonnel: e.target.checked,
                }))
              }
              className="w-3.5 h-3.5 text-indigo-600 rounded border-slate-300"
            />
            <span>1.0 / 1.0 personel eşit görev dağılımı</span>
          </label>
          <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={conditions.requireSecondaryRoleAnkaraPresence !== false}
              onChange={e =>
                setConditions(prev => ({
                  ...prev,
                  requireSecondaryRoleAnkaraPresence: e.target.checked,
                }))
              }
              className="w-3.5 h-3.5 text-indigo-600 rounded border-slate-300"
            />
            <span>İkincil görevlilerde en az 1 kişi Ankara</span>
          </label>
          {personnelType === 'Uçuş Teknisyeni' && (
            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={conditions.requireTechMaintenanceAnkaraRotation !== false}
                onChange={e =>
                  setConditions(prev => ({
                    ...prev,
                    requireTechMaintenanceAnkaraRotation: e.target.checked,
                  }))
                }
                className="w-3.5 h-3.5 text-indigo-600 rounded border-slate-300"
              />
              <span>Bakım / Yer Destek / Takımhane devir daim</span>
            </label>
          )}
          {(department === 'Bell-429' || department === 'TÜMÜ') && (
            <div className="space-y-1.5 pt-1">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-slate-600 font-medium">Bell-429 Koşulu:</span>
                <div className="flex items-center gap-1 bg-slate-100 p-0.5 rounded-md">
                  {(['KOSUL_1', 'KOSUL_2'] as const).map(mode => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() =>
                        setConditions(prev => ({ ...prev, bell429PilotConditionMode: mode }))
                      }
                      className={`px-2 py-0.5 rounded text-[11px] font-semibold transition-colors ${
                        (conditions.bell429PilotConditionMode || 'KOSUL_2') === mode
                          ? 'bg-indigo-600 text-white'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {mode === 'KOSUL_1' ? 'Koşul 1' : 'Koşul 2'}
                    </button>
                  ))}
                </div>
              </div>
              {personnelType === 'Pilot' && (
                <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={conditions.enforceBell429HealthNoOverlap !== false}
                    onChange={e =>
                      setConditions(prev => ({
                        ...prev,
                        enforceBell429HealthNoOverlap: e.target.checked,
                      }))
                    }
                    className="w-3.5 h-3.5 text-rose-600 rounded border-slate-300"
                  />
                  <span>Sağlık kısıtı: Bora Koç &amp; Sabri Aksoy 429&apos;da aynı anda görev yapamaz</span>
                </label>
              )}
              {personnelType === 'Uçuş Teknisyeni' && (
                <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={conditions.bell429TechSupport4DayFmi !== false}
                    onChange={e =>
                      setConditions(prev => ({
                        ...prev,
                        bell429TechSupport4DayFmi: e.target.checked,
                      }))
                    }
                    className="w-3.5 h-3.5 text-cyan-600 rounded border-slate-300"
                  />
                  <span>5 gün destekleme sonrası 4 gün FMI + Pzt mesai</span>
                </label>
              )}
            </div>
          )}
        </div>

        {formError && (
          <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
            {formError}
          </div>
        )}

        <button
          type="button"
          onClick={handleGenerateClick}
          disabled={isGenerating}
          className="w-full py-2.5 bg-indigo-600 text-white text-xs font-semibold rounded-lg hover:bg-indigo-700 disabled:opacity-70 transition-colors flex items-center justify-center gap-2 whitespace-nowrap shrink-0 font-mono tabular-nums"
        >
          {isGenerating ? (
            <>
              <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
              Hesaplanıyor... %{generationProgress?.percent ?? 0}
            </>
          ) : (
            <>
              <Play className="w-4 h-4" />
              Rotasyonu Yeniden Oluştur
            </>
          )}
        </button>

        {isGenerating && (
          <div className="p-2.5 bg-indigo-50/70 border border-indigo-200 rounded-lg space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="font-medium text-slate-700 truncate">
                {generationProgress?.stage || 'Planlama hesaplanıyor...'}
              </span>
              <span className="font-mono tabular-nums text-slate-600 shrink-0">
                {(() => {
                  const sec = generationProgress?.elapsedSeconds ?? 0;
                  if (sec < 60) return `${sec} sn`;
                  return `${Math.floor(sec / 60)} dk ${String(sec % 60).padStart(2, '0')} sn`;
                })()}{' '}
                · <strong className="text-indigo-700">%{generationProgress?.percent ?? 0}</strong>
              </span>
            </div>
            <div className="w-full h-1.5 bg-indigo-100 rounded-full overflow-hidden">
              <div
                className="h-full bg-indigo-600 rounded-full transition-all duration-300 ease-out"
                style={{ width: `${Math.max(4, Math.min(100, generationProgress?.percent ?? 0))}%` }}
              />
            </div>
          </div>
        )}
      </div>

      <div className="flex border-b border-slate-200 overflow-x-auto no-scrollbar">
        <button
          type="button"
          onClick={() => setActiveTab('personnel')}
          className={`flex-1 py-2.5 px-2 text-xs font-medium border-b-2 whitespace-nowrap shrink-0 transition-colors ${
            activeTab === 'personnel'
              ? 'border-indigo-600 text-indigo-600'
              : 'border-transparent text-slate-500 hover:text-slate-700'
          }`}
        >
          <span className="flex items-center justify-center gap-1">
            <Users className="w-3.5 h-3.5" /> Personel
          </span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('locations')}
          className={`flex-1 py-2.5 px-2 text-xs font-medium border-b-2 whitespace-nowrap shrink-0 transition-colors ${
            activeTab === 'locations'
              ? 'border-indigo-600 text-indigo-600'
              : 'border-transparent text-slate-500 hover:text-slate-700'
          }`}
        >
          <span className="flex items-center justify-center gap-1">
            <MapPin className="w-3.5 h-3.5" /> Bölge
          </span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('fixed')}
          className={`flex-1 py-2.5 px-2 text-xs font-medium border-b-2 whitespace-nowrap shrink-0 transition-colors ${
            activeTab === 'fixed'
              ? 'border-sky-600 text-sky-700'
              : 'border-transparent text-slate-500 hover:text-slate-700'
          }`}
        >
          <span className="flex items-center justify-center gap-1">
            <Pin className="w-3.5 h-3.5" /> Sabit
          </span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('swaps')}
          className={`flex-1 py-2.5 px-2 text-xs font-medium border-b-2 whitespace-nowrap shrink-0 transition-colors ${
            activeTab === 'swaps'
              ? 'border-amber-500 text-amber-600'
              : 'border-transparent text-slate-500 hover:text-slate-700'
          }`}
        >
          <span className="flex items-center justify-center gap-1">
            <ArrowLeftRight className="w-3.5 h-3.5" /> Değişim
          </span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('fmi')}
          className={`flex-1 py-2.5 px-2 text-xs font-medium border-b-2 whitespace-nowrap shrink-0 transition-colors ${
            activeTab === 'fmi'
              ? 'border-purple-500 text-purple-600'
              : 'border-transparent text-slate-500 hover:text-slate-700'
          }`}
        >
          <span className="flex items-center justify-center gap-1">
            <Clock className="w-3.5 h-3.5" /> FMI
          </span>
        </button>
      </div>

      <div className="flex-1 overflow-auto p-0 bg-slate-50 max-h-[520px] pb-14">
        {activeTab === 'personnel' && (
          <div>
            {onSyncYoklama && (
              <div className="px-3 py-2 bg-white border-b border-slate-200 flex items-center justify-between gap-2 text-[11px]">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      (personnelType === 'Pilot'
                        ? yoklamaData?.sources.pilot.hasRows
                        : yoklamaData?.sources.technician.hasRows)
                        ? 'bg-emerald-500'
                        : 'bg-amber-400'
                    }`}
                  />
                  <span className="text-slate-600 truncate">
                    Canlı Yoklama:{' '}
                    <strong className="text-slate-800">
                      {
                        (yoklamaData?.records || []).filter(
                          r =>
                            (department === 'TÜMÜ' || r.department === department) &&
                            r.personnelType === personnelType
                        ).length
                      }{' '}
                      kayıt
                    </strong>
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {setLiveSyncEnabled && (
                    <label className="flex items-center gap-1 text-slate-600 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={liveSyncEnabled}
                        onChange={e => setLiveSyncEnabled(e.target.checked)}
                        className="w-3 h-3 text-indigo-600 rounded border-slate-300"
                      />
                      <span>Canlı</span>
                    </label>
                  )}
                  <button
                    type="button"
                    onClick={() => onSyncYoklama(false)}
                    disabled={isSyncingYoklama}
                    className="px-2 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded font-medium flex items-center gap-1 disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3 h-3 ${isSyncingYoklama ? 'animate-spin' : ''}`} />
                    Yenile
                  </button>
                </div>
              </div>
            )}
            <table className="w-full text-xs text-left border-collapse">
            <thead className="bg-slate-100 text-slate-600 sticky top-0 z-10 border-b border-slate-200">
              <tr>
                <th className="p-2 font-semibold w-10">#</th>
                <th className="p-2 font-semibold">Personel</th>
                <th className="p-2 font-semibold">Görevi</th>
                <th className="p-2 font-semibold text-center w-12" title="Görev Katsayısı (0 - 2.0)">
                  Gör.
                </th>
                <th className="p-2 font-semibold text-center w-14" title="Hedef Görev Günü (boş = otomatik)">
                  Hedef
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {[...localPersonnel]
                .sort((a, b) => a.orderNo - b.orderNo)
                .map(p => (
                  <tr key={p.id} className="bg-white hover:bg-slate-50">
                    <td className="p-2 font-mono tabular-nums text-slate-400">{p.orderNo}</td>
                    <td className="p-2">
                      <input
                        type="text"
                        value={p.name}
                        onChange={e => updatePerson(p.id, 'name', e.target.value)}
                        className="w-full px-1.5 py-1 border border-transparent hover:border-slate-300 focus:border-indigo-500 rounded text-slate-800 bg-transparent focus:bg-white outline-none font-medium"
                      />
                    </td>
                    <td className="p-2">
                      <select
                        value={p.role}
                        onChange={e => updatePerson(p.id, 'role', e.target.value)}
                        className={`w-full px-1.5 py-1 border border-slate-200 rounded text-xs focus:border-indigo-500 outline-none bg-white font-medium ${
                          ROLE_COLORS[p.role]
                            ? ROLE_COLORS[p.role].split(' ').find(c => c.startsWith('text-')) ||
                              'text-slate-600'
                            : 'text-slate-600'
                        }`}
                      >
                        {Object.keys(roleDefinitions)
                          .filter(
                            role =>
                              role !== 'Öğrenci Pilot' ||
                              department === 'AT-802' ||
                              department === 'TÜMÜ' ||
                              p.role === 'Öğrenci Pilot'
                          )
                          .map(role => (
                            <option key={role} value={role}>
                              {role}
                            </option>
                          ))}
                      </select>
                    </td>
                    <td className="p-2 text-center">
                      <input
                        type="number"
                        min="0"
                        max="2"
                        step="0.1"
                        value={p.workloadFactor}
                        onChange={e =>
                          updatePerson(
                            p.id,
                            'workloadFactor',
                            e.target.value === '' ? 0 : parseFloat(e.target.value)
                          )
                        }
                        className="w-12 text-center px-1 py-1 border border-slate-300 rounded font-mono tabular-nums focus:border-indigo-500 outline-none text-slate-700 text-xs"
                      />
                    </td>
                    <td className="p-2 text-center">
                      <input
                        type="number"
                        min="0"
                        step="1"
                        value={typeof p.targetDutyDays === 'number' ? p.targetDutyDays : ''}
                        placeholder={String(liveTargetStats.targetsByPersonId[p.id] ?? 0)}
                        title="Boş bırakılırsa katsayıya göre otomatik hesaplanır."
                        onChange={e =>
                          updatePerson(
                            p.id,
                            'targetDutyDays',
                            e.target.value === '' ? undefined : e.target.value
                          )
                        }
                        className={`w-12 text-center px-1 py-1 border rounded font-mono tabular-nums outline-none text-xs ${
                          typeof p.targetDutyDays === 'number'
                            ? 'bg-indigo-50 border-indigo-400 text-indigo-800 font-semibold'
                            : 'bg-white border-slate-200 text-slate-600 placeholder:text-indigo-600/70'
                        }`}
                      />
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
          </div>
        )}

        {activeTab === 'locations' && (
          <div className="divide-y divide-slate-200">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-100 text-slate-600 sticky top-0 z-10 border-b border-slate-200">
                <tr>
                  <th className="p-2.5 font-semibold">Bölge</th>
                  {personnelType === 'Pilot' ? (
                    <th className="p-2.5 font-semibold text-center">Pilot</th>
                  ) : (
                    <>
                      <th className="p-2.5 font-semibold text-center">Tec.</th>
                      {(department === 'AT-802' || department === 'TÜMÜ') && (
                        <th className="p-2.5 font-semibold text-center">Yeni</th>
                      )}
                      <th className="p-2.5 font-semibold text-center">N/F</th>
                    </>
                  )}
                  <th className="p-2.5 font-semibold text-center">Gün</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {localLocations.map(l => {
                  const defaultDays = isBell429StandbyRegion(l) ? 7 : conditions.rotationDays;
                  return (
                    <tr key={l.id} className="bg-white hover:bg-slate-50">
                      <td className="p-2.5 font-medium text-slate-800">{l.name}</td>
                      {personnelType === 'Pilot' ? (
                        <td className="p-2.5 text-center">
                          <input
                            type="number"
                            min="0"
                            value={
                              (l.requiredMixed || 0) > 0
                                ? l.requiredMixed
                                : Math.max(1, (l.requiredExperienced || 0) + (l.requiredNew || 0))
                            }
                            onChange={e => {
                              const safeVal = Math.max(0, parseInt(e.target.value) || 0);
                              setLocalLocations(prev =>
                                prev.map(item =>
                                  item.id === l.id
                                    ? {
                                        ...item,
                                        requiredExperienced: 0,
                                        requiredNew: 0,
                                        requiredMixed: safeVal,
                                      }
                                    : item
                                )
                              );
                              setHasUnsavedChanges(true);
                            }}
                            className="w-12 text-center px-1 py-1 border border-slate-300 rounded font-mono tabular-nums focus:border-indigo-500 outline-none"
                          />
                        </td>
                      ) : (
                        <>
                          <td className="p-2.5 text-center">
                            <input
                              type="number"
                              min="0"
                              value={l.requiredExperienced}
                              onChange={e =>
                                updateLocation(l.id, 'requiredExperienced', parseInt(e.target.value))
                              }
                              className="w-11 text-center px-1 py-1 border border-slate-300 rounded font-mono tabular-nums focus:border-indigo-500 outline-none"
                            />
                          </td>
                          {(department === 'AT-802' || department === 'TÜMÜ') && (
                            <td className="p-2.5 text-center">
                              <input
                                type="number"
                                min="0"
                                value={l.requiredNew}
                                onChange={e => updateLocation(l.id, 'requiredNew', parseInt(e.target.value))}
                                className="w-11 text-center px-1 py-1 border border-slate-300 rounded font-mono tabular-nums focus:border-indigo-500 outline-none"
                              />
                            </td>
                          )}
                          <td className="p-2.5 text-center">
                            <input
                              type="number"
                              min="0"
                              value={l.requiredMixed || 0}
                              onChange={e =>
                                updateLocation(l.id, 'requiredMixed', parseInt(e.target.value))
                              }
                              className="w-11 text-center px-1 py-1 border border-slate-300 rounded font-mono tabular-nums focus:border-indigo-500 outline-none"
                            />
                          </td>
                        </>
                      )}
                      <td className="p-2.5 text-center">
                        <input
                          type="number"
                          min="3"
                          max="30"
                          value={l.rotationDays ?? defaultDays}
                          onChange={e =>
                            updateLocation(
                              l.id,
                              'rotationDays',
                              Math.max(3, parseInt(e.target.value) || defaultDays)
                            )
                          }
                          className="w-12 text-center px-1 py-1 border border-slate-300 rounded font-mono tabular-nums focus:border-indigo-500 outline-none"
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <div className="p-3 bg-white">
              <button
                type="button"
                onClick={() => onOpenWizard(4)}
                className="w-full py-2 border border-slate-300 rounded-lg text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors"
              >
                Bölge Sayısını / Seçimini Değiştir
              </button>
            </div>
          </div>
        )}


        {activeTab === 'fixed' && (
          <div className="p-4 space-y-4">
            <div className="bg-sky-50 border border-sky-200 p-3 rounded-lg text-xs text-sky-900">
              Sabit görev atamaları ve Ankara çift kurallarını buradan yönetin. Değişiklik sonrası <strong>Rotasyonu Yeniden Oluştur</strong> butonuna tıklayın.
            </div>

            <div className="p-3 bg-white border border-slate-200 rounded-lg space-y-2.5">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                  <Pin className="w-3.5 h-3.5 text-sky-600" /> Sabit Görev (Tarih &amp; Yer)
                </h4>
                <span className="text-[11px] font-mono text-sky-700">
                  {(conditions.fixedAssignments || []).length}
                </span>
              </div>
              <select
                value={fixedPersonId}
                onChange={e => setFixedPersonId(e.target.value)}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs bg-white outline-none"
              >
                <option value="">Personel Seçiniz...</option>
                {localPersonnel.map(p => (
                  <option key={p.id} value={p.id}>
                    #{p.orderNo} {p.name}
                  </option>
                ))}
              </select>
              <select
                value={fixedLocationId}
                onChange={e => setFixedLocationId(e.target.value)}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs bg-white outline-none"
              >
                <option value="">Görev Yeri Seçiniz...</option>
                {localLocations.map(l => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="date"
                  value={fixedStartDate}
                  min={conditions.startDate}
                  max={conditions.endDate}
                  onChange={e => {
                    setFixedStartDate(e.target.value);
                    if (fixedEndDate < e.target.value) setFixedEndDate(e.target.value);
                  }}
                  className="px-2 py-1.5 border border-slate-300 rounded-lg text-xs font-mono outline-none"
                />
                <input
                  type="date"
                  value={fixedEndDate}
                  min={fixedStartDate || conditions.startDate}
                  max={conditions.endDate}
                  onChange={e => setFixedEndDate(e.target.value)}
                  className="px-2 py-1.5 border border-slate-300 rounded-lg text-xs font-mono outline-none"
                />
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={fixedIncludeFmi}
                  onChange={e => setFixedIncludeFmi(e.target.checked)}
                  className="w-3.5 h-3.5 text-sky-600 rounded border-slate-300"
                />
                <span>Sonrasında FMI dinlenme ekle</span>
              </label>
              <input
                type="text"
                placeholder="Not (opsiyonel)"
                value={fixedNote}
                onChange={e => setFixedNote(e.target.value)}
                className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs bg-slate-50 focus:bg-white outline-none"
              />
              <button
                type="button"
                onClick={handleAddFixedRule}
                className="w-full py-2 bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" /> Sabit Görev Ekle
              </button>

              {(conditions.fixedAssignments || []).length > 0 && (
                <div className="space-y-1.5 pt-2 border-t border-slate-100">
                  {(conditions.fixedAssignments || []).map(rule => {
                    const person = localPersonnel.find(p => p.id === rule.personnelId);
                    const loc = localLocations.find(l => l.id === rule.locationId);
                    return (
                      <div
                        key={rule.id}
                        className="flex items-start justify-between gap-2 p-2 bg-sky-50/70 border border-sky-200 rounded text-[11px]"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-800 truncate">
                            {person?.name || '?'} · {loc?.name || rule.locationId}
                          </div>
                          <div className="font-mono text-slate-600">
                            {rule.startDate} → {rule.endDate}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRemoveFixedRule(rule.id)}
                          className="text-slate-400 hover:text-red-600 shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="p-3 bg-white border border-slate-200 rounded-lg space-y-2.5">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" /> Ankara Çift Takibi
                </h4>
                <span className="text-[11px] font-mono text-emerald-700">
                  {(conditions.ankaraPairRules || []).length}
                </span>
              </div>
              <select
                value={pairPersonAId}
                onChange={e => setPairPersonAId(e.target.value)}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs bg-white outline-none"
              >
                <option value="">1. Personel...</option>
                {localPersonnel.map(p => (
                  <option key={p.id} value={p.id}>
                    #{p.orderNo} {p.name}
                  </option>
                ))}
              </select>
              <select
                value={pairPersonBId}
                onChange={e => setPairPersonBId(e.target.value)}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs bg-white outline-none"
              >
                <option value="">2. Personel...</option>
                {localPersonnel.map(p => (
                  <option key={p.id} value={p.id}>
                    #{p.orderNo} {p.name}
                  </option>
                ))}
              </select>
              <input
                type="text"
                placeholder="Grup etiketi (opsiyonel)"
                value={pairLabel}
                onChange={e => setPairLabel(e.target.value)}
                className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs bg-slate-50 focus:bg-white outline-none"
              />
              <button
                type="button"
                onClick={handleAddPairRule}
                className="w-full py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" /> Çift Kuralı Ekle
              </button>

              {(conditions.ankaraPairRules || []).length > 0 && (
                <div className="space-y-1.5 pt-2 border-t border-slate-100">
                  {(conditions.ankaraPairRules || []).map(rule => {
                    const pA = localPersonnel.find(p => p.id === rule.personAId);
                    const pB = localPersonnel.find(p => p.id === rule.personBId);
                    return (
                      <div
                        key={rule.id}
                        className="flex items-center justify-between gap-2 p-2 bg-emerald-50/70 border border-emerald-200 rounded text-[11px]"
                      >
                        <span className="font-semibold text-emerald-900 truncate">
                          {pA?.name || '?'} / {pB?.name || '?'}
                          {rule.label ? ` (${rule.label})` : ''}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleRemovePairRule(rule.id)}
                          className="text-emerald-600 hover:text-red-600 shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {activeTab === 'swaps' && (
          <div className="p-4 space-y-4">
            <div className="bg-amber-50 border border-amber-100 p-3 rounded-lg text-xs text-amber-800">
              Bir personelin görevini seçin ve o tarihte uygun olan başka bir personele aktarın.
            </div>
            <div className="flex flex-col gap-3 p-3 bg-white border border-slate-200 rounded-lg">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  1. Görevi Değişecek Personel
                </label>
                <select
                  value={swapSourceId}
                  onChange={e => {
                    setSwapSourceId(e.target.value);
                    setSwapAssignmentId('');
                  }}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs outline-none"
                >
                  <option value="">Personel Seçiniz...</option>
                  {localPersonnel.map(p => (
                    <option key={p.id} value={p.id}>
                      #{p.orderNo} {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">2. Hangi Görev</label>
                <select
                  value={swapAssignmentId}
                  onChange={e => setSwapAssignmentId(e.target.value)}
                  disabled={!swapSourceId}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs outline-none disabled:bg-slate-100"
                >
                  <option value="">Görev Seçiniz...</option>
                  {sourceAssignments.map(a => {
                    const loc = localLocations.find(l => l.id === a.locationId);
                    const s = new Date(a.startDate).toLocaleDateString('tr-TR', {
                      day: 'numeric',
                      month: 'short',
                    });
                    const e = new Date(a.endDate).toLocaleDateString('tr-TR', {
                      day: 'numeric',
                      month: 'short',
                    });
                    const typeLabel = a.type === 'GOREV' ? loc?.name || 'GÖREV' : a.type || 'GÖREV';
                    return (
                      <option key={a.id} value={a.id || ''}>
                        {typeLabel} ({s} - {e})
                      </option>
                    );
                  })}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  3. Yeni Personel
                </label>
                <select
                  value={swapTargetId}
                  onChange={e => setSwapTargetId(e.target.value)}
                  disabled={!swapAssignmentId}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs outline-none disabled:bg-slate-100"
                >
                  <option value="">Personel Seçiniz...</option>
                  {availableSwapTargets.map(p => (
                    <option key={p.id} value={p.id}>
                      #{p.orderNo} {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                onClick={handleManualSwap}
                disabled={!swapSourceId || !swapAssignmentId || !swapTargetId}
                className="w-full py-2 bg-amber-500 text-white text-xs font-semibold rounded-lg hover:bg-amber-600 disabled:opacity-50 flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
              >
                <ArrowLeftRight className="w-4 h-4" /> Değişimi Uygula
              </button>
            </div>
          </div>
        )}

        {activeTab === 'fmi' && (
          <div className="p-4 space-y-4">
            <div className="bg-purple-50 border border-purple-100 p-3 rounded-lg text-xs text-purple-800">
              FMI dinlenmelerini bölebilir veya erteleyebilirsiniz. Rapor Analiz sekmesinde oluşur.
            </div>
            <div className="flex flex-col gap-3 p-3 bg-white border border-slate-200 rounded-lg">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Personel</label>
                <select
                  value={fmiPersonId}
                  onChange={e => {
                    setFmiPersonId(e.target.value);
                    setFmiAssignmentId('');
                  }}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs outline-none"
                >
                  <option value="">Personel Seçiniz...</option>
                  {localPersonnel.map(p => (
                    <option key={p.id} value={p.id}>
                      #{p.orderNo} {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Planlı FMI Dönemi</label>
                <select
                  value={fmiAssignmentId}
                  onChange={e => setFmiAssignmentId(e.target.value)}
                  disabled={!fmiPersonId}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs outline-none disabled:bg-slate-100"
                >
                  <option value="">FMI Seçiniz...</option>
                  {personFmiAssignments.map(a => {
                    const s = new Date(a.startDate).toLocaleDateString('tr-TR', {
                      day: 'numeric',
                      month: 'short',
                    });
                    const e = new Date(a.endDate).toLocaleDateString('tr-TR', {
                      day: 'numeric',
                      month: 'short',
                    });
                    return (
                      <option key={a.id} value={a.id || ''}>
                        FMI: {s} - {e}
                      </option>
                    );
                  })}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Ertelenecek Gün Sayısı
                </label>
                <input
                  type="number"
                  min={1}
                  max={7}
                  value={fmiDaysToDefer}
                  onChange={e => setFmiDaysToDefer(parseInt(e.target.value) || 1)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs font-mono outline-none"
                />
              </div>
              <div className="flex gap-4 text-xs">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="radio"
                    name="fmiReason"
                    checked={fmiReason === 'ANKARA_MESAI'}
                    onChange={() => setFmiReason('ANKARA_MESAI')}
                  />
                  Ankara Mesai
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="radio"
                    name="fmiReason"
                    checked={fmiReason === 'EKSTRA_GOREV'}
                    onChange={() => setFmiReason('EKSTRA_GOREV')}
                  />
                  Ekstra Görev
                </label>
              </div>
              {fmiReason === 'EKSTRA_GOREV' && (
                <select
                  value={fmiExtraLocationId}
                  onChange={e => setFmiExtraLocationId(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs outline-none"
                >
                  <option value="">Görev Yeri Seçiniz...</option>
                  {localLocations.map(l => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </select>
              )}
              <button
                type="button"
                onClick={handleFmiDefer}
                disabled={!fmiAssignmentId || !fmiDaysToDefer}
                className="w-full py-2 bg-purple-600 text-white text-xs font-semibold rounded-lg hover:bg-purple-700 disabled:opacity-50 flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
              >
                <Clock className="w-4 h-4" /> Ertele ve Güncelle
              </button>
            </div>
          </div>
        )}
      </div>

      {hasUnsavedChanges && activeTab !== 'fixed' && activeTab !== 'swaps' && activeTab !== 'fmi' && (
        <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20">
          <button
            type="button"
            onClick={handleSaveChanges}
            className="flex items-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white px-5 py-2 rounded-lg shadow-md text-xs font-semibold whitespace-nowrap shrink-0"
          >
            <Save className="w-3.5 h-3.5" />
            Değişiklikleri Kaydet
          </button>
        </div>
      )}

      <StudentPilotInfoModal
        personName={studentPilotModalPerson}
        onClose={() => setStudentPilotModalPerson(null)}
      />
    </div>
  );
};

export default TaskForm;