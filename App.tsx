import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Calendar as CalendarIcon, List, BarChart3, SlidersHorizontal, RotateCcw, AlertTriangle } from 'lucide-react';
import ConfigurationForm from './components/TaskForm';
import ScheduleView from './components/ScheduleView';
import Dashboard from './components/Dashboard';
import SetupWizard from './components/SetupWizard';
import AnnualLeaveModal from './components/AnnualLeaveModal';
import { applyDutySwapPlan, SwapPlanPayload } from './components/DutySwapModal';
import {
  DepartmentType,
  FMIPostponement,
  GenerationProgress,
  Location,
  Personnel,
  PersonnelType,
  PlanningConditions,
  RosterAssignment,
  YoklamaSyncResponse,
} from './types';
import {
  DEFAULT_CONDITIONS,
  DEFAULT_PILOT_YOKLAMA_URL,
  DEFAULT_TECH_YOKLAMA_URL,
  STANDARD_REGIONS,
  buildSamplePersonnel,
  getRegionsForDepartment,
  resolvePersonnelUnit,
} from './constants/planningConfig';
import { generateRoster } from './services/geminiService';
import {
  fetchYoklamaSync,
  reconcilePersonnelWithYoklama,
} from './services/yoklamaService';
import {
  buildExportStatisticsParams,
  downloadStatisticsReportExcel,
} from './utils/excelStatisticsExport';

export interface CompletedPlanEntry {
  completedAt: string;
  bell429Mode?: 'KOSUL_1' | 'KOSUL_2';
  schedule?: RosterAssignment[];
  personnel?: Personnel[];
  locations?: Location[];
  conditions?: PlanningConditions;
  fmiPostponements?: FMIPostponement[];
}

const COMPLETED_PLANS_STORAGE_KEY = 'ogm_completed_plans_v1';
const makeRosterKey = (dept: DepartmentType, pType: PersonnelType) => `${dept}::${pType}`;

const buildInitialRosterMap = (): Record<string, Personnel[]> => {
  const depts: DepartmentType[] = ['AT-802', 'T-70', 'Bell-429', 'TÜMÜ'];
  const types: PersonnelType[] = ['Pilot', 'Uçuş Teknisyeni'];
  const map: Record<string, Personnel[]> = {};
  depts.forEach(d => {
    types.forEach(t => {
      map[makeRosterKey(d, t)] = buildSamplePersonnel(t, d);
    });
  });
  return map;
};

const App: React.FC = () => {
  const [viewMode, setViewMode] = useState<'wizard' | 'workspace'>('wizard');
  const [wizardInitialStep, setWizardInitialStep] = useState<number>(1);

  const [department, setDepartment] = useState<DepartmentType | null>('TÜMÜ');
  const [personnelType, setPersonnelType] = useState<PersonnelType | null>('Pilot');
  const [rosterMap, setRosterMap] = useState<Record<string, Personnel[]>>(buildInitialRosterMap);
  const [locations, setLocations] = useState<Location[]>(() => getRegionsForDepartment('TÜMÜ', 'Pilot'));
  const [conditions, setConditions] = useState<PlanningConditions>(DEFAULT_CONDITIONS);
  const [completedPlans, setCompletedPlans] = useState<Record<string, CompletedPlanEntry>>({});
  const [showReloadConfirmModal, setShowReloadConfirmModal] = useState(false);
  const [isLeaveModalOpen, setIsLeaveModalOpen] = useState(false);
  const [isExportingLeaveExcel, setIsExportingLeaveExcel] = useState(false);

  // Sayfa yenilendiğinde önceki önbellek kayıtlarını temizle (planlamalar yalnızca sayfa açık kaldığı sürece tutulur)
  useEffect(() => {
    try {
      window.localStorage.removeItem(COMPLETED_PLANS_STORAGE_KEY);
    } catch {
      // ignore storage errors
    }
  }, []);

  const markPlanCompleted = useCallback(
    (
      dept: DepartmentType,
      pType: PersonnelType,
      usedConditions: PlanningConditions,
      savedSchedule?: RosterAssignment[],
      savedPersonnel?: Personnel[],
      savedLocations?: Location[],
      savedPostponements?: FMIPostponement[]
    ) => {
      const key = makeRosterKey(dept, pType);
      setCompletedPlans(prev => ({
        ...prev,
        [key]: {
          completedAt: new Date().toISOString(),
          ...(dept === 'Bell-429'
            ? { bell429Mode: usedConditions.bell429PilotConditionMode || 'KOSUL_2' }
            : {}),
          ...(savedSchedule ? { schedule: savedSchedule } : {}),
          ...(savedPersonnel ? { personnel: savedPersonnel } : {}),
          ...(savedLocations ? { locations: savedLocations } : {}),
          conditions: usedConditions,
          ...(savedPostponements ? { fmiPostponements: savedPostponements } : {}),
        },
      }));
    },
    []
  );

  const buildCombinedAllUnitsPlan = useCallback(
    (pType: PersonnelType, sourcePlans: Record<string, CompletedPlanEntry>) => {
      const fleets: Array<'AT-802' | 'T-70' | 'Bell-429'> = ['AT-802', 'T-70', 'Bell-429'];
      const entries = fleets.map(f => ({
        fleet: f,
        entry: sourcePlans[makeRosterKey(f, pType)],
      }));
      if (entries.some(e => !e.entry || !e.entry.schedule || !e.entry.personnel || !e.entry.locations)) {
        return null;
      }

      // Personel listesini mevcut kayıtlı planlardan hiç değiştirmeden (ID ve birim korunarak) birleştir
      let seq = 1;
      const mergedPersonnel: Personnel[] = [];
      const seenPersonIds = new Set<string>();
      entries.forEach(({ fleet, entry }) => {
        (entry!.personnel || []).forEach(p => {
          if (seenPersonIds.has(p.id)) return;
          seenPersonIds.add(p.id);
          mergedPersonnel.push({
            ...p,
            fleetUnit: fleet,
            orderNo: seq++,
          });
        });
      });

      // Görev bölgelerini ID bazlı tekilleştirerek birleştir (her birim yalnızca kendi görev/bekleme atamalarını taşır)
      const locMap = new Map<string, Location>();
      entries.forEach(({ entry }) => {
        (entry!.locations || []).forEach(loc => {
          if (!locMap.has(loc.id)) locMap.set(loc.id, { ...loc });
        });
      });
      const mergedLocations = Array.from(locMap.values());

      // Görev atamalarını BİREBİR, hiç dokunmadan ve yeniden hesaplamadan aktar
      const mergedSchedule: RosterAssignment[] = [];
      entries.forEach(({ entry }) => {
        (entry!.schedule || []).forEach(a => mergedSchedule.push({ ...a }));
      });

      const mergedPostponements: FMIPostponement[] = [];
      entries.forEach(({ entry }) => {
        (entry!.fmiPostponements || []).forEach(fp => mergedPostponements.push({ ...fp }));
      });

      const allConds = entries
        .map(e => e.entry?.conditions)
        .filter((c): c is PlanningConditions => Boolean(c));
      const bellConds = sourcePlans[makeRosterKey('Bell-429', pType)]?.conditions;
      const startDates = allConds.map(c => c.startDate).filter(Boolean).sort();
      const endDates = allConds.map(c => c.endDate).filter(Boolean).sort();
      const mergedConditions: PlanningConditions = {
        ...DEFAULT_CONDITIONS,
        ...(bellConds || allConds[0] || {}),
        ...(startDates.length > 0 ? { startDate: startDates[0] } : {}),
        ...(endDates.length > 0 ? { endDate: endDates[endDates.length - 1] } : {}),
      };

      return {
        personnel: mergedPersonnel,
        locations: mergedLocations,
        schedule: mergedSchedule,
        conditions: mergedConditions,
        fmiPostponements: mergedPostponements,
      };
    },
    []
  );

  const syncScheduleToSavedPlans = useCallback(
    (
      dept: DepartmentType,
      pType: PersonnelType,
      nextSchedule: RosterAssignment[],
      nextPostponements?: FMIPostponement[]
    ) => {
      setCompletedPlans(prev => {
        const next = { ...prev };
        if (dept === 'TÜMÜ') {
          const allPeople = next[makeRosterKey('TÜMÜ', pType)]?.personnel || rosterMapRef.current[makeRosterKey('TÜMÜ', pType)] || [];
          const fleetByPersonId = new Map<string, 'AT-802' | 'T-70' | 'Bell-429'>();
          allPeople.forEach(p => {
            const u = p.fleetUnit || resolvePersonnelUnit({ id: p.id, fullName: p.name });
            if (u === 'AT-802' || u === 'T-70' || u === 'Bell-429') {
              fleetByPersonId.set(p.id, u);
            }
          });
          (['AT-802', 'T-70', 'Bell-429'] as const).forEach(fleet => {
            const k = makeRosterKey(fleet, pType);
            if (!next[k]) return;
            const fleetSchedule = nextSchedule.filter(a => fleetByPersonId.get(a.personnelId) === fleet);
            const fleetFp = nextPostponements
              ? nextPostponements.filter(fp => fleetByPersonId.get(fp.personnelId) === fleet)
              : next[k].fmiPostponements;
            next[k] = {
              ...next[k],
              schedule: fleetSchedule,
              ...(fleetFp ? { fmiPostponements: fleetFp } : {}),
            };
          });
          const allKey = makeRosterKey('TÜMÜ', pType);
          if (next[allKey]) {
            next[allKey] = {
              ...next[allKey],
              schedule: nextSchedule,
              ...(nextPostponements ? { fmiPostponements: nextPostponements } : {}),
            };
          }
        } else {
          const k = makeRosterKey(dept, pType);
          if (next[k]) {
            next[k] = {
              ...next[k],
              schedule: nextSchedule,
              ...(nextPostponements ? { fmiPostponements: nextPostponements } : {}),
            };
          }
        }
        return next;
      });
    },
    []
  );

  const activeDepartment = department || 'AT-802';
  const activePersonnelType = personnelType || 'Pilot';
  const activeRosterKey = makeRosterKey(activeDepartment, activePersonnelType);
  const personnel = rosterMap[activeRosterKey] || [];

  const setPersonnel: React.Dispatch<React.SetStateAction<Personnel[]>> = useCallback(
    updater => {
      setRosterMap(prev => {
        const current = prev[activeRosterKey] || [];
        const next = typeof updater === 'function' ? updater(current) : updater;
        return { ...prev, [activeRosterKey]: next };
      });
    },
    [activeRosterKey]
  );

  const [schedule, setSchedule] = useState<RosterAssignment[]>([]);
  const [fmiPostponements, setFmiPostponements] = useState<FMIPostponement[]>([]);

  const [isGenerating, setIsGenerating] = useState(false);
  const [generationProgress, setGenerationProgress] = useState<GenerationProgress | null>(null);
  const [activeTab, setActiveTab] = useState<'roster' | 'dashboard'>('roster');
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Live Yoklama Sync State
  const [liveSyncEnabled, setLiveSyncEnabled] = useState<boolean>(true);
  const [yoklamaData, setYoklamaData] = useState<YoklamaSyncResponse | null>(null);
  const [isSyncingYoklama, setIsSyncingYoklama] = useState<boolean>(false);

  const rosterMapRef = useRef<Record<string, Personnel[]>>(rosterMap);
  rosterMapRef.current = rosterMap;

  const hasActivePlans = Object.keys(completedPlans).length > 0 || schedule.length > 0;
  const allowUnloadRef = useRef(false);

  useEffect(() => {
    if (!hasActivePlans) return;

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (allowUnloadRef.current) return;
      e.preventDefault();
      e.returnValue = 'Var olan planlamalar temizlenecektir. Onaylıyor musunuz?';
      return e.returnValue;
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      const isF5 = e.key === 'F5';
      const isCtrlR = (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'r';
      if (isF5 || isCtrlR) {
        e.preventDefault();
        setShowReloadConfirmModal(true);
      }
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [hasActivePlans]);

  const handleConfirmResetAndReload = useCallback(() => {
    allowUnloadRef.current = true;
    try {
      window.localStorage.removeItem(COMPLETED_PLANS_STORAGE_KEY);
    } catch {
      // ignore storage errors
    }
    setCompletedPlans({});
    setSchedule([]);
    setFmiPostponements([]);
    setShowReloadConfirmModal(false);
    window.location.reload();
  }, []);

  useEffect(() => {
    if (successMsg) {
      const timer = setTimeout(() => {
        setSuccessMsg(null);
      }, 4000);
      return () => clearTimeout(timer);
    }
  }, [successMsg]);

  const applyYoklamaReconcile = useCallback(
    (
      syncRes: YoklamaSyncResponse,
      targetDept: DepartmentType,
      targetType: PersonnelType,
      announceChanges: boolean
    ) => {
      const key = makeRosterKey(targetDept, targetType);
      const existing = rosterMapRef.current[key] || [];
      const sourceHasRows =
        targetType === 'Pilot'
          ? syncRes.sources.pilot.hasRows
          : syncRes.sources.technician.hasRows;
      const result = reconcilePersonnelWithYoklama(
        existing,
        syncRes.records,
        targetDept,
        targetType,
        sourceHasRows
      );

      if (result.matchedCount === 0 && result.addedCount === 0 && result.removedCount === 0) {
        return;
      }

      if (result.addedCount > 0 || result.removedCount > 0 || result.matchedCount > 0) {
        setRosterMap(prev => ({ ...prev, [key]: result.nextPersonnel }));
        if (announceChanges && (result.addedCount > 0 || result.removedCount > 0)) {
          const parts: string[] = [];
          if (result.addedCount > 0) parts.push(`${result.addedCount} eklendi`);
          if (result.removedCount > 0) parts.push(`${result.removedCount} çıkarıldı`);
          setSuccessMsg(`Canlı yoklama güncellendi (${targetDept} ${targetType}): ${parts.join(', ')}.`);
        }
      }
    },
    []
  );

  const handleSyncYoklama = useCallback(
    async (silent = false) => {
      setIsSyncingYoklama(true);
      if (!silent) setError(null);
      try {
        const res = await fetchYoklamaSync({
          pilotUrl: DEFAULT_PILOT_YOKLAMA_URL,
          techUrl: DEFAULT_TECH_YOKLAMA_URL,
        });
        setYoklamaData(res);

        const currentDept = department || 'AT-802';
        const currentType = personnelType || 'Pilot';
        applyYoklamaReconcile(
          res,
          currentDept,
          currentType,
          !silent || (rosterMapRef.current[makeRosterKey(currentDept, currentType)]?.length || 0) > 0
        );

        if (!silent) {
          const matching = res.records.filter(
            r =>
              (currentDept === 'TÜMÜ' || r.department === currentDept) &&
              r.personnelType === currentType
          ).length;
          if (matching > 0) {
            setSuccessMsg(
              `Canlı yoklamadan ${currentDept} · ${currentType} için ${matching} personel senkronize edildi.`
            );
          } else if (res.records.length > 0) {
            setSuccessMsg(
              `Yoklamadan toplam ${res.records.length} kayıt alındı (${currentDept} · ${currentType} için kayıt bulunamadı).`
            );
          }
        }
      } catch (err) {
        if (!silent) {
          setError(
            err instanceof Error ? err.message : 'Yoklama bağlantısı sırasında hata oluştu.'
          );
        }
      } finally {
        setIsSyncingYoklama(false);
      }
    },
    [department, personnelType, applyYoklamaReconcile]
  );

  // Initial sync on mount + 30-second live polling while enabled
  useEffect(() => {
    handleSyncYoklama(true);
    if (!liveSyncEnabled) return;
    const intervalId = window.setInterval(() => {
      handleSyncYoklama(true);
    }, 30000);
    return () => window.clearInterval(intervalId);
  }, [liveSyncEnabled, handleSyncYoklama]);

  // Reconcile automatically when user switches fleet (AT-802 / T-70 / Bell-429) or type (Pilot / Teknisyen)
  useEffect(() => {
    if (!yoklamaData || yoklamaData.records.length === 0) return;
    const currentDept = department || 'AT-802';
    const currentType = personnelType || 'Pilot';
    applyYoklamaReconcile(yoklamaData, currentDept, currentType, false);
  }, [department, personnelType, yoklamaData, applyYoklamaReconcile]);

  const handleCompleteWizardAndGenerate = async (
    dept: DepartmentType,
    pType: PersonnelType,
    finalPersonnel: Personnel[],
    finalLocations: Location[],
    finalConditions: PlanningConditions
  ) => {
    setDepartment(dept);
    setPersonnelType(pType);
    setRosterMap(prev => ({
      ...prev,
      [makeRosterKey(dept, pType)]: finalPersonnel,
    }));
    setLocations(finalLocations);
    setConditions(finalConditions);

    // TÜMÜ seçildiğinde mevcut kayıtlı AT-802, T-70 ve Bell-429 planları hiç değiştirilmeden aktarılır
    if (dept === 'TÜMÜ' && pType !== 'Pilot') {
      const combined = buildCombinedAllUnitsPlan(pType, completedPlans);
      if (combined) {
        setRosterMap(prev => ({
          ...prev,
          [makeRosterKey('TÜMÜ', pType)]: combined.personnel,
        }));
        setLocations(combined.locations);
        setConditions(combined.conditions);
        setSchedule(combined.schedule);
        setFmiPostponements(combined.fmiPostponements);
        markPlanCompleted(
          'TÜMÜ',
          pType,
          combined.conditions,
          combined.schedule,
          combined.personnel,
          combined.locations,
          combined.fmiPostponements
        );
        setError(null);
        setViewMode('workspace');
        setActiveTab('roster');
        setIsLeaveModalOpen(true);
        setSuccessMsg(
          `Tüm Birimler (${pType}): Mevcut AT-802, T-70 ve Bell-429 planlamaları değiştirilmeden birleştirildi.`
        );
        return;
      }
      setError('Tüm Birimler görünümü için önce AT-802, T-70 ve Bell-429 planlamaları tamamlanmalıdır.');
      return;
    }

    setIsGenerating(true);
    setError(null);
    setFmiPostponements([]);
    const startedAt = Date.now();
    setGenerationProgress({ percent: 2, stage: 'Planlama başlatılıyor...', elapsedSeconds: 0 });
    const timer = window.setInterval(() => {
      const elapsed = Math.floor((Date.now() - startedAt) / 1000);
      setGenerationProgress(prev =>
        prev
          ? { ...prev, elapsedSeconds: elapsed }
          : { percent: 2, stage: 'Planlama başlatılıyor...', elapsedSeconds: elapsed }
      );
    }, 500);

    try {
      const generatedRoster = await generateRoster(
        dept,
        pType,
        finalPersonnel,
        finalLocations,
        finalConditions,
        progress => {
          const elapsed = Math.floor((Date.now() - startedAt) / 1000);
          setGenerationProgress({
            percent: progress.percent,
            stage: progress.stage,
            elapsedSeconds: elapsed,
          });
        }
      );
      setSchedule(generatedRoster);
      markPlanCompleted(dept, pType, finalConditions, generatedRoster, finalPersonnel, finalLocations, []);
      setViewMode('workspace');
      setActiveTab('roster');
      if (generatedRoster.length > 0) {
        setIsLeaveModalOpen(true);
      }
      setSuccessMsg(`${dept} ${pType} görev çizelgesi oluşturuldu.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Planlama oluşturulurken bir hata oluştu.');
    } finally {
      window.clearInterval(timer);
      setIsGenerating(false);
      setGenerationProgress(null);
    }
  };

  const handleOpenAllUnits = useCallback(
    (pType: PersonnelType) => {
      const combined = buildCombinedAllUnitsPlan(pType, completedPlans);
      if (!combined) {
        setError('Tüm Birimler için önce AT-802, T-70 ve Bell-429 planlamaları oluşturulmalıdır.');
        return;
      }
      setDepartment('TÜMÜ');
      setPersonnelType(pType);
      setRosterMap(prev => ({
        ...prev,
        [makeRosterKey('TÜMÜ', pType)]: combined.personnel,
      }));
      setLocations(combined.locations);
      setConditions(combined.conditions);
      setSchedule(combined.schedule);
      setFmiPostponements(combined.fmiPostponements);
      markPlanCompleted(
        'TÜMÜ',
        pType,
        combined.conditions,
        combined.schedule,
        combined.personnel,
        combined.locations,
        combined.fmiPostponements
      );
      setError(null);
      setViewMode('workspace');
      setActiveTab('roster');
      setSuccessMsg(
        `Tüm Birimler (${pType}): Mevcut AT-802, T-70 ve Bell-429 planlamaları hiç değiştirilmeden aktarıldı.`
      );
    },
    [buildCombinedAllUnitsPlan, completedPlans, markPlanCompleted]
  );

  const handleRegenerateFromSidebar = async (nextConditions?: PlanningConditions) => {
    const activeDept = department || 'AT-802';
    const activeType = personnelType || 'Pilot';
    const activeConds = nextConditions || conditions;

    if (activeDept === 'TÜMÜ' && activeType !== 'Pilot') {
      handleOpenAllUnits(activeType);
      return;
    }

    setIsGenerating(true);
    setError(null);
    setFmiPostponements([]);
    const startedAt = Date.now();
    setGenerationProgress({ percent: 2, stage: 'Planlama başlatılıyor...', elapsedSeconds: 0 });
    const timer = window.setInterval(() => {
      const elapsed = Math.floor((Date.now() - startedAt) / 1000);
      setGenerationProgress(prev =>
        prev
          ? { ...prev, elapsedSeconds: elapsed }
          : { percent: 2, stage: 'Planlama başlatılıyor...', elapsedSeconds: elapsed }
      );
    }, 500);

    try {
      const generatedRoster = await generateRoster(
        activeDept,
        activeType,
        personnel,
        locations,
        activeConds,
        progress => {
          const elapsed = Math.floor((Date.now() - startedAt) / 1000);
          setGenerationProgress({
            percent: progress.percent,
            stage: progress.stage,
            elapsedSeconds: elapsed,
          });
        }
      );
      setSchedule(generatedRoster);
      if (generatedRoster.length > 0) {
        markPlanCompleted(activeDept, activeType, activeConds, generatedRoster, personnel, locations, []);
        setActiveTab('roster');
        setIsLeaveModalOpen(true);
        setSuccessMsg('Görev çizelgesi güncellendi.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Beklenmeyen bir hata oluştu');
    } finally {
      window.clearInterval(timer);
      setIsGenerating(false);
      setGenerationProgress(null);
    }
  };

  const handleOpenWizard = (step = 1) => {
    setWizardInitialStep(step);
    setViewMode('wizard');
  };

  const handleSwapAssignments = (
    sourceAssignmentId: string,
    targetPersonId: string,
    targetDateStr: string
  ) => {
    setError(null);
    const newSchedule = [...schedule];

    const sourceIndex = newSchedule.findIndex(a => a.id === sourceAssignmentId);
    if (sourceIndex === -1) return;
    const sourceAssignment = newSchedule[sourceIndex];

    const targetAssignmentIndex = newSchedule.findIndex(
      a =>
        a.personnelId === targetPersonId &&
        targetDateStr >= a.startDate &&
        targetDateStr <= a.endDate
    );

    const hasConflict = (
      personId: string,
      start: string,
      end: string,
      excludeAssignmentId?: string
    ) => {
      return newSchedule.some(
        a =>
          a.personnelId === personId &&
          a.id !== excludeAssignmentId &&
          ((start >= a.startDate && start <= a.endDate) ||
            (end >= a.startDate && end <= a.endDate) ||
            (start <= a.startDate && end >= a.endDate))
      );
    };

    if (targetAssignmentIndex > -1) {
      const targetAssignment = newSchedule[targetAssignmentIndex];

      if (
        hasConflict(
          sourceAssignment.personnelId,
          targetAssignment.startDate,
          targetAssignment.endDate,
          sourceAssignment.id
        )
      ) {
        setError('Çakışma: Kaynak personel bu tarihlerde başka bir görevde.');
        return;
      }
      if (
        hasConflict(
          targetAssignment.personnelId,
          sourceAssignment.startDate,
          sourceAssignment.endDate,
          targetAssignment.id
        )
      ) {
        setError('Çakışma: Hedef personel bu tarihlerde başka bir görevde.');
        return;
      }

      const tempPersonId = sourceAssignment.personnelId;
      newSchedule[sourceIndex] = { ...sourceAssignment, personnelId: targetAssignment.personnelId };
      newSchedule[targetAssignmentIndex] = { ...targetAssignment, personnelId: tempPersonId };

      setSchedule(newSchedule);
      syncScheduleToSavedPlans(activeDepartment, activePersonnelType, newSchedule);
      setSuccessMsg('Görevler başarıyla değiştirildi.');
    } else {
      if (hasConflict(targetPersonId, sourceAssignment.startDate, sourceAssignment.endDate)) {
        setError('Çakışma: Hedef personel bu tarihlerde uygun değil.');
        return;
      }
      newSchedule[sourceIndex] = { ...sourceAssignment, personnelId: targetPersonId };
      setSchedule(newSchedule);
      syncScheduleToSavedPlans(activeDepartment, activePersonnelType, newSchedule);
      setSuccessMsg('Görev yeni personele atandı.');
    }
  };

  const handleApplySwapPlan = (payload: SwapPlanPayload) => {
    setError(null);
    const updated = applyDutySwapPlan(schedule, payload);
    setSchedule(updated);
    syncScheduleToSavedPlans(activeDepartment, activePersonnelType, updated);
    setSuccessMsg(payload.summaryMessage);
  };

  const handleDeferFMI = (
    fmiAssignmentId: string,
    daysToDefer: number,
    reason: 'ANKARA_MESAI' | 'EKSTRA_GOREV',
    extraLocationId?: string
  ) => {
    const assignment = schedule.find(a => a.id === fmiAssignmentId);
    if (!assignment || assignment.type !== 'FMI') return;

    const originalStart = new Date(assignment.startDate + 'T00:00:00Z');
    const originalEnd = new Date(assignment.endDate + 'T00:00:00Z');
    const totalDays =
      Math.ceil((originalEnd.getTime() - originalStart.getTime()) / (1000 * 60 * 60 * 24)) + 1;

    if (daysToDefer >= totalDays) {
      setError('Tüm FMI günlerini erteleyemezsiniz (en az 1 gün kalmalı).');
      return;
    }

    const newFmiStart = new Date(originalStart);
    newFmiStart.setUTCDate(newFmiStart.getUTCDate() + daysToDefer);
    const newFmiStartStr = newFmiStart.toISOString().split('T')[0];

    const activityEnd = new Date(newFmiStart);
    activityEnd.setUTCDate(activityEnd.getUTCDate() - 1);
    const activityEndStr = activityEnd.toISOString().split('T')[0];

    const newSchedule = schedule.map(a => {
      if (a.id === fmiAssignmentId) {
        return { ...a, startDate: newFmiStartStr };
      }
      return a;
    });

    if (reason === 'EKSTRA_GOREV') {
      newSchedule.push({
        id: crypto.randomUUID(),
        personnelId: assignment.personnelId,
        startDate: assignment.startDate,
        endDate: activityEndStr,
        type: 'GOREV',
        locationId: extraLocationId,
        note: 'FMI Ertelendi - Ekstra Görev',
      });
    }

    const postponement: FMIPostponement = {
      id: crypto.randomUUID(),
      personnelId: assignment.personnelId,
      originalFmiDate: assignment.startDate,
      daysDeferred: daysToDefer,
      reason,
      extraTaskLocation: locations.find(l => l.id === extraLocationId)?.name,
    };

    const nextPostponements = [...fmiPostponements, postponement];
    setSchedule(newSchedule);
    setFmiPostponements(nextPostponements);
    syncScheduleToSavedPlans(activeDepartment, activePersonnelType, newSchedule, nextPostponements);
    setSuccessMsg(`FMI başarıyla güncellendi. ${daysToDefer} gün ertelendi.`);
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* Three-zone Top Navigation Bar */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-20">
        <div className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => handleOpenWizard(1)}
            className="text-base sm:text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 text-left"
          >
            Personel Görev Planlama
          </button>

          <nav className="flex items-center gap-6 text-sm font-medium text-slate-600">
            <button
              type="button"
              onClick={() => handleOpenWizard(1)}
              className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors ${
                viewMode === 'wizard'
                  ? 'border-indigo-600 text-slate-900 font-semibold'
                  : 'border-transparent hover:text-slate-900'
              }`}
            >
              Kurulum Sihirbazı
            </button>
            <button
              type="button"
              disabled={schedule.length === 0}
              onClick={() => {
                setViewMode('workspace');
                setActiveTab('roster');
              }}
              className={`flex items-center gap-1.5 whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
                viewMode === 'workspace' && activeTab === 'roster'
                  ? 'border-indigo-600 text-slate-900 font-semibold'
                  : 'border-transparent hover:text-slate-900'
              }`}
            >
              <List className="w-4 h-4" />
              Çizelge
            </button>
            <button
              type="button"
              disabled={schedule.length === 0}
              onClick={() => {
                setViewMode('workspace');
                setActiveTab('dashboard');
              }}
              className={`flex items-center gap-1.5 whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
                viewMode === 'workspace' && activeTab === 'dashboard'
                  ? 'border-indigo-600 text-slate-900 font-semibold'
                  : 'border-transparent hover:text-slate-900'
              }`}
            >
              <BarChart3 className="w-4 h-4" />
              Analiz
            </button>
          </nav>

          <div className="shrink-0 flex items-center gap-2">
            {hasActivePlans && (
              <button
                type="button"
                onClick={() => setShowReloadConfirmModal(true)}
                className="px-3 py-2 text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg hover:bg-amber-100 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
                title="Mevcut planlamaları temizle ve sayfayı yenile"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Sıfırla
              </button>
            )}
            {viewMode === 'workspace' ? (
              <button
                type="button"
                onClick={() => handleOpenWizard(1)}
                className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                Yeni Planlama
              </button>
            ) : (
              <button
                type="button"
                disabled={schedule.length === 0}
                onClick={() => setViewMode('workspace')}
                className="px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
              >
                Çizelgeye Dön
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-[1600px] mx-auto w-full px-4 sm:px-6 lg:px-8 py-6">
        {error && (
          <div className="mb-4 bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-lg text-xs flex items-start justify-between gap-3">
            <div>
              <strong>Hata:</strong> {error}
            </div>
            <button
              type="button"
              onClick={() => setError(null)}
              className="text-red-500 hover:text-red-800 font-semibold shrink-0"
              aria-label="Kapat"
            >
              ×
            </button>
          </div>
        )}
        {successMsg && (
          <div className="mb-4 bg-emerald-50 border border-emerald-200 text-emerald-700 px-4 py-3 rounded-lg text-xs">
            {successMsg}
          </div>
        )}

        {viewMode === 'wizard' ? (
          <SetupWizard
            key={wizardInitialStep}
            department={department}
            setDepartment={dept => setDepartment(dept)}
            personnelType={personnelType}
            setPersonnelType={pType => setPersonnelType(pType)}
            personnel={personnel}
            setPersonnel={setPersonnel}
            locations={locations}
            setLocations={setLocations}
            conditions={conditions}
            setConditions={setConditions}
            onCompleteAndGenerate={handleCompleteWizardAndGenerate}
            isGenerating={isGenerating}
            generationProgress={generationProgress}
            generationError={error}
            initialStep={wizardInitialStep}
            liveSyncEnabled={liveSyncEnabled}
            setLiveSyncEnabled={setLiveSyncEnabled}
            yoklamaData={yoklamaData}
            isSyncingYoklama={isSyncingYoklama}
            onSyncYoklama={handleSyncYoklama}
            completedPlans={completedPlans}
            onOpenAllUnits={handleOpenAllUnits}
          />
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-3 space-y-6">
              <ConfigurationForm
                department={activeDepartment}
                personnelType={activePersonnelType}
                personnel={personnel}
                setPersonnel={setPersonnel}
                locations={locations}
                setLocations={setLocations}
                conditions={conditions}
                setConditions={setConditions}
                onGenerate={handleRegenerateFromSidebar}
                onOpenWizard={handleOpenWizard}
                isGenerating={isGenerating}
                generationProgress={generationProgress}
                schedule={schedule}
                onSwapAssignments={handleSwapAssignments}
                onDeferFMI={handleDeferFMI}
                liveSyncEnabled={liveSyncEnabled}
                setLiveSyncEnabled={setLiveSyncEnabled}
                yoklamaData={yoklamaData}
                isSyncingYoklama={isSyncingYoklama}
                onSyncYoklama={handleSyncYoklama}
              />
            </div>

            <div className="lg:col-span-9">
              {schedule.length === 0 ? (
                <div className="h-[500px] flex flex-col items-center justify-center text-slate-400 bg-white rounded-xl border border-dashed border-slate-300 p-8 text-center">
                  <div className="bg-slate-50 p-5 rounded-full mb-4">
                    <CalendarIcon className="w-9 h-9 text-slate-300" />
                  </div>
                  <h3 className="text-base font-semibold text-slate-900 mb-1">
                    Planlama Bekleniyor
                  </h3>
                  <p className="max-w-md mx-auto text-xs text-slate-500 mb-4">
                    Kurulum sihirbazını tamamlayarak bölüm, personel listesi ve bölge seçimlerini yapın.
                  </p>
                  <button
                    type="button"
                    onClick={() => handleOpenWizard(1)}
                    className="px-4 py-2 bg-indigo-600 text-white rounded-lg text-xs font-semibold hover:bg-indigo-700 transition-colors"
                  >
                    Kurulum Sihirbazını Aç
                  </button>
                </div>
              ) : activeTab === 'roster' ? (
                <ScheduleView
                  department={activeDepartment}
                  personnelType={activePersonnelType}
                  conditions={conditions}
                  assignments={schedule}
                  locations={locations}
                  personnel={personnel}
                  onSwapAssignments={handleSwapAssignments}
                  onApplySwapPlan={handleApplySwapPlan}
                  onOpenLeaveModal={() => setIsLeaveModalOpen(true)}
                  effectiveBell429Mode={
                    activeDepartment === 'Bell-429'
                      ? conditions.bell429PilotConditionMode || 'KOSUL_2'
                      : activeDepartment === 'TÜMÜ'
                      ? completedPlans[makeRosterKey('Bell-429', activePersonnelType)]?.bell429Mode ||
                        conditions.bell429PilotConditionMode ||
                        'KOSUL_2'
                      : undefined
                  }
                />
              ) : (
                <Dashboard
                  department={activeDepartment}
                  personnelType={activePersonnelType}
                  locations={locations}
                  conditions={conditions}
                  assignments={schedule}
                  personnel={personnel}
                  fmiPostponements={fmiPostponements}
                  onOpenLeaveModal={() => setIsLeaveModalOpen(true)}
                  effectiveBell429Mode={
                    activeDepartment === 'Bell-429'
                      ? conditions.bell429PilotConditionMode || 'KOSUL_2'
                      : activeDepartment === 'TÜMÜ'
                      ? completedPlans[makeRosterKey('Bell-429', activePersonnelType)]?.bell429Mode ||
                        conditions.bell429PilotConditionMode ||
                        'KOSUL_2'
                      : undefined
                  }
                />
              )}
            </div>
          </div>
        )}
      </main>

      {/* Görev Planlama Sonrası İzin Oluşturma Penceresi */}
      <AnnualLeaveModal
        isOpen={isLeaveModalOpen && schedule.length > 0}
        onClose={() => setIsLeaveModalOpen(false)}
        department={activeDepartment}
        personnelType={activePersonnelType}
        personnel={personnel}
        assignments={schedule}
        locations={locations}
        conditions={conditions}
        isExportingExcel={isExportingLeaveExcel}
        onExportExcel={async () => {
          try {
            setIsExportingLeaveExcel(true);
            const exportParams = buildExportStatisticsParams({
              department: activeDepartment,
              personnelType: activePersonnelType,
              locations,
              conditions,
              assignments: schedule,
              personnel,
            });
            await downloadStatisticsReportExcel(exportParams);
          } finally {
            setIsExportingLeaveExcel(false);
          }
        }}
      />

      {/* Sayfa Yenileme / Planlama Sıfırlama Onay Modalı */}
      {showReloadConfirmModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-md overflow-hidden">
            <div className="p-5 flex items-start gap-3">
              <div className="p-2.5 rounded-xl bg-amber-100 text-amber-700 shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="space-y-1.5">
                <h3 className="text-sm font-bold text-slate-900">
                  Var olan planlamalar temizlenecektir
                </h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Sayfayı yenilediğinizde şu ana kadar oluşturulan mevcut planlamaların tamamı sıfırlanacaktır. Onaylıyor musunuz?
                </p>
              </div>
            </div>
            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowReloadConfirmModal(false)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors"
              >
                Hayır, Kal
              </button>
              <button
                type="button"
                onClick={handleConfirmResetAndReload}
                className="px-4 py-2 text-xs font-bold text-white bg-amber-600 rounded-lg hover:bg-amber-700 transition-colors"
              >
                Evet, Yenile ve Sıfırla
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default App;