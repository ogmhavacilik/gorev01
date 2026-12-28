import React, { useState, useMemo, useRef, useEffect } from 'react';
import {
  Plane,
  Users,
  Download,
  Upload,
  MapPin,
  SlidersHorizontal,
  ArrowRight,
  ArrowLeft,
  Plus,
  Trash2,
  Check,
  FileSpreadsheet,
  Calendar,
  Play,
  AlertCircle,
  RefreshCw,
  Link2,
  ChevronDown,
  ChevronUp,
  Pin,
  ShieldCheck,
} from 'lucide-react';
import {
  AnkaraPairRule,
  Bell429PilotConditionMode,
  DepartmentType,
  ExperienceLevel,
  FixedAssignmentRule,
  GenerationProgress,
  Location,
  Personnel,
  PersonnelType,
  PlanningConditions,
  YoklamaSyncResponse,
} from '../types';
import {
  BELL429_STANDBY_REGIONS,
  DEPARTMENTS,
  PERSONNEL_TYPES,
  STANDARD_REGIONS,
  SYSTEM_PERSONNEL_NAMES,
  ROLE_COLORS,
  WEEKDAY_OPTIONS,
  buildSamplePersonnel,
  calculateTargetStats,
  downloadPersonnelTemplate,
  findDefaultPilotSecondaryAssignment,
  getBell429StandbyRegions,
  getDefaultRoleForType,
  getRegionsForDepartment,
  getRoleDefinitions,
  isBell429StandbyRegion,
  isBell429TasraPerson,
  normalizeBell429Pilot,
  parsePersonnelFile,
  resolvePersonnelUnit,
} from '../constants/planningConfig';
import StudentPilotInfoModal from './StudentPilotInfoModal';
import MasterPoolEditor from './MasterPoolEditor';

interface SetupWizardProps {
  department: DepartmentType | null;
  setDepartment: (dept: DepartmentType) => void;
  personnelType: PersonnelType | null;
  setPersonnelType: (type: PersonnelType) => void;
  personnel: Personnel[];
  setPersonnel: React.Dispatch<React.SetStateAction<Personnel[]>>;
  locations: Location[];
  setLocations: React.Dispatch<React.SetStateAction<Location[]>>;
  conditions: PlanningConditions;
  setConditions: React.Dispatch<React.SetStateAction<PlanningConditions>>;
  onCompleteAndGenerate: (
    dept: DepartmentType,
    pType: PersonnelType,
    finalPersonnel: Personnel[],
    finalLocations: Location[],
    finalConditions: PlanningConditions
  ) => void;
  isGenerating: boolean;
  generationProgress?: GenerationProgress | null;
  initialStep?: number;
  liveSyncEnabled?: boolean;
  setLiveSyncEnabled?: React.Dispatch<React.SetStateAction<boolean>>;
  yoklamaData?: YoklamaSyncResponse | null;
  isSyncingYoklama?: boolean;
  onSyncYoklama?: (silent?: boolean) => Promise<void> | void;
  completedPlans?: Record<string, { completedAt: string; bell429Mode?: 'KOSUL_1' | 'KOSUL_2' }>;
  onOpenAllUnits?: (pType: PersonnelType) => void;
}

const TECH_STEPS = [
  { id: 1, label: 'Personel Türü' },
  { id: 2, label: 'Bölüm Seçimi' },
  { id: 3, label: 'Şablon ve Yükleme' },
  { id: 4, label: 'Bölge Seçimi' },
  { id: 5, label: 'Koşullar ve Tarih' },
];

const PILOT_STEPS = [
  { id: 1, label: 'Personel Türü' },
  { id: 3, label: 'Tek Ana Havuz' },
  { id: 4, label: 'Bölge Seçimi' },
  { id: 5, label: 'Koşullar ve Tarih' },
];

const SetupWizard: React.FC<SetupWizardProps> = ({
  department,
  setDepartment,
  personnelType,
  setPersonnelType,
  personnel,
  setPersonnel,
  locations,
  setLocations,
  conditions,
  setConditions,
  onCompleteAndGenerate,
  isGenerating,
  generationProgress,
  initialStep = 1,
  liveSyncEnabled = true,
  setLiveSyncEnabled,
  yoklamaData,
  isSyncingYoklama = false,
  onSyncYoklama,
  completedPlans = {},
  onOpenAllUnits,
}) => {
  const REQUIRED_FLEETS: Array<'AT-802' | 'T-70' | 'Bell-429'> = ['AT-802', 'T-70', 'Bell-429'];
  const isPlanDone = (d: DepartmentType, t: PersonnelType) =>
    Boolean(completedPlans[`${d}::${t}`]);
  const missingFleetsFor = (t: PersonnelType) =>
    REQUIRED_FLEETS.filter(f => !isPlanDone(f, t));
  const isAllUnitsPilotReady = missingFleetsFor('Pilot').length === 0;
  const isAllUnitsTechReady = missingFleetsFor('Uçuş Teknisyeni').length === 0;
  const isAllUnitsAnyReady = isAllUnitsPilotReady || isAllUnitsTechReady;
  const bell429PilotMode = completedPlans['Bell-429::Pilot']?.bell429Mode;
  const bell429TechMode = completedPlans['Bell-429::Uçuş Teknisyeni']?.bell429Mode;
  const showBell429Kosul2Notice =
    bell429PilotMode === 'KOSUL_2' || bell429TechMode === 'KOSUL_2';
  const [step, setStep] = useState<number>(initialStep);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadedFileName, setUploadedFileName] = useState<string | null>(null);
  const [newPersonName, setNewPersonName] = useState<string>('');
  const [customRegionName, setCustomRegionName] = useState<string>('');
  const [showYoklamaInfo, setShowYoklamaInfo] = useState<boolean>(false);
  const [studentPilotModalPerson, setStudentPilotModalPerson] = useState<string | null>(null);
  const [fixedPersonId, setFixedPersonId] = useState<string>('');
  const [fixedLocationId, setFixedLocationId] = useState<string>('');
  const [fixedStartDate, setFixedStartDate] = useState<string>(conditions.startDate || '2026-05-07');
  const [fixedEndDate, setFixedEndDate] = useState<string>(conditions.startDate || '2026-05-07');
  const [fixedIncludeFmi, setFixedIncludeFmi] = useState<boolean>(true);
  const [fixedNote, setFixedNote] = useState<string>('');
  const [fixedRuleError, setFixedRuleError] = useState<string | null>(null);
  const [pairPersonAId, setPairPersonAId] = useState<string>('');
  const [pairPersonBId, setPairPersonBId] = useState<string>('');
  const [pairLabel, setPairLabel] = useState<string>('');
  const [pairRuleError, setPairRuleError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const activeDept = department || 'AT-802';
  const activeType = personnelType || 'Pilot';
  const roleDefinitions = useMemo(
    () => getRoleDefinitions(activeType, activeDept),
    [activeType, activeDept]
  );
  const isPilot = activeType === 'Pilot';
  const showTechNewColumn = !isPilot && (activeDept === 'AT-802' || activeDept === 'TÜMÜ');
  const studentPilotCount = useMemo(
    () => (isPilot ? personnel.filter(p => p.role === 'Öğrenci Pilot').length : 0),
    [isPilot, personnel]
  );

  const normalizeLocationsForType = (
    list: Location[],
    targetType: PersonnelType,
    targetDept: DepartmentType = activeDept
  ): Location[] => {
    const allowsNew = targetDept === 'AT-802' || targetDept === 'TÜMÜ';
    const targetDefaults = getRegionsForDepartment(targetDept, targetType);
    return list.map(l => {
      if (targetType === 'Pilot') {
        if ((l.requiredMixed || 0) > 0 && (l.requiredExperienced || 0) === 0 && (l.requiredNew || 0) === 0) {
          return l;
        }
        const pilotDefault = targetDefaults.find(s => s.id === l.id);
        const mixed =
          isBell429StandbyRegion(l)
            ? 2
            : pilotDefault?.requiredMixed && pilotDefault.requiredMixed > 0
            ? pilotDefault.requiredMixed
            : 2;
        return { ...l, requiredExperienced: 0, requiredNew: 0, requiredMixed: mixed };
      }
      // Uçuş Teknisyeni: if coming from Pilot (only requiredMixed set), restore technician split
      if (isBell429StandbyRegion(l)) {
        return {
          ...l,
          requiredExperienced: 0,
          requiredNew: 0,
          requiredMixed: 1,
          rotationDays: l.rotationDays || 7,
        };
      }
      if ((l.requiredExperienced || 0) === 0 && (l.requiredNew || 0) === 0 && (l.requiredMixed || 0) > 0) {
        const deptDefaults = targetDefaults.find(s => s.id === l.id);
        if (deptDefaults) return { ...deptDefaults };
        const std =
          STANDARD_REGIONS.find(s => s.id === l.id) ||
          BELL429_STANDBY_REGIONS.find(s => s.id === l.id);
        if (std) {
          return allowsNew ? { ...std } : { ...std, requiredNew: 0 };
        }
        return {
          ...l,
          requiredExperienced: 1,
          requiredNew: allowsNew ? Math.max(0, (l.requiredMixed || 1) - 1) : 0,
          requiredMixed: 0,
        };
      }
      if (!allowsNew && (l.requiredNew || 0) > 0) {
        return { ...l, requiredNew: 0 };
      }
      return l;
    });
  };

  const buildPoolForDepartment = (dept: DepartmentType, targetType: PersonnelType): Location[] => {
    const map = new Map<string, Location>();
    getRegionsForDepartment(dept, targetType).forEach(r => map.set(r.id, { ...r }));
    STANDARD_REGIONS.forEach(r => {
      if (!map.has(r.id)) map.set(r.id, { ...r });
    });
    return normalizeLocationsForType(Array.from(map.values()), targetType, dept);
  };

  // Live target stats for Step 5
  const targetStats = useMemo(() => {
    return calculateTargetStats(
      personnel,
      locations,
      conditions.startDate,
      conditions.endDate,
      conditions
    );
  }, [personnel, locations, conditions]);

  // Available region pool: fleet default regions + standard regions
  const [regionPool, setRegionPool] = useState<Location[]>(() => {
    const basePool = buildPoolForDepartment(activeDept, activeType);
    const map = new Map<string, Location>();
    basePool.forEach(r => map.set(r.id, { ...r }));
    locations.forEach(l => {
      if (activeDept === 'Bell-429' || activeDept === 'TÜMÜ' || !isBell429StandbyRegion(l)) {
        map.set(l.id, { ...l });
      }
    });
    return normalizeLocationsForType(Array.from(map.values()), activeType, activeDept);
  });

  // Sync Bell-429 standby regions when switching department or personnel type
  useEffect(() => {
    if (activeDept === 'Bell-429' || activeDept === 'TÜMÜ') {
      const normalizedStandby = getBell429StandbyRegions(activeType);
      setRegionPool(prev => {
        const next = prev.map(item => {
          const match = normalizedStandby.find(sb => sb.id === item.id);
          return match ? { ...item, ...match } : item;
        });
        normalizedStandby.forEach(sb => {
          if (!next.some(item => item.id === sb.id)) {
            next.push(sb);
          }
        });
        return next;
      });
    } else {
      setRegionPool(prev => prev.filter(l => !isBell429StandbyRegion(l)));
      setLocations(prev => prev.filter(l => !isBell429StandbyRegion(l)));
    }
  }, [activeDept, activeType]);

  const handleSelectDepartment = (dept: DepartmentType) => {
    setDepartment(dept);
    const deptDefaults = getRegionsForDepartment(dept, activeType);
    setLocations(deptDefaults);
    setRegionPool(buildPoolForDepartment(dept, activeType));
  };

  const handleSelectPersonnelType = (type: PersonnelType) => {
    setPersonnelType(type);
    if (type === 'Pilot') {
      // Pilotlar için hava aracı bölümü seçimi adımı atlanır; tek ana havuz (TÜMÜ) kullanılır.
      setDepartment('TÜMÜ');
      const pilotRegions = getRegionsForDepartment('TÜMÜ', 'Pilot');
      setLocations(pilotRegions);
      setRegionPool(buildPoolForDepartment('TÜMÜ', 'Pilot'));
    } else {
      const nextDept: DepartmentType =
        !department || department === 'TÜMÜ' ? 'Bell-429' : department;
      setDepartment(nextDept);
      setLocations(getRegionsForDepartment(nextDept, type));
      setRegionPool(buildPoolForDepartment(nextDept, type));
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadError(null);

    try {
      const parsed = await parsePersonnelFile(file, activeType, activeDept);
      if (parsed.length === 0) {
        setUploadError('Dosyada geçerli personel satırı bulunamadı. Lütfen "Sıra No" ve "Personel Adı" sütunlarını kontrol edin.');
        return;
      }
      setPersonnel(parsed);
      setUploadedFileName(file.name);
    } catch (err) {
      setUploadError('Dosya okunamadı. Lütfen geçerli bir .xlsx veya .csv şablonu yükleyin.');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleLoadSampleList = () => {
    const sample = buildSamplePersonnel(activeType, activeDept);
    setPersonnel(sample);
    setUploadedFileName(`Sistem ${activeDept} ${activeType} Listesi (${sample.length} kişi)`);
    setUploadError(null);
  };

  const handleAddManualPerson = () => {
    const trimmed = newPersonName.trim();
    if (!trimmed) return;
    const nextOrder = personnel.length > 0 ? Math.max(...personnel.map(p => p.orderNo)) + 1 : 1;
    const autoSec = activeType === 'Pilot' ? findDefaultPilotSecondaryAssignment(trimmed) : null;
    const isDby = Boolean(autoSec?.isDby);
    const defaultRole = isDby
      ? 'Daire Başkan Yardımcısı'
      : autoSec
      ? autoSec.role
      : getDefaultRoleForType(activeType, personnel.length, personnel.length + 1);
    const def = roleDefinitions[defaultRole] || Object.values(roleDefinitions)[0];
    const resolvedFleet = activeDept !== 'TÜMÜ' ? activeDept : 'Bell-429';

    setPersonnel(prev => [
      ...prev,
      normalizeBell429Pilot(
        {
          id: `p-man-${Date.now()}`,
          orderNo: nextOrder,
          name: trimmed,
          role: defaultRole,
          experience: def.exp,
          workloadFactor: isDby ? 0.5 : def.duty,
          ankaraFactor: isDby ? 1.5 : def.ankara,
          previousDutyDays: 0,
          fleetUnit: resolvedFleet,
          amirlik: autoSec?.amirlik || '',
          secondaryResponsibilities: autoSec ? [autoSec.title] : [],
          isDaireBaskanYrd: isDby,
          isTasra: resolvedFleet === 'Bell-429' && isBell429TasraPerson({ name: trimmed }),
          excuses: [],
        },
        activeType,
        activeDept
      ),
    ]);
    setNewPersonName('');
  };

  const handleRemovePerson = (id: string) => {
    setPersonnel(prev => prev.filter(p => p.id !== id));
  };

  const handleUpdatePerson = (
    id: string,
    field: keyof Personnel,
    value: unknown
  ) => {
    const targetPerson = personnel.find(p => p.id === id);
    if (field === 'role' && value === 'Öğrenci Pilot' && activeType === 'Pilot' && targetPerson) {
      setStudentPilotModalPerson(targetPerson.name);
    }

    setPersonnel(prev =>
      prev.map(p => {
        if (p.id !== id) return p;
        const updated: Personnel = { ...p, [field]: value };

        if (field === 'role' && roleDefinitions[value as string]) {
          const personUnit = resolvePersonnelUnit(p);
          const effectiveDept = personUnit === 'Bell-429' ? 'Bell-429' : activeDept;
          const def =
            getRoleDefinitions(activeType, effectiveDept)[value as string] ||
            roleDefinitions[value as string];
          updated.workloadFactor = def.duty;
          updated.ankaraFactor = def.ankara;
          updated.experience = def.exp;
          updated.isDaireBaskanYrd = value === 'Daire Başkan Yardımcısı';
          return normalizeBell429Pilot(updated, activeType, activeDept);
        } else if (field === 'workloadFactor') {
          const num = Number(value);
          if (!isNaN(num)) {
            const safeNum = Math.max(0, Math.min(2, num));
            updated.workloadFactor = safeNum;
            updated.ankaraFactor = Number(Math.max(0, Math.min(2, 2.0 - safeNum)).toFixed(1));
          }
        } else if (field === 'ankaraFactor') {
          const num = Number(value);
          if (!isNaN(num)) {
            updated.ankaraFactor = Math.max(0, Math.min(2, num));
          }
        } else if (field === 'targetDutyDays') {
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
  };

  const handleAddFixedAssignment = () => {
    setFixedRuleError(null);
    if (!fixedPersonId || !fixedLocationId || !fixedStartDate || !fixedEndDate) {
      setFixedRuleError('Personel, görev yeri ve tarih aralığı seçin.');
      return;
    }
    if (fixedEndDate < fixedStartDate) {
      setFixedRuleError('Bitiş tarihi başlangıç tarihinden önce olamaz.');
      return;
    }
    const existingOverlap = (conditions.fixedAssignments || []).some(
      r =>
        r.personnelId === fixedPersonId &&
        r.startDate <= fixedEndDate &&
        r.endDate >= fixedStartDate
    );
    if (existingOverlap) {
      setFixedRuleError('Bu personel için seçilen tarih aralığında zaten sabit atama var.');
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

  const handleRemoveFixedAssignment = (id: string) => {
    setConditions(prev => ({
      ...prev,
      fixedAssignments: (prev.fixedAssignments || []).filter(r => r.id !== id),
    }));
  };

  const handleAddAnkaraPair = () => {
    setPairRuleError(null);
    if (!pairPersonAId || !pairPersonBId) {
      setPairRuleError('İki personel seçin.');
      return;
    }
    if (pairPersonAId === pairPersonBId) {
      setPairRuleError('Farklı iki personel seçin.');
      return;
    }
    const duplicate = (conditions.ankaraPairRules || []).some(
      r =>
        (r.personAId === pairPersonAId && r.personBId === pairPersonBId) ||
        (r.personAId === pairPersonBId && r.personBId === pairPersonAId)
    );
    if (duplicate) {
      setPairRuleError('Bu personel çifti zaten eklenmiş.');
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

  const handleRemoveAnkaraPair = (id: string) => {
    setConditions(prev => ({
      ...prev,
      ankaraPairRules: (prev.ankaraPairRules || []).filter(r => r.id !== id),
    }));
  };

  // Region count & toggle logic
  const handleSelectRegionCount = (count: number) => {
    const clamped = Math.max(1, Math.min(regionPool.length, count));
    const chosen = regionPool.slice(0, clamped).map(r => {
      const existing = locations.find(l => l.id === r.id);
      return existing ? existing : { ...r };
    });
    setLocations(chosen);
  };

  const handleToggleRegion = (region: Location) => {
    const exists = locations.some(l => l.id === region.id);
    if (exists) {
      setLocations(prev => prev.filter(l => l.id !== region.id));
    } else {
      setLocations(prev => [...prev, { ...region }]);
    }
  };

  const handleUpdateLocationSlots = (
    id: string,
    field: 'requiredExperienced' | 'requiredNew' | 'requiredMixed' | 'rotationDays',
    val: number
  ) => {
    const safeVal =
      field === 'rotationDays'
        ? Math.max(3, Math.min(30, isNaN(val) ? conditions.rotationDays : val))
        : Math.max(0, isNaN(val) ? 0 : val);
    const patch = (l: Location): Location => {
      if (l.id !== id) return l;
      if (field === 'rotationDays') {
        return { ...l, rotationDays: safeVal };
      }
      if (isPilot) {
        return { ...l, requiredExperienced: 0, requiredNew: 0, requiredMixed: safeVal };
      }
      return { ...l, [field]: safeVal };
    };
    setLocations(prev => prev.map(patch));
    setRegionPool(prev => prev.map(patch));
  };

  const handleConvertAllRegionsToMixed = () => {
    const convert = (l: Location): Location => {
      const total =
        (l.requiredExperienced || 0) + (l.requiredNew || 0) + (l.requiredMixed || 0);
      return {
        ...l,
        requiredExperienced: 0,
        requiredNew: 0,
        requiredMixed: Math.max(1, total),
      };
    };
    setLocations(prev => prev.map(convert));
    setRegionPool(prev => prev.map(convert));
  };

  const handleSetAllPersonnelNF = () => {
    setPersonnel(prev =>
      prev.map(p => normalizeBell429Pilot({ ...p, experience: 'N/F' }, activeType, activeDept))
    );
  };

  const handleAddCustomRegion = () => {
    const trimmed = customRegionName.trim();
    if (!trimmed) return;
    const newLoc: Location = isPilot
      ? {
          id: `reg-custom-${Date.now()}`,
          name: trimmed,
          requiredExperienced: 0,
          requiredNew: 0,
          requiredMixed: 2,
        }
      : {
          id: `reg-custom-${Date.now()}`,
          name: trimmed,
          requiredExperienced: 1,
          requiredNew: 0,
          requiredMixed: 0,
        };
    setRegionPool(prev => [...prev, newLoc]);
    setLocations(prev => [...prev, newLoc]);
    setCustomRegionName('');
  };

  const isPilotFlow = personnelType === 'Pilot';
  const visibleSteps = isPilotFlow ? PILOT_STEPS : TECH_STEPS;

  const canProceedFromStep = (currentStep: number): boolean => {
    if (currentStep === 1) {
      return Boolean(personnelType);
    }
    if (currentStep === 2) {
      if (!department) return false;
      if (department === 'TÜMÜ' && !isPilotFlow && !isAllUnitsTechReady) return false;
      return true;
    }
    if (currentStep === 3) return personnel.length > 0;
    if (currentStep === 4) return locations.length > 0;
    if (currentStep === 5) {
      return (
        personnel.length > 0 &&
        locations.length > 0 &&
        Boolean(conditions.startDate) &&
        Boolean(conditions.endDate) &&
        conditions.endDate >= conditions.startDate
      );
    }
    return true;
  };

  const handleNext = () => {
    if (step === 1) {
      if (!canProceedFromStep(1)) return;
      if (personnelType === 'Pilot') {
        setDepartment('TÜMÜ');
        setLocations(prev =>
          normalizeLocationsForType(
            prev.length > 0 ? prev : getRegionsForDepartment('TÜMÜ', 'Pilot'),
            'Pilot',
            'TÜMÜ'
          )
        );
        setRegionPool(buildPoolForDepartment('TÜMÜ', 'Pilot'));
        setStep(3);
        return;
      }
      setStep(2);
      return;
    }
    if (step === 2) {
      if (!canProceedFromStep(2)) return;
      setLocations(prev =>
        normalizeLocationsForType(
          prev.length > 0 ? prev : getRegionsForDepartment(activeDept, activeType),
          activeType,
          activeDept
        )
      );
      setRegionPool(prev => normalizeLocationsForType(prev, activeType, activeDept));
      setStep(3);
      return;
    }
    if (step === 3 && locations.length === 0) {
      setLocations(getRegionsForDepartment(activeDept, activeType));
    }
    if (step < 5 && canProceedFromStep(step)) {
      setStep(step + 1);
    }
  };

  const handleBack = () => {
    if (step === 3 && personnelType === 'Pilot') {
      setStep(1);
      return;
    }
    if (step > 1) setStep(step - 1);
  };

  const handleFinish = () => {
    const finalDept: DepartmentType = personnelType === 'Pilot' ? 'TÜMÜ' : (department || 'Bell-429');
    if (!personnelType) return;
    if (!canProceedFromStep(5)) return;
    onCompleteAndGenerate(finalDept, personnelType, personnel, locations, conditions);
  };

  const totalDailyExp = locations.reduce((sum, l) => sum + (l.requiredExperienced || 0), 0);
  const totalDailyNew = locations.reduce((sum, l) => sum + (l.requiredNew || 0), 0);
  const totalDailyMixed = locations.reduce((sum, l) => sum + (l.requiredMixed || 0), 0);

  return (
    <div className="max-w-6xl mx-auto w-full py-4 space-y-6">
      {/* Progress Stepper */}
      <nav aria-label="Kurulum adımları" className="bg-white border border-slate-200 rounded-xl px-6 py-4">
        <ol className={`grid grid-cols-2 ${isPilotFlow ? 'sm:grid-cols-4' : 'sm:grid-cols-5'} gap-3`}>
          {visibleSteps.map((item, idx) => {
            const isActive = step === item.id;
            const currentPos = visibleSteps.findIndex(s => s.id === step);
            const isCompleted = idx < currentPos;
            const isClickable = idx <= currentPos || (idx === currentPos + 1 && canProceedFromStep(step));
            return (
              <li key={item.id}>
                <button
                  type="button"
                  disabled={!isClickable}
                  onClick={() => isClickable && setStep(item.id)}
                  className={`w-full flex items-center gap-2.5 text-left px-3 py-2 rounded-lg border transition-colors ${
                    isActive
                      ? 'bg-indigo-50 border-indigo-200 text-indigo-900'
                      : isCompleted
                      ? 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                      : 'bg-white border-transparent text-slate-400 cursor-not-allowed'
                  }`}
                >
                  <span
                    className={`w-6 h-6 rounded-md flex items-center justify-center text-xs font-mono font-semibold shrink-0 ${
                      isActive
                        ? 'bg-indigo-600 text-white'
                        : isCompleted
                        ? 'bg-emerald-600 text-white'
                        : 'bg-slate-100 text-slate-500'
                    }`}
                  >
                    {isCompleted ? <Check className="w-3.5 h-3.5" /> : `0${idx + 1}`}
                  </span>
                  <span className="text-xs font-semibold truncate">{item.label}</span>
                </button>
              </li>
            );
          })}
        </ol>
      </nav>

      {/* Main Step Surface */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-6">
        {/* STEP 1: PERSONEL TÜRÜ SEÇİMİ (Hava aracı seçiminden ÖNCE gelir) */}
        {step === 1 && (
          <div className="space-y-6">
            <div className="border-b border-slate-100 pb-4">
              <div className="text-xs font-medium text-indigo-600 mb-1">
                Adım 01 / 0{visibleSteps.length}
              </div>
              <h2 className="text-xl font-bold text-slate-900">Personel Türü Seçimi</h2>
              <p className="text-sm text-slate-500 mt-1">
                Önce planlama yapılacak kadro türünü seçin. <strong>Pilot</strong> seçildiğinde tüm pilotlar tek bir ana havuzda (Bell-429 · T-70 · AT-802) yönetilir; hava aracı bölümü seçimi adımı uygulanmaz.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {PERSONNEL_TYPES.map(type => {
                const selected = personnelType === type.id;
                const roleList = Object.keys(getRoleDefinitions(type.id));
                return (
                  <button
                    key={type.id}
                    type="button"
                    onClick={() => handleSelectPersonnelType(type.id)}
                    className={`text-left p-6 rounded-xl border transition-all flex flex-col justify-between gap-4 ${
                      selected
                        ? 'border-indigo-600 bg-indigo-50/50 ring-2 ring-indigo-600/20'
                        : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/50'
                    }`}
                  >
                    <div className="flex items-start justify-between">
                      <div
                        className={`p-2.5 rounded-lg ${
                          selected
                            ? 'bg-indigo-600 text-white'
                            : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        <Users className="w-5 h-5" />
                      </div>
                      {selected && (
                        <span className="text-xs font-semibold text-indigo-700 flex items-center gap-1">
                          <Check className="w-4 h-4" /> Seçildi
                        </span>
                      )}
                    </div>
                    <div>
                      <h3 className="text-lg font-bold text-slate-900">{type.title}</h3>
                      <p className="text-xs text-slate-500 mt-1 leading-relaxed">{type.description}</p>
                      {type.id === 'Pilot' ? (
                        <div className="mt-3 px-3 py-2 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 text-[11px] font-medium">
                          Tek Ana Havuz: Tüm pilotlar birim etiketiyle (Bell-429 · T-70 · AT-802) tek listede yönetilir; ayrı bölüm seçimi adımı atlanır.
                        </div>
                      ) : (
                        <div className="mt-3 px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 text-slate-700 text-[11px] font-medium">
                          Bir sonraki adımda hava aracı bölümü (Bell-429, T-70, AT-802 veya Tüm Birimler) seçilir.
                        </div>
                      )}
                      <div className="mt-4 pt-3 border-t border-slate-200/70 text-xs text-slate-600">
                        <span className="font-semibold text-slate-700">Tanımlı Görevler: </span>
                        {roleList.join(' · ')}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* STEP 2: BÖLÜM SEÇİMİ (Sadece Uçuş Teknisyeni için gösterilir) */}
        {step === 2 && (
          <div className="space-y-6">
            <div className="border-b border-slate-100 pb-4">
              <div className="text-xs font-medium text-indigo-600 mb-1">
                Adım 02 / 05 · {activeType}
              </div>
              <h2 className="text-xl font-bold text-slate-900">Hava Aracı Bölümü Seçimi</h2>
              <p className="text-sm text-slate-500 mt-1">
                Uçuş teknisyeni görev çizelgesinin hazırlanacağı hava aracı filosunu seçin.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              {DEPARTMENTS.map(dept => {
                const selected = department === dept.id;
                const isAll = dept.id === 'TÜMÜ';
                const disabledAll = isAll && !isAllUnitsAnyReady;
                const fleetPilotDone = !isAll && isPlanDone(dept.id, 'Pilot');
                const fleetTechDone = !isAll && isPlanDone(dept.id, 'Uçuş Teknisyeni');
                const fleetBellMode =
                  dept.id === 'Bell-429'
                    ? completedPlans['Bell-429::Pilot']?.bell429Mode ||
                      completedPlans['Bell-429::Uçuş Teknisyeni']?.bell429Mode
                    : undefined;

                if (isAll) {
                  return (
                    <div
                      key={dept.id}
                      onClick={() => {
                        if (!isAllUnitsAnyReady) return;
                        if (isAllUnitsPilotReady && !isAllUnitsTechReady && onOpenAllUnits) {
                          onOpenAllUnits('Pilot');
                        } else if (isAllUnitsTechReady && !isAllUnitsPilotReady && onOpenAllUnits) {
                          onOpenAllUnits('Uçuş Teknisyeni');
                        } else if (isAllUnitsPilotReady && onOpenAllUnits) {
                          onOpenAllUnits('Pilot');
                        } else {
                          handleSelectDepartment('TÜMÜ');
                        }
                      }}
                      className={`text-left p-5 rounded-xl border transition-all flex flex-col justify-between gap-3 ${
                        disabledAll
                          ? 'border-slate-200 bg-slate-50/70 opacity-65 cursor-not-allowed'
                          : selected
                          ? 'border-indigo-600 bg-indigo-50/50 ring-2 ring-indigo-600/20 cursor-pointer'
                          : 'border-emerald-300 bg-emerald-50/20 hover:border-indigo-400 hover:bg-indigo-50/30 cursor-pointer'
                      }`}
                    >
                      <div className="flex items-start justify-between">
                        <div
                          className={`p-2.5 rounded-lg ${
                            disabledAll
                              ? 'bg-slate-200 text-slate-400'
                              : selected
                              ? 'bg-indigo-600 text-white'
                              : 'bg-emerald-600 text-white'
                          }`}
                        >
                          <Plane className="w-5 h-5" />
                        </div>
                        {selected && isAllUnitsAnyReady ? (
                          <span className="text-xs font-semibold text-indigo-700 flex items-center gap-1">
                            <Check className="w-4 h-4" /> Seçildi
                          </span>
                        ) : disabledAll ? (
                          <span className="text-[11px] font-semibold text-slate-500">
                            Kilitli
                          </span>
                        ) : (
                          <span className="text-[11px] font-semibold text-emerald-700">
                            Aktif
                          </span>
                        )}
                      </div>
                      <div>
                        <h3 className="text-lg font-bold text-slate-900">{dept.title}</h3>
                        <p className="text-xs font-medium text-slate-600 mt-0.5">{dept.subtitle}</p>
                        <p className="text-[11px] text-slate-500 mt-1.5 leading-relaxed">
                          Mevcut AT-802, T-70 ve Bell-429 planlamaları hiç değiştirilmeden doğrudan tek listede birleştirilir.
                        </p>
                      </div>
                      <div className="space-y-1.5 pt-2 border-t border-slate-200/80">
                        <button
                          type="button"
                          disabled={!isAllUnitsPilotReady}
                          onClick={e => {
                            e.stopPropagation();
                            if (!isAllUnitsPilotReady) return;
                            if (onOpenAllUnits) {
                              onOpenAllUnits('Pilot');
                            } else {
                              handleSelectDepartment('TÜMÜ');
                              handleSelectPersonnelType('Pilot');
                              setStep(3);
                            }
                          }}
                          className={`w-full px-2.5 py-1.5 rounded-lg text-[11px] font-bold flex items-center justify-between border transition-colors ${
                            isAllUnitsPilotReady
                              ? 'bg-emerald-600 text-white border-emerald-700 hover:bg-emerald-700 cursor-pointer'
                              : 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed'
                          }`}
                        >
                          <span>Tüm Birimler · Pilot</span>
                          <span className="font-mono">
                            {isAllUnitsPilotReady
                              ? 'Hazır ✓'
                              : `${3 - missingFleetsFor('Pilot').length}/3`}
                          </span>
                        </button>
                        <button
                          type="button"
                          disabled={!isAllUnitsTechReady}
                          onClick={e => {
                            e.stopPropagation();
                            if (!isAllUnitsTechReady) return;
                            if (onOpenAllUnits) {
                              onOpenAllUnits('Uçuş Teknisyeni');
                            } else {
                              handleSelectDepartment('TÜMÜ');
                              handleSelectPersonnelType('Uçuş Teknisyeni');
                              setStep(3);
                            }
                          }}
                          className={`w-full px-2.5 py-1.5 rounded-lg text-[11px] font-bold flex items-center justify-between border transition-colors ${
                            isAllUnitsTechReady
                              ? 'bg-indigo-600 text-white border-indigo-700 hover:bg-indigo-700 cursor-pointer'
                              : 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed'
                          }`}
                        >
                          <span>Tüm Birimler · Teknisyen</span>
                          <span className="font-mono">
                            {isAllUnitsTechReady
                              ? 'Hazır ✓'
                              : `${3 - missingFleetsFor('Uçuş Teknisyeni').length}/3`}
                          </span>
                        </button>
                        {showBell429Kosul2Notice && (
                          <div className="mt-1 px-2 py-1 rounded bg-amber-100 border border-amber-300 text-amber-950 text-[10.5px] font-bold flex items-center gap-1">
                            <AlertCircle className="w-3 h-3 text-amber-700 shrink-0" />
                            <span>Bell-429 Koşul 2&apos;ye göre hazırlanmıştır</span>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                }

                return (
                  <button
                    key={dept.id}
                    type="button"
                    onClick={() => handleSelectDepartment(dept.id)}
                    className={`text-left p-5 rounded-xl border transition-all flex flex-col justify-between gap-3 ${
                      selected
                        ? 'border-indigo-600 bg-indigo-50/50 ring-2 ring-indigo-600/20'
                        : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/50'
                    }`}
                  >
                    <div className="flex items-start justify-between">
                      <div
                        className={`p-2.5 rounded-lg ${
                          selected ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        <Plane className="w-5 h-5" />
                      </div>
                      {selected && (
                        <span className="text-xs font-semibold text-indigo-700 flex items-center gap-1">
                          <Check className="w-4 h-4" /> Seçildi
                        </span>
                      )}
                    </div>
                    <div>
                      <h3 className="text-lg font-bold text-slate-900">{dept.title}</h3>
                      <p className="text-xs font-medium text-slate-600 mt-0.5">{dept.subtitle}</p>
                      <p className="text-xs text-slate-500 mt-2 leading-relaxed">{dept.description}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100 text-[10.5px] font-semibold">
                      <span
                        className={`px-2 py-0.5 rounded border ${
                          fleetPilotDone
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                            : 'bg-slate-50 text-slate-400 border-slate-200'
                        }`}
                      >
                        Pilot {fleetPilotDone ? '✓' : '○'}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded border ${
                          fleetTechDone
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                            : 'bg-slate-50 text-slate-400 border-slate-200'
                        }`}
                      >
                        Tek. {fleetTechDone ? '✓' : '○'}
                      </span>
                      {fleetBellMode === 'KOSUL_2' && (
                        <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300">
                          Koşul 2
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* STEP 3: CANLI YOKLAMA, ÖRNEK BOŞ ŞABLON İNDİRME VE PERSONEL YÜKLEME */}
        {step === 3 && (
          <div className="space-y-6">
            <div className="border-b border-slate-100 pb-4">
              <div className="text-xs font-medium text-indigo-600 mb-1">
                Adım 0{visibleSteps.findIndex(s => s.id === 3) + 1} / 0{visibleSteps.length} · {isPilotFlow ? 'Tek Ana Havuz (Bell-429 · T-70 · AT-802)' : activeDept} · {activeType}
              </div>
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-xl font-bold text-slate-900">
                  Canlı Yoklama Bağlantısı ve Personel Listesi
                </h2>
                <button
                  type="button"
                  onClick={() => setShowYoklamaInfo(!showYoklamaInfo)}
                  className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                >
                  <span>Yoklama Bilgileri</span>
                  {showYoklamaInfo ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                </button>
              </div>
              {showYoklamaInfo && (
                <p className="text-sm text-slate-500 mt-2 p-3 bg-slate-50 rounded-lg border border-slate-200">
                  Pilot ve Teknisyen yoklama sistemlerinden <code className="font-mono text-slate-700">"Personel"</code> sayfası (C: İsim Soyisim, E: AT-802 / T-70 / Bell-429 ve Görev) canlı çekilir; eklendikçe/çıkarıldıkça otomatik güncellenir.
                </p>
              )}
            </div>

            {/* Download Template Panel */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Download Template Panel */}
              <div className="border border-slate-200 rounded-xl p-5 bg-slate-50/50 flex flex-col justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                    <FileSpreadsheet className="w-4 h-4 text-indigo-600" />
                    1. Örnek Boş Şablonu İndir
                  </div>
                  <p className="text-xs text-slate-600 mt-2 leading-relaxed">
                    İndirilecek şablonda <strong>Sıra No</strong> ve <strong>Personel Adı</strong> sütunları hazır bulunur. Listeyi Excel veya CSV olarak doldurup sağ taraftan yükleyebilirsiniz.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => downloadPersonnelTemplate(activeDept, activeType, 'xlsx')}
                    className="px-4 py-2 bg-white border border-slate-300 hover:border-indigo-400 hover:text-indigo-700 text-slate-800 rounded-lg text-xs font-semibold flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
                  >
                    <Download className="w-4 h-4" />
                    Excel Şablonu İndir (.xlsx)
                  </button>
                  <button
                    type="button"
                    onClick={() => downloadPersonnelTemplate(activeDept, activeType, 'csv')}
                    className="px-4 py-2 bg-white border border-slate-300 hover:border-indigo-400 hover:text-indigo-700 text-slate-700 rounded-lg text-xs font-medium flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
                  >
                    <Download className="w-4 h-4" />
                    CSV İndir (.csv)
                  </button>
                </div>
              </div>

              {/* Upload List Panel */}
              <div className="border border-slate-200 rounded-xl p-5 bg-slate-50/50 flex flex-col justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                    <Upload className="w-4 h-4 text-indigo-600" />
                    2. Dosyadan Yükle veya Örnek Liste Doldur
                  </div>
                  <p className="text-xs text-slate-600 mt-2 leading-relaxed">
                    Hazırladığınız <code className="font-mono text-slate-800">.xlsx</code>,{' '}
                    <code className="font-mono text-slate-800">.xls</code> veya{' '}
                    <code className="font-mono text-slate-800">.csv</code> dosyasını seçin ya da hızlı test için örnek listeyi yükleyin.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    onChange={handleFileUpload}
                    className="hidden"
                    id="personnel-file-upload"
                  />
                  <label
                    htmlFor="personnel-file-upload"
                    className="cursor-pointer px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-semibold flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
                  >
                    <Upload className="w-4 h-4" />
                    Dosya Seç ve Yükle
                  </label>
                  <button
                    type="button"
                    onClick={handleLoadSampleList}
                    className="px-4 py-2 bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0"
                  >
                    Sistem Listesini Yenile
                  </button>
                </div>
              </div>
            </div>

            {uploadError && (
              <div className="flex items-center gap-2 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{uploadError}</span>
              </div>
            )}

            {/* Single Master Pool Editor (Bell-429 -> T-70 -> AT-802) */}
            <MasterPoolEditor
              personnel={personnel}
              setPersonnel={setPersonnel}
              personnelType={activeType}
              activeDept={activeDept}
              onUpdatePersonField={handleUpdatePerson}
              onRemovePerson={handleRemovePerson}
              newPersonName={newPersonName}
              setNewPersonName={setNewPersonName}
              onAddManualPerson={handleAddManualPerson}
              uploadedFileName={uploadedFileName}
            />

            {studentPilotCount > 0 && (
              <div className="p-3.5 rounded-xl bg-sky-50 border border-sky-200 text-xs text-sky-900 flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 text-sky-600 shrink-0 mt-0.5" />
                <div>
                  <span className="font-bold">Karain Eğitim Merkezi ({studentPilotCount} Öğrenci Pilot):</span>{' '}
                  Seçilen Öğrenci Pilotlar için yalnızca <strong>Antalya</strong> görevi yazılır; planlama sezon boyunca{' '}
                  <strong>14 Gün Antalya Görevi → FMI → 14 Gün Antalya Görevi → FMI</strong> döngüsüyle ilerler.
                </div>
              </div>
            )}
          </div>
        )}

        {/* STEP 4: BÖLGE SAYISI VE BÖLGELERİN SEÇİMİ */}
        {step === 4 && (
          <div className="space-y-6">
            <div className="border-b border-slate-100 pb-4">
              <div className="text-xs font-medium text-indigo-600 mb-1">
                Adım 0{visibleSteps.findIndex(s => s.id === 4) + 1} / 0{visibleSteps.length} · {isPilotFlow ? 'Tek Ana Havuz' : activeDept} · {activeType} ({personnel.length} Personel)
              </div>
              <h2 className="text-xl font-bold text-slate-900">Bölge Sayısı ve Görev Bölgeleri Seçimi</h2>
              <p className="text-sm text-slate-500 mt-1">
                Kaç bölgede nöbet/görev yürütüleceğini belirleyin ve aktif üslerin günlük personel ihtiyacını ayarlayın.
              </p>
            </div>

            {/* Quick Region Count Selector */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 bg-slate-50 border border-slate-200 rounded-xl">
              <div>
                <div className="text-xs font-semibold text-slate-800">Aktif Bölge Sayısı</div>
                <div className="text-xs text-slate-500 mt-0.5">
                  Hızlı seçim yapabilir veya aşağıdan tek tek bölge işaretleyebilirsiniz.
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 bg-white p-1 rounded-lg border border-slate-200">
                {regionPool.map((_, idx) => {
                  const num = idx + 1;
                  return (
                    <button
                      key={num}
                      type="button"
                      onClick={() => handleSelectRegionCount(num)}
                      className={`px-3 py-1.5 rounded-md text-xs font-mono font-semibold transition-colors whitespace-nowrap shrink-0 ${
                        locations.length === num
                          ? 'bg-indigo-600 text-white'
                          : 'text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      {num} Bölge
                    </button>
                  );
                })}
              </div>
            </div>

            {!isPilot && (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-xs">
                <span className="text-slate-600">
                  Tecrübe ayrımı yoksa veya karma ekip planlanacaksa{' '}
                  <strong className="text-slate-800">N/F (Bilgi Yok / Karma)</strong> sütununu kullanabilirsiniz.
                </span>
                <button
                  type="button"
                  onClick={handleConvertAllRegionsToMixed}
                  className="px-3 py-1.5 bg-white border border-slate-300 hover:border-indigo-400 hover:text-indigo-700 text-slate-700 rounded-lg font-medium transition-colors whitespace-nowrap shrink-0"
                >
                  Tüm Bölgeleri N/F (Karma) Yap
                </button>
              </div>
            )}

            {/* Regions List */}
            <div className="border border-slate-200 rounded-xl overflow-hidden overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="py-3 px-4 font-semibold w-12 text-center">Seç</th>
                    <th className="py-3 px-4 font-semibold">Bölge Adı</th>
                    {isPilot ? (
                      <th className="py-3 px-4 font-semibold text-center w-40">
                        Günlük Pilot (Kişi)
                      </th>
                    ) : (
                      <>
                        <th className="py-3 px-4 font-semibold text-center w-28">
                          Günlük Tecrübeli
                        </th>
                        {showTechNewColumn && (
                          <th className="py-3 px-4 font-semibold text-center w-28">Günlük Yeni</th>
                        )}
                        <th className="py-3 px-4 font-semibold text-center w-36">
                          N/F (Bilgi Yok / Karma)
                        </th>
                      </>
                    )}
                    <th className="py-3 px-4 font-semibold text-center w-40">
                      Bölge Gün Görev Sayısı
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {regionPool.map(region => {
                    const activeLoc = locations.find(l => l.id === region.id);
                    const isChecked = Boolean(activeLoc);
                    const currentSource = activeLoc || region;
                    const isStandby = isBell429StandbyRegion(region);
                    const regionDutyDays =
                      currentSource.rotationDays ?? (isStandby ? 7 : conditions.rotationDays);

                    return (
                      <tr
                        key={region.id}
                        className={isChecked ? 'bg-white' : 'bg-slate-50/50 text-slate-400'}
                      >
                        <td className="py-3 px-4 text-center">
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => handleToggleRegion(region)}
                            className="w-4 h-4 text-indigo-600 border-slate-300 rounded focus:ring-indigo-500 cursor-pointer"
                          />
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-2 font-semibold text-sm text-slate-800">
                            <MapPin
                              className={`w-4 h-4 shrink-0 ${
                                isChecked
                                  ? isStandby
                                    ? 'text-amber-600'
                                    : 'text-indigo-600'
                                  : 'text-slate-300'
                              }`}
                            />
                            <div>
                              <span className={isChecked ? 'text-slate-900' : 'text-slate-400'}>
                                {region.name}
                              </span>
                              {isStandby && (
                                <span className="ml-2 text-[10px] font-medium px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200">
                                  Bell-429 · 7 Gün Bekleme
                                </span>
                              )}
                            </div>
                          </div>
                        </td>
                        {isPilot ? (
                          <td className="py-3 px-4 text-center">
                            <input
                              type="number"
                              min={0}
                              disabled={!isChecked}
                              value={
                                (currentSource.requiredMixed || 0) > 0
                                  ? currentSource.requiredMixed
                                  : Math.max(
                                      1,
                                      (currentSource.requiredExperienced || 0) +
                                        (currentSource.requiredNew || 0)
                                    )
                              }
                              onChange={e =>
                                handleUpdateLocationSlots(
                                  region.id,
                                  'requiredMixed',
                                  parseInt(e.target.value)
                                )
                              }
                              className="w-16 text-center px-2 py-1.5 border border-slate-300 rounded-md font-mono tabular-nums text-xs disabled:bg-slate-100 disabled:text-slate-400"
                            />
                          </td>
                        ) : (
                          <>
                            <td className="py-3 px-4 text-center">
                              <input
                                type="number"
                                min={0}
                                disabled={!isChecked}
                                value={currentSource.requiredExperienced}
                                onChange={e =>
                                  handleUpdateLocationSlots(
                                    region.id,
                                    'requiredExperienced',
                                    parseInt(e.target.value)
                                  )
                                }
                                className="w-16 text-center px-2 py-1.5 border border-slate-300 rounded-md font-mono tabular-nums text-xs disabled:bg-slate-100 disabled:text-slate-400"
                              />
                            </td>
                            {showTechNewColumn && (
                              <td className="py-3 px-4 text-center">
                                <input
                                  type="number"
                                  min={0}
                                  disabled={!isChecked}
                                  value={currentSource.requiredNew}
                                  onChange={e =>
                                    handleUpdateLocationSlots(
                                      region.id,
                                      'requiredNew',
                                      parseInt(e.target.value)
                                    )
                                  }
                                  className="w-16 text-center px-2 py-1.5 border border-slate-300 rounded-md font-mono tabular-nums text-xs disabled:bg-slate-100 disabled:text-slate-400"
                                />
                              </td>
                            )}
                            <td className="py-3 px-4 text-center">
                              <input
                                type="number"
                                min={0}
                                disabled={!isChecked}
                                value={currentSource.requiredMixed || 0}
                                onChange={e =>
                                  handleUpdateLocationSlots(
                                    region.id,
                                    'requiredMixed',
                                    parseInt(e.target.value)
                                  )
                                }
                                className="w-16 text-center px-2 py-1.5 border border-slate-300 rounded-md font-mono tabular-nums text-xs disabled:bg-slate-100 disabled:text-slate-400"
                              />
                            </td>
                          </>
                        )}
                        <td className="py-3 px-4 text-center">
                          <div className="inline-flex items-center gap-1.5">
                            <input
                              type="number"
                              min={3}
                              max={30}
                              disabled={!isChecked}
                              value={regionDutyDays}
                              onChange={e =>
                                handleUpdateLocationSlots(
                                  region.id,
                                  'rotationDays',
                                  parseInt(e.target.value)
                                )
                              }
                              className="w-16 text-center px-2 py-1.5 border border-slate-300 rounded-md font-mono tabular-nums text-xs disabled:bg-slate-100 disabled:text-slate-400"
                            />
                            <span className="text-[11px] text-slate-400">gün</span>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Add custom region & summary */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-1">
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={customRegionName}
                  onChange={e => setCustomRegionName(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && handleAddCustomRegion()}
                  placeholder="Ek bölge ekle (örn. Bursa)..."
                  className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white outline-none focus:border-indigo-500"
                />
                <button
                  type="button"
                  onClick={handleAddCustomRegion}
                  disabled={!customRegionName.trim()}
                  className="px-3 py-2 bg-slate-900 text-white rounded-lg text-xs font-medium hover:bg-slate-800 disabled:opacity-40 flex items-center gap-1 whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" /> Bölge Ekle
                </button>
              </div>
              <div className="text-xs text-slate-600 font-mono tabular-nums">
                Seçili: <strong className="text-slate-900">{locations.length} Bölge</strong> · Günlük İhtiyaç:{' '}
                {isPilot ? (
                  <strong className="text-indigo-700">{totalDailyMixed} Pilot</strong>
                ) : (
                  <strong className="text-indigo-700">
                    {totalDailyExp} Tecrübeli
                    {showTechNewColumn ? ` + ${totalDailyNew} Yeni` : ''}
                    {totalDailyMixed > 0 ? ` + ${totalDailyMixed} N/F (Karma)` : ''}
                  </strong>
                )}
              </div>
            </div>
          </div>
        )}

        {/* STEP 5: KOŞULLAR, KATSAYILAR VE SEZON TARİHLERİ */}
        {step === 5 && (
          <div className="space-y-6">
            <div className="border-b border-slate-100 pb-4">
              <div className="text-xs font-medium text-indigo-600 mb-1">
                Adım 0{visibleSteps.findIndex(s => s.id === 5) + 1} / 0{visibleSteps.length} · {isPilotFlow ? 'Tek Ana Havuz' : activeDept} · {activeType} · {locations.length} Bölge
              </div>
              <h2 className="text-xl font-bold text-slate-900">
                Koşullar, Katsayılar ve Sezon Tarihleri
              </h2>
              <p className="text-sm text-slate-500 mt-1">
                Yüklenen listedeki her personelin görevini, Görev ve Ankara katsayılarını, sezon tarihlerini ve geçmiş program kurallarını belirleyin.
              </p>
            </div>

            {/* Date Range & Live Calculation Metrics */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div className="lg:col-span-5 grid grid-cols-2 gap-3 p-4 bg-slate-50 border border-slate-200 rounded-xl">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                    Sezon Başlangıcı
                  </label>
                  <input
                    type="date"
                    value={conditions.startDate}
                    onChange={e =>
                      setConditions(prev => ({ ...prev, startDate: e.target.value }))
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs font-mono bg-white focus:ring-2 focus:ring-indigo-500 outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                    Sezon Bitişi
                  </label>
                  <input
                    type="date"
                    value={conditions.endDate}
                    min={conditions.startDate}
                    onChange={e =>
                      setConditions(prev => ({ ...prev, endDate: e.target.value }))
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs font-mono bg-white focus:ring-2 focus:ring-indigo-500 outline-none"
                  />
                </div>
              </div>

              <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="p-3.5 bg-white border border-slate-200 rounded-xl">
                  <div className="text-xs text-slate-500">Sezon Süresi</div>
                  <div className="text-lg font-bold text-slate-900 font-mono tabular-nums mt-1">
                    {targetStats.totalSeasonDays} Gün
                  </div>
                </div>
                <div className="p-3.5 bg-white border border-slate-200 rounded-xl">
                  <div className="text-xs text-slate-500">Günlük İhtiyaç</div>
                  <div className="text-lg font-bold text-slate-900 font-mono tabular-nums mt-1">
                    {targetStats.dailyTotalSlots} Kişi
                  </div>
                </div>
                <div className="p-3.5 bg-indigo-50/60 border border-indigo-200 rounded-xl">
                  <div className="text-xs text-indigo-700 font-medium">1.0 Baz Hedef</div>
                  <div className="text-lg font-bold text-indigo-900 font-mono tabular-nums mt-1">
                    ~{Math.round(targetStats.baseDutyDays)} Gün
                  </div>
                </div>
              </div>
            </div>

            {/* Historical Program Rules & Sub-Conditions */}
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                  <SlidersHorizontal className="w-4 h-4 text-indigo-600" />
                  Alt Koşullar: Görev Başlangıcı, FMI ve Dağılım Kuralları
                </div>
                <span className="text-[11px] font-medium text-slate-500">
                  Kapalı devre mantıksal dağıtım motoru
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Görev Günü Hangi Gün Başlar
                  </label>
                  <select
                    value={conditions.dutyStartDayOfWeek ?? 1}
                    onChange={e =>
                      setConditions(prev => ({
                        ...prev,
                        dutyStartDayOfWeek: Number(e.target.value),
                      }))
                    }
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-lg text-xs font-medium text-slate-800 bg-white focus:border-indigo-500 outline-none"
                  >
                    {WEEKDAY_OPTIONS.map(opt => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Standart Görev Süresi (Gün)
                  </label>
                  <input
                    type="number"
                    min={3}
                    max={30}
                    value={conditions.rotationDays}
                    onChange={e =>
                      setConditions(prev => ({
                        ...prev,
                        rotationDays: Math.max(3, parseInt(e.target.value) || 14),
                      }))
                    }
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-lg text-xs font-mono tabular-nums bg-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Görev Bitişi FMI Süresi (Gün)
                  </label>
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
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-lg text-xs font-mono tabular-nums bg-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    FMI Dönüşü En Az Ankara (Gün)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={14}
                    disabled={!conditions.requireAnkaraAfterFmi}
                    value={conditions.minAnkaraDaysAfterFmi ?? 1}
                    onChange={e =>
                      setConditions(prev => ({
                        ...prev,
                        minAnkaraDaysAfterFmi: Math.max(1, parseInt(e.target.value) || 1),
                      }))
                    }
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-lg text-xs font-mono tabular-nums bg-white disabled:bg-slate-100 disabled:text-slate-400"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-slate-200">
                <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer p-2.5 rounded-lg bg-white border border-slate-200">
                  <input
                    type="checkbox"
                    checked={Boolean(conditions.requireAnkaraAfterFmi)}
                    onChange={e =>
                      setConditions(prev => ({
                        ...prev,
                        requireAnkaraAfterFmi: e.target.checked,
                      }))
                    }
                    className="mt-0.5 w-4 h-4 text-indigo-600 rounded border-slate-300"
                  />
                  <span>
                    <strong className="block text-slate-900">
                      Her FMI Dönüşü Ankara Mesai Zorunlu
                    </strong>
                    FMI dinlenmesi biten personel, en az seçilen gün kadar Ankara mesaisi yaptıktan sonra yeni dış göreve gönderilir.
                  </span>
                </label>

                <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer p-2.5 rounded-lg bg-white border border-slate-200">
                  <input
                    type="checkbox"
                    checked={conditions.equalizeStandardPersonnel !== false}
                    onChange={e =>
                      setConditions(prev => ({
                        ...prev,
                        equalizeStandardPersonnel: e.target.checked,
                      }))
                    }
                    className="mt-0.5 w-4 h-4 text-indigo-600 rounded border-slate-300"
                  />
                  <span>
                    <strong className="block text-slate-900">
                      1.0 / 1.0 Eşit Görev Dağılımı (Zorunlu)
                    </strong>
                    Katsayıları değişmeyen (1.0 / 1.0) ve ikincil sorumluluğu bulunmayan personel arasında görev günleri eşit dağıtılır.
                  </span>
                </label>

                <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer p-2.5 rounded-lg bg-white border border-slate-200">
                  <input
                    type="checkbox"
                    checked={conditions.staggeredStart}
                    onChange={e =>
                      setConditions(prev => ({ ...prev, staggeredStart: e.target.checked }))
                    }
                    className="mt-0.5 w-4 h-4 text-indigo-600 rounded border-slate-300"
                  />
                  <span>
                    <strong className="block text-slate-900">Bindirmeli Rotasyon</strong>
                    İlk grupta ekipler kademeli devir yapacak şekilde yarı süreli başlangıç uygular.
                  </span>
                </label>

                <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer p-2.5 rounded-lg bg-white border border-slate-200">
                  <input
                    type="checkbox"
                    checked={conditions.protectSpecialRolesOnFirstShift}
                    onChange={e =>
                      setConditions(prev => ({
                        ...prev,
                        protectSpecialRolesOnFirstShift: e.target.checked,
                      }))
                    }
                    className="mt-0.5 w-4 h-4 text-indigo-600 rounded border-slate-300"
                  />
                  <span>
                    <strong className="block text-slate-900">İlk Grup Yönetici Koruması</strong>
                    Katsayısı &lt; 1.0 olanlar ilk başlangıçta sahaya çıkmaz.
                  </span>
                </label>

                <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer p-2.5 rounded-lg bg-white border border-slate-200">
                  <input
                    type="checkbox"
                    checked={conditions.requireSecondaryRoleAnkaraPresence !== false}
                    onChange={e =>
                      setConditions(prev => ({
                        ...prev,
                        requireSecondaryRoleAnkaraPresence: e.target.checked,
                      }))
                    }
                    className="mt-0.5 w-4 h-4 text-indigo-600 rounded border-slate-300"
                  />
                  <span>
                    <strong className="block text-slate-900">
                      İkincil Görevlilerde En Az 1 Kişi Ankara Mesai Şartı
                    </strong>
                    Düz pilot / teknisyen dışındaki rollerde (Başpilot, Müdür, Harekat, Kalite, Daire Bşk. Yrd., Tip Şefi vb.) her gün en az 1 kişi Ankara mesaide bırakılır.
                  </span>
                </label>

                {!isPilot && (
                  <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer p-2.5 rounded-lg bg-white border border-slate-200">
                    <input
                      type="checkbox"
                      checked={conditions.requireTechMaintenanceAnkaraRotation !== false}
                      onChange={e =>
                        setConditions(prev => ({
                          ...prev,
                          requireTechMaintenanceAnkaraRotation: e.target.checked,
                        }))
                      }
                      className="mt-0.5 w-4 h-4 text-indigo-600 rounded border-slate-300"
                    />
                    <span>
                      <strong className="block text-slate-900">
                        Bakım Yönetimi / Yer Destek / Takımhane Devir Daim Şartı
                      </strong>
                      Bu görevlerden birden fazla kişi seçilirse en az 1 kişi Ankara&apos;da kalacak şekilde kendi aralarında devir daim yapar.
                    </span>
                  </label>
                )}

                {!isPilot && (activeDept === 'Bell-429' || activeDept === 'TÜMÜ') && (
                  <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer p-2.5 rounded-lg bg-white border border-cyan-200">
                    <input
                      type="checkbox"
                      checked={conditions.bell429TechSupport4DayFmi !== false}
                      onChange={e =>
                        setConditions(prev => ({
                          ...prev,
                          bell429TechSupport4DayFmi: e.target.checked,
                        }))
                      }
                      className="mt-0.5 w-4 h-4 text-cyan-600 rounded border-slate-300"
                    />
                    <span>
                      <strong className="block text-slate-900">
                        Teknisyen Bell-429 5 Gün Destekleme Sonrası 4 Gün FMI + Pazartesi Mesai
                      </strong>
                      İzmir ve Antalya 5 günlük destekleme görev yerinden hemen sonra FMI başlatana 4 gün FMI izni verilir ve Pazartesi mesaiye katılır.
                    </span>
                  </label>
                )}

                <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer p-2.5 rounded-lg bg-white border border-indigo-200">
                  <input
                    type="checkbox"
                    checked={conditions.enforceAmirlikAnkaraNorm !== false}
                    onChange={e =>
                      setConditions(prev => ({ ...prev, enforceAmirlikAnkaraNorm: e.target.checked }))
                    }
                    className="mt-0.5 w-4 h-4 text-indigo-600 rounded border-slate-300"
                  />
                  <span>
                    <strong className="block text-slate-900">
                      Birim Amirlikleri Ankara Bulundurma Normu
                    </strong>
                    Harekat, Personel, Kalite ve Ekip Planlama amirliklerinin her birinde Ankara’da her gün en az 1 kişi (Bekleme veya Mesai) bulundurulur.
                  </span>
                </label>

                <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer p-2.5 rounded-lg bg-white border border-rose-200">
                  <input
                    type="checkbox"
                    checked={conditions.enforceDbyNoOverlap !== false}
                    onChange={e =>
                      setConditions(prev => ({ ...prev, enforceDbyNoOverlap: e.target.checked }))
                    }
                    className="mt-0.5 w-4 h-4 text-rose-600 rounded border-slate-300"
                  />
                  <span>
                    <strong className="block text-slate-900">
                      Daire Başkan Yardımcıları Çakışma Engeli (0.5 Katsayı)
                    </strong>
                    DBY olarak işaretlenen personel 0.5 görev katsayısıyla planlanır ve iki DBY aynı günlerde görevde olmaz.
                  </span>
                </label>

                <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer p-2.5 rounded-lg bg-white border border-amber-200">
                  <input
                    type="checkbox"
                    checked={conditions.enforceTasra28DayStandby !== false}
                    onChange={e =>
                      setConditions(prev => ({ ...prev, enforceTasra28DayStandby: e.target.checked }))
                    }
                    className="mt-0.5 w-4 h-4 text-amber-600 rounded border-slate-300"
                  />
                  <span>
                    <strong className="block text-slate-900">
                      Taşra Ekipleri 28 Gün Ankara Bekleme Kuralı
                    </strong>
                    Taşra personeli 6 ayda toplam 28G Ankara Bekleme (en fazla 7G blok, ardışık olmayan) yapacak şekilde dağıtılır.
                  </span>
                </label>

                <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer p-2.5 rounded-lg bg-white border border-emerald-200">
                  <input
                    type="checkbox"
                    checked={conditions.autoDetectLeaveWeeks !== false}
                    onChange={e =>
                      setConditions(prev => ({ ...prev, autoDetectLeaveWeeks: e.target.checked }))
                    }
                    className="mt-0.5 w-4 h-4 text-emerald-600 rounded border-slate-300"
                  />
                  <span>
                    <strong className="block text-slate-900">
                      Planlama Sonrası Otomatik İzin Varsayımı
                    </strong>
                    Bir haftada ardışık 4 günden az (1–3 gün) Ankara mesaisi olan haftalar otomatik olarak “İzin Varsayılan Hafta” etiketlenir.
                  </span>
                </label>
              </div>

              <div className="pt-2 border-t border-slate-200 flex items-center justify-between">
                <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={conditions.includePreviousDutyBalance}
                    onChange={e =>
                      setConditions(prev => ({
                        ...prev,
                        includePreviousDutyBalance: e.target.checked,
                      }))
                    }
                    className="w-4 h-4 text-indigo-600 rounded border-slate-300"
                  />
                  <span>
                    Geçmiş program / önceki dönem görev günlerini dengeleme hesabına dahil et
                  </span>
                </label>
              </div>
            </div>

            {/* Bell-429 Görev Koşulu Seçimi (Koşul 1 / Koşul 2) */}
            {(activeDept === 'Bell-429' || activeDept === 'TÜMÜ') && (
              <div className="p-4 bg-white border border-indigo-200 rounded-xl space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-bold text-slate-900">
                      Bell-429 {activeType} Görev Koşulu Seçimi (Koşul 1 / Koşul 2)
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {isPilot
                        ? 'Bölge yerleşik pilotlarının (Muğla-Ula, İzmir, Antalya) bindirmeli açılış ve devir düzenini seçin.'
                        : 'Bölge yerleşik teknisyenlerinin (Antalya: Dursun Şimşek, İzmir: Ümit Naillioğlu) görev ve 5 günlük destekleme düzenini seçin.'}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {(
                    [
                      {
                        mode: 'KOSUL_1' as Bell429PilotConditionMode,
                        title: 'Koşul 1 — Mevcut Standart Dağılım',
                        desc: `Tüm Bell-429 ${isPilot ? 'pilotları' : 'teknisyenleri'} standart Ankara merkezli rotasyon ve eşit/katsayılı dağılım kuralları ile planlanır.`,
                      },
                      {
                        mode: 'KOSUL_2' as Bell429PilotConditionMode,
                        title: isPilot
                          ? 'Koşul 2 — Bölge Yerleşik Pilot Bindirme Devri'
                          : 'Koşul 2 — Bölge Yerleşik Teknisyen + 14 Gün Görev Değişimi',
                        desc: isPilot
                          ? 'Muğla-Ula (Hakan Kozlu, Bilge Erdoğan), İzmir (Gürhan Aydın, Serhat İvecan) ve Antalya (Yücel Kıvrak, Adem Bilgin) pilotları bindirmeli açılır: 1. pilot 1 hafta, 2. pilot 2 hafta görev yapar; sonrasında birbirlerinden teslim alarak iki pilottan en az biri her gün taşrada kalır, görev bitiminde FMI → Salı/Çarşamba Ankara Mesai → Perşembe başlayan 7 gün Ankara Bekleme yapılır.'
                          : 'Dursun Şimşek (Antalya) ve Ümit Naillioğlu (İzmir) görev sonrası FMI → Salı/Çarşamba Ankara Mesai → Perşembe başlayan 1 hafta Ankara Bekleme yapar; o 2 haftalık süreçte Ankara’dan giden Bell-429 teknisyeni tam 14 günlük normal görev yaparak haftalık düzeni bozmaz.',
                      },
                    ]
                  ).map(opt => {
                    const currentMode = conditions.bell429PilotConditionMode || 'KOSUL_1';
                    const selected = currentMode === opt.mode;
                    return (
                      <label
                        key={opt.mode}
                        className={`flex items-start gap-2.5 p-3 rounded-lg border cursor-pointer transition-colors text-xs ${
                          selected
                            ? 'bg-indigo-50/70 border-indigo-400 text-slate-900'
                            : 'bg-slate-50/60 border-slate-200 text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        <input
                          type="radio"
                          name="bell429PilotConditionMode"
                          checked={selected}
                          onChange={() =>
                            setConditions(prev => ({
                              ...prev,
                              bell429PilotConditionMode: opt.mode,
                            }))
                          }
                          className="mt-0.5 w-4 h-4 text-indigo-600 border-slate-300"
                        />
                        <span>
                          <strong className="block text-slate-900 mb-0.5">{opt.title}</strong>
                          <span className="leading-relaxed">{opt.desc}</span>
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Bell-429 Özel Koşul: Ankara 1 & 2 Bekleme Ekibi Seçimi */}
            {(activeDept === 'Bell-429' || activeDept === 'TÜMÜ') && (
              <div className="p-4 bg-white border border-amber-200 rounded-xl space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-bold text-slate-900">
                      Bell-429 Özel Koşul: Ankara 1 &amp; Ankara 2 Bekleme Ekibi ({activeType})
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Dış görev ve FMI planı tamamlandıktan sonra Ankara&apos;da müsait olan personelden (öncelikle ikincil görevli / Ankara mesaisi fazla ve FMI&apos;den yeni dönenlerden) 7 günlük Ankara 1 / Ankara 2 Bekleme atanır (Pilot: günlük 2 kişi, Teknisyen: günlük 1 kişi).
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        setConditions(prev => ({
                          ...prev,
                          bell429StandbyPersonnelIds: personnel.map(p => p.id),
                        }))
                      }
                      className="px-2.5 py-1 text-[11px] font-medium bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-md transition-colors"
                    >
                      Tümünü Seç
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setConditions(prev => ({
                          ...prev,
                          bell429StandbyPersonnelIds: personnel
                            .filter(p => Math.abs((p.workloadFactor || 0) - 1) < 0.01)
                            .map(p => p.id),
                        }))
                      }
                      className="px-2.5 py-1 text-[11px] font-medium bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-md transition-colors"
                    >
                      Sadece 1.0 / 1.0
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setConditions(prev => ({
                          ...prev,
                          bell429StandbyPersonnelIds: [],
                        }))
                      }
                      className="px-2.5 py-1 text-[11px] font-medium bg-white border border-slate-200 hover:bg-slate-50 text-slate-600 rounded-md transition-colors"
                    >
                      Temizle
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-44 overflow-y-auto p-1">
                  {[...personnel]
                    .sort((a, b) => a.orderNo - b.orderNo)
                    .map(p => {
                      const selectedIds = conditions.bell429StandbyPersonnelIds || [];
                      const isSelected = selectedIds.includes(p.id);
                      return (
                        <label
                          key={p.id}
                          className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg border text-xs cursor-pointer transition-colors ${
                            isSelected
                              ? 'bg-amber-50 border-amber-300 text-slate-900 font-medium'
                              : 'bg-slate-50/70 border-slate-200 text-slate-600 hover:bg-slate-100/70'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={e => {
                              const checked = e.target.checked;
                              setConditions(prev => {
                                const current = prev.bell429StandbyPersonnelIds || [];
                                const next = checked
                                  ? Array.from(new Set([...current, p.id]))
                                  : current.filter(id => id !== p.id);
                                return { ...prev, bell429StandbyPersonnelIds: next };
                              });
                            }}
                            className="w-3.5 h-3.5 text-amber-600 rounded border-slate-300 shrink-0"
                          />
                          <span className="truncate">{p.name}</span>
                          <span className="ml-auto text-[10px] text-slate-400 shrink-0">
                            {p.role}
                          </span>
                        </label>
                      );
                    })}
                </div>
              </div>
            )}

            {/* Sabit Görev Atamaları (Tarih ve Yer Belirleme) */}
            <div className="p-4 bg-white border border-sky-200 rounded-xl space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                    <Pin className="w-3.5 h-3.5 text-sky-600" />
                    Sabit Görev Atamaları (Tarih ve Yer Belirleme)
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Seçtiğiniz personeli belirttiğiniz tarih ve bölgede sabitler; otomatik dağıtım bu günleri değiştirmez ve aynı kontenjana ekstra kişi atamaz.
                  </p>
                </div>
                <span className="text-[11px] font-mono tabular-nums font-semibold text-sky-700 bg-sky-50 px-2 py-0.5 rounded border border-sky-200">
                  {(conditions.fixedAssignments || []).length} kayıt
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
                <select
                  value={fixedPersonId}
                  onChange={e => setFixedPersonId(e.target.value)}
                  className="px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs bg-white outline-none focus:border-sky-500"
                >
                  <option value="">Personel seç...</option>
                  {[...personnel]
                    .sort((a, b) => a.orderNo - b.orderNo)
                    .map(p => (
                      <option key={p.id} value={p.id}>
                        #{p.orderNo} {p.name}
                      </option>
                    ))}
                </select>
                <select
                  value={fixedLocationId}
                  onChange={e => setFixedLocationId(e.target.value)}
                  className="px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs bg-white outline-none focus:border-sky-500"
                >
                  <option value="">Görev yeri seç...</option>
                  {locations.map(l => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </select>
                <input
                  type="date"
                  value={fixedStartDate}
                  min={conditions.startDate}
                  max={conditions.endDate}
                  onChange={e => {
                    setFixedStartDate(e.target.value);
                    if (fixedEndDate < e.target.value) setFixedEndDate(e.target.value);
                  }}
                  className="px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs font-mono outline-none focus:border-sky-500"
                />
                <input
                  type="date"
                  value={fixedEndDate}
                  min={fixedStartDate || conditions.startDate}
                  max={conditions.endDate}
                  onChange={e => setFixedEndDate(e.target.value)}
                  className="px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs font-mono outline-none focus:border-sky-500"
                />
                <button
                  type="button"
                  onClick={handleAddFixedAssignment}
                  className="px-3 py-1.5 bg-sky-600 hover:bg-sky-700 text-white rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" /> Sabitle
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <label className="flex items-center gap-2 text-slate-600 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={fixedIncludeFmi}
                    onChange={e => setFixedIncludeFmi(e.target.checked)}
                    className="w-3.5 h-3.5 text-sky-600 rounded border-slate-300"
                  />
                  <span>Görev bitiminde FMI dinlenme ekle</span>
                </label>
                <input
                  type="text"
                  placeholder="İsteğe bağlı not..."
                  value={fixedNote}
                  onChange={e => setFixedNote(e.target.value)}
                  className="px-2.5 py-1 border border-slate-200 rounded-lg text-xs bg-slate-50 focus:bg-white outline-none focus:border-sky-500 w-full sm:w-56"
                />
              </div>

              {fixedRuleError && (
                <p className="text-xs text-red-600 flex items-center gap-1">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" /> {fixedRuleError}
                </p>
              )}

              {(conditions.fixedAssignments || []).length > 0 && (
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg overflow-hidden">
                  {(conditions.fixedAssignments || []).map(rule => {
                    const person = personnel.find(p => p.id === rule.personnelId);
                    const loc = locations.find(l => l.id === rule.locationId);
                    return (
                      <div
                        key={rule.id}
                        className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 bg-sky-50/40 text-xs"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-slate-900">
                            {person?.name || 'Bilinmeyen Personel'}
                          </span>
                          <span className="px-2 py-0.5 bg-white border border-sky-200 rounded text-sky-800 font-medium">
                            {loc?.name || rule.locationId}
                          </span>
                          <span className="font-mono tabular-nums text-slate-600">
                            {rule.startDate} → {rule.endDate}
                          </span>
                          <span className="text-[11px] text-slate-500">
                            {rule.includeFmiAfter !== false ? 'FMI dahil' : 'FMI yok'}
                          </span>
                          {rule.note && (
                            <span className="text-[11px] italic text-slate-500">({rule.note})</span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRemoveFixedAssignment(rule.id)}
                          className="p-1 text-slate-400 hover:text-red-600 transition-colors"
                          title="Sabit atamayı sil"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* İki Kişiden Biri Ankara'da Olsun (Çift Takibi) */}
            <div className="p-4 bg-white border border-emerald-200 rounded-xl space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                    İki Kişiden Biri Ankara&apos;da Olsun (Çift Takibi)
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Eklediğiniz her ikili için her gün en az bir kişinin Ankara mesaide kalması zorunlu tutulur ve çizelge altında günlük takip edilir.
                  </p>
                </div>
                <span className="text-[11px] font-mono tabular-nums font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                  {(conditions.ankaraPairRules || []).length} çift
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                <select
                  value={pairPersonAId}
                  onChange={e => setPairPersonAId(e.target.value)}
                  className="px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs bg-white outline-none focus:border-emerald-500"
                >
                  <option value="">1. Personel...</option>
                  {[...personnel]
                    .sort((a, b) => a.orderNo - b.orderNo)
                    .map(p => (
                      <option key={p.id} value={p.id}>
                        #{p.orderNo} {p.name}
                      </option>
                    ))}
                </select>
                <select
                  value={pairPersonBId}
                  onChange={e => setPairPersonBId(e.target.value)}
                  className="px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs bg-white outline-none focus:border-emerald-500"
                >
                  <option value="">2. Personel...</option>
                  {[...personnel]
                    .sort((a, b) => a.orderNo - b.orderNo)
                    .map(p => (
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
                  className="px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs bg-white outline-none focus:border-emerald-500"
                />
                <button
                  type="button"
                  onClick={handleAddAnkaraPair}
                  className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" /> Çift Ekle
                </button>
              </div>

              {pairRuleError && (
                <p className="text-xs text-red-600 flex items-center gap-1">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" /> {pairRuleError}
                </p>
              )}

              {(conditions.ankaraPairRules || []).length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {(conditions.ankaraPairRules || []).map(rule => {
                    const pA = personnel.find(p => p.id === rule.personAId);
                    const pB = personnel.find(p => p.id === rule.personBId);
                    return (
                      <div
                        key={rule.id}
                        className="inline-flex items-center gap-2 px-3 py-1.5 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-900"
                      >
                        <span className="font-semibold">
                          {pA?.name || '?'} / {pB?.name || '?'}
                        </span>
                        {rule.label && (
                          <span className="text-[11px] text-emerald-700">({rule.label})</span>
                        )}
                        <button
                          type="button"
                          onClick={() => handleRemoveAnkaraPair(rule.id)}
                          className="text-emerald-600 hover:text-red-600 transition-colors"
                          title="Çifti kaldır"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Personnel Coefficients Table */}
            <div className="border border-slate-200 rounded-xl overflow-hidden">
              {!isPilot && (
                <div className="bg-slate-50 px-4 py-2.5 border-b border-slate-200 flex items-center justify-between text-xs">
                  <span className="text-slate-600">
                    Tecrübe bilgisi girilmeyecekse personeli <strong className="text-slate-800">N/F (Bilgi Yok / Karma)</strong> olarak seçebilirsiniz.
                  </span>
                  <button
                    type="button"
                    onClick={handleSetAllPersonnelNF}
                    className="px-3 py-1 bg-white border border-slate-300 hover:border-indigo-400 hover:text-indigo-700 text-slate-700 rounded-md font-medium transition-colors whitespace-nowrap shrink-0"
                  >
                    Tümünü N/F (Karma) Yap
                  </button>
                </div>
              )}
              <div className="overflow-x-auto max-h-[380px]">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-slate-50 text-slate-600 sticky top-0 z-10 border-b border-slate-200">
                    <tr>
                      <th className="py-2.5 px-3 font-semibold w-16">Sıra</th>
                      <th className="py-2.5 px-3 font-semibold min-w-[160px]">Personel Adı</th>
                      <th className="py-2.5 px-3 font-semibold min-w-[190px]">Görevi</th>
                      {!isPilot && (
                        <th className="py-2.5 px-3 font-semibold w-36">Tecrübe</th>
                      )}
                      <th className="py-2.5 px-3 font-semibold text-center w-28">Görev K.</th>
                      <th className="py-2.5 px-3 font-semibold text-center w-32">Ankara / İdari K.</th>
                      {conditions.includePreviousDutyBalance && (
                        <th className="py-2.5 px-3 font-semibold text-center w-28">Geçmiş Gün</th>
                      )}
                      <th className="py-2.5 px-3 font-semibold text-right w-28">Hedef Görev</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {[...personnel]
                      .sort((a, b) => a.orderNo - b.orderNo)
                      .map(p => (
                        <tr key={p.id} className="hover:bg-slate-50/70">
                          <td className="py-2 px-3 font-mono tabular-nums text-slate-500">
                            {p.orderNo}
                          </td>
                          <td className="py-2 px-3">
                            <input
                              type="text"
                              value={p.name}
                              onChange={e => handleUpdatePerson(p.id, 'name', e.target.value)}
                              className="w-full px-2 py-1 border border-transparent hover:border-slate-200 focus:border-indigo-500 rounded font-semibold text-slate-800 bg-transparent focus:bg-white outline-none"
                            />
                          </td>
                          <td className="py-2 px-3">
                            <select
                              value={p.role}
                              onChange={e => handleUpdatePerson(p.id, 'role', e.target.value)}
                              className={`w-full px-2 py-1.5 border border-slate-200 rounded-md text-xs font-medium bg-white outline-none focus:border-indigo-500 ${
                                ROLE_COLORS[p.role]
                                  ? ROLE_COLORS[p.role].split(' ').find(c => c.startsWith('text-')) ||
                                    'text-slate-700'
                                  : 'text-slate-700'
                              }`}
                            >
                              {Object.keys(roleDefinitions).map(role => (
                                <option key={role} value={role}>
                                  {role}
                                </option>
                              ))}
                            </select>
                          </td>
                          {!isPilot && (
                            <td className="py-2 px-3">
                              <select
                                value={p.experience}
                                onChange={e =>
                                  handleUpdatePerson(
                                    p.id,
                                    'experience',
                                    e.target.value as ExperienceLevel
                                  )
                                }
                                className="w-full px-2 py-1.5 border border-slate-200 rounded-md text-xs bg-white text-slate-700 outline-none focus:border-indigo-500"
                              >
                                <option value="Tecrübeli">Tecrübeli</option>
                                <option value="Yeni">Yeni</option>
                                <option value="N/F">N/F (Bilgi Yok)</option>
                              </select>
                            </td>
                          )}
                          <td className="py-2 px-3 text-center">
                            <input
                              type="number"
                              min={0}
                              max={2.0}
                              step={0.1}
                              value={p.workloadFactor}
                              onChange={e =>
                                handleUpdatePerson(
                                  p.id,
                                  'workloadFactor',
                                  e.target.value === '' ? 0 : parseFloat(e.target.value)
                                )
                              }
                              className="w-16 text-center px-2 py-1 border border-slate-300 rounded-md font-mono tabular-nums text-xs bg-white focus:border-indigo-500 outline-none"
                            />
                          </td>
                          <td className="py-2 px-3 text-center">
                            <input
                              type="number"
                              min={0}
                              max={2.0}
                              step={0.1}
                              value={p.ankaraFactor}
                              onChange={e =>
                                handleUpdatePerson(
                                  p.id,
                                  'ankaraFactor',
                                  e.target.value === '' ? 0 : parseFloat(e.target.value)
                                )
                              }
                              className="w-16 text-center px-2 py-1 border border-slate-300 rounded-md font-mono tabular-nums text-xs bg-white focus:border-indigo-500 outline-none"
                            />
                          </td>
                          {conditions.includePreviousDutyBalance && (
                            <td className="py-2 px-3 text-center">
                              <input
                                type="number"
                                min={0}
                                value={p.previousDutyDays || 0}
                                onChange={e =>
                                  handleUpdatePerson(
                                    p.id,
                                    'previousDutyDays',
                                    Math.max(0, parseInt(e.target.value) || 0)
                                  )
                                }
                                className="w-16 text-center px-2 py-1 border border-slate-300 rounded-md font-mono tabular-nums text-xs bg-white focus:border-indigo-500 outline-none"
                              />
                            </td>
                          )}
                          <td className="py-2 px-3 text-right">
                            <div className="flex items-center justify-end gap-1">
                              <input
                                type="number"
                                min={0}
                                step={1}
                                value={
                                  typeof p.targetDutyDays === 'number' ? p.targetDutyDays : ''
                                }
                                placeholder={`~${targetStats.targetsByPersonId[p.id] ?? 0}`}
                                title="Boş bırakılırsa katsayıya göre otomatik hesaplanır. Manuel gün yazarak hedefi kilitleyebilirsiniz."
                                onChange={e =>
                                  handleUpdatePerson(
                                    p.id,
                                    'targetDutyDays',
                                    e.target.value === '' ? undefined : e.target.value
                                  )
                                }
                                className={`w-16 text-right px-2 py-1 border rounded-md font-mono tabular-nums text-xs font-semibold outline-none ${
                                  typeof p.targetDutyDays === 'number'
                                    ? 'bg-indigo-50 border-indigo-400 text-indigo-800'
                                    : 'bg-white border-slate-200 text-indigo-700 placeholder:text-indigo-600/70'
                                }`}
                              />
                              <span className="text-[11px] text-slate-500">gün</span>
                              {typeof p.targetDutyDays === 'number' && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleUpdatePerson(p.id, 'targetDutyDays', undefined)
                                  }
                                  className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-600"
                                  title="Otomatik katsayı hesabına dön"
                                >
                                  Oto
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* Generation Progress Indicator */}
        {step === 5 && isGenerating && (
          <div className="p-4 bg-indigo-50/70 border border-indigo-200 rounded-xl space-y-2.5">
            <div className="flex items-center justify-between gap-4 text-xs">
              <span className="font-semibold text-slate-800 truncate">
                {generationProgress?.stage || 'Planlama hesaplanıyor...'}
              </span>
              <div className="flex items-center gap-3 shrink-0 font-mono tabular-nums">
                <span className="text-slate-600">
                  Geçen süre:{' '}
                  {(() => {
                    const sec = generationProgress?.elapsedSeconds ?? 0;
                    if (sec < 60) return `${sec} sn`;
                    return `${Math.floor(sec / 60)} dk ${String(sec % 60).padStart(2, '0')} sn`;
                  })()}
                </span>
                <span className="font-bold text-indigo-700">
                  %{generationProgress?.percent ?? 0}
                </span>
              </div>
            </div>
            <div className="w-full h-2 bg-indigo-100 rounded-full overflow-hidden">
              <div
                className="h-full bg-indigo-600 rounded-full transition-all duration-300 ease-out"
                style={{ width: `${Math.max(4, Math.min(100, generationProgress?.percent ?? 0))}%` }}
              />
            </div>
          </div>
        )}

        {/* Footer Navigation Controls */}
        <div className="pt-4 border-t border-slate-200 flex items-center justify-between">
          <button
            type="button"
            onClick={handleBack}
            disabled={step === 1 || isGenerating}
            className="px-4 py-2 border border-slate-300 rounded-lg text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
            Geri
          </button>

          {step < 5 ? (
            <button
              type="button"
              onClick={handleNext}
              disabled={!canProceedFromStep(step)}
              className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-semibold disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
            >
              Devam Et
              <ArrowRight className="w-4 h-4" />
            </button>
          ) : (
            <button
              type="button"
              onClick={handleFinish}
              disabled={isGenerating || !canProceedFromStep(5)}
              className="px-6 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-semibold disabled:opacity-50 flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 font-mono tabular-nums"
            >
              {isGenerating ? (
                <>
                  <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  Planlama Hesaplanıyor... %{generationProgress?.percent ?? 0}
                </>
              ) : (
                <>
                  <Play className="w-4 h-4" />
                  Rotasyonu Oluştur
                </>
              )}
            </button>
          )}
        </div>
      </div>

      <StudentPilotInfoModal
        personName={studentPilotModalPerson}
        onClose={() => setStudentPilotModalPerson(null)}
      />
    </div>
  );
};

export default SetupWizard;
