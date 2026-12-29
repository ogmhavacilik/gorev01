import * as XLSX from 'xlsx';
import {
  AmirlikType,
  DepartmentType,
  ExperienceLevel,
  FleetDepartment,
  Location,
  LocationHeadcountOverride,
  Personnel,
  PersonnelType,
  PilotExcuse,
  PlanningConditions,
} from '../types';

export interface RoleDefinition {
  duty: number;
  ankara: number;
  exp: ExperienceLevel;
}

export const FLEET_DEPARTMENTS: FleetDepartment[] = ['Bell-429', 'T-70', 'AT-802'];

export const MASTER_UNIT_SORT_ORDER: FleetDepartment[] = ['Bell-429', 'T-70', 'AT-802'];

export const AMIRLIK_LIST: AmirlikType[] = [
  'Harekat Amirliği',
  'Personel Amirliği',
  'Kalite Amirliği',
  'Ekip Planlama Amirliği',
];

export const getMasterUnitRank = (unit: FleetDepartment | 'Diğer'): number => {
  const idx = MASTER_UNIT_SORT_ORDER.indexOf(unit as FleetDepartment);
  return idx >= 0 ? idx : 99;
};

export const AMIRLIK_COLORS: Record<AmirlikType, string> = {
  'Harekat Amirliği': 'bg-amber-100 text-amber-800 border-amber-200',
  'Personel Amirliği': 'bg-sky-100 text-sky-800 border-sky-200',
  'Kalite Amirliği': 'bg-teal-100 text-teal-800 border-teal-200',
  'Ekip Planlama Amirliği': 'bg-violet-100 text-violet-800 border-violet-200',
};

export const DEPARTMENTS: Array<{
  id: DepartmentType;
  title: string;
  subtitle: string;
  description: string;
}> = [
  {
    id: 'AT-802',
    title: 'AT-802',
    subtitle: 'Yangın Söndürme Uçağı Filosu',
    description: 'Tek motorlu amfibik ve kara konuşlu hava yangın söndürme operasyonları'
  },
  {
    id: 'T-70',
    title: 'T-70',
    subtitle: 'Genel Maksat Helikopter Filosu',
    description: 'Ağır yük ve su atma kapasiteli çok maksatlı helikopter operasyonları'
  },
  {
    id: 'Bell-429',
    title: 'Bell-429',
    subtitle: 'Keşif ve Yönetim Helikopter Filosu',
    description: 'Hava komuta, koordinasyon ve hızlı intikal helikopter operasyonları'
  },
  {
    id: 'TÜMÜ',
    title: 'Tüm Birimler',
    subtitle: 'AT-802 · T-70 · Bell-429 Birleşik Filo',
    description: 'Tüm hava aracı birimlerinden ortak personel ve bölge havuzu ile tek planlama'
  }
];

export const PERSONNEL_TYPES: Array<{
  id: PersonnelType;
  title: string;
  description: string;
}> = [
  {
    id: 'Pilot',
    title: 'Pilot',
    description: 'Müdür, Harekat, Kalite, Daire Başkan Yardımcısı, Başpilot, Kaptan Pilot ve İkinci Pilot kadrosu'
  },
  {
    id: 'Uçuş Teknisyeni',
    title: 'Uçuş Teknisyeni',
    description: 'Tip Şefi, Bakım Yönetimi, İkmal, Yer Destek, Takımhane ve Uçuş Teknisyeni kadrosu'
  }
];

export const PILOT_ROLE_DEFINITIONS: Record<string, RoleDefinition> = {
  'Daire Başkan Yardımcısı': { duty: 0.5, ankara: 1.5, exp: 'N/F' },
  'Müdür': { duty: 0.5, ankara: 1.5, exp: 'N/F' },
  'Başpilot': { duty: 0.5, ankara: 1.5, exp: 'N/F' },
  'Kalite': { duty: 0.7, ankara: 1.3, exp: 'N/F' },
  'Harekat': { duty: 0.7, ankara: 1.3, exp: 'N/F' },
  'Ekip Planlama': { duty: 0.7, ankara: 1.3, exp: 'N/F' },
  'Personel': { duty: 0.7, ankara: 1.3, exp: 'N/F' },
  'Öğrenci Pilot': { duty: 1.0, ankara: 1.0, exp: 'N/F' },
  'Kaptan Pilot (T)': { duty: 1.0, ankara: 1.0, exp: 'Tecrübeli' },
  'Pilot (Y)': { duty: 1.0, ankara: 1.0, exp: 'Yeni' },
};

export const TECHNICIAN_ROLE_DEFINITIONS: Record<string, RoleDefinition> = {
  'Tip Şefi': { duty: 0.5, ankara: 1.5, exp: 'Tecrübeli' },
  'Bakım Yönetimi': { duty: 0.6, ankara: 1.4, exp: 'Tecrübeli' },
  'İkmal': { duty: 0.7, ankara: 1.3, exp: 'Tecrübeli' },
  'Yer Destek Tesisatları': { duty: 0.8, ankara: 1.2, exp: 'Tecrübeli' },
  'Takımhane / Özel Alet': { duty: 0.9, ankara: 1.1, exp: 'Tecrübeli' },
  'Uçuş Teknisyeni (T)': { duty: 1.0, ankara: 1.0, exp: 'Tecrübeli' },
  'Uçuş Teknisyeni (Y)': { duty: 1.0, ankara: 1.0, exp: 'Yeni' },
};

export const STANDARD_PLAIN_ROLES = new Set<string>([
  'Kaptan Pilot (T)',
  'Pilot (Y)',
  'Uçuş Teknisyeni (T)',
  'Uçuş Teknisyeni (Y)',
]);

export const TECH_MAINTENANCE_ROLES = new Set<string>([
  'Bakım Yönetimi',
  'Yer Destek Tesisatları',
  'Takımhane / Özel Alet',
]);

export const getRoleDefinitions = (
  personnelType: PersonnelType,
  _department?: DepartmentType
): Record<string, RoleDefinition> => {
  if (personnelType === 'Pilot') {
    return PILOT_ROLE_DEFINITIONS;
  }
  return TECHNICIAN_ROLE_DEFINITIONS;
};

export const getDefaultRoleForType = (personnelType: PersonnelType, _index?: number, _total?: number): string => {
  if (personnelType === 'Pilot') {
    return 'Kaptan Pilot (T)';
  }
  return 'Uçuş Teknisyeni (T)';
};

export const ROLE_COLORS: Record<string, string> = {
  // Pilot rolleri
  'Daire Başkan Yardımcısı': 'bg-rose-100 text-rose-800 border-rose-200',
  'Müdür': 'bg-indigo-100 text-indigo-800 border-indigo-200',
  'Kalite': 'bg-teal-100 text-teal-800 border-teal-200',
  'Harekat': 'bg-amber-100 text-amber-800 border-amber-200',
  'Ekip Planlama': 'bg-violet-100 text-violet-800 border-violet-200',
  'Personel': 'bg-sky-100 text-sky-800 border-sky-200',
  'Başpilot': 'bg-cyan-100 text-cyan-800 border-cyan-200',
  'Öğrenci Pilot': 'bg-blue-100 text-blue-800 border-blue-200',
  'Kaptan Pilot (T)': 'bg-slate-100 text-slate-700 border-slate-200',
  'Pilot (Y)': 'bg-emerald-100 text-emerald-700 border-emerald-200',
  // Teknisyen rolleri
  'Tip Şefi': 'bg-rose-100 text-rose-700 border-rose-200',
  'İkmal': 'bg-blue-100 text-blue-700 border-blue-200',
  'Bakım Yönetimi': 'bg-cyan-100 text-cyan-700 border-cyan-200',
  'Yer Destek Tesisatları': 'bg-amber-100 text-amber-700 border-amber-200',
  'Takımhane / Özel Alet': 'bg-purple-100 text-purple-700 border-purple-200',
  'Uçuş Teknisyeni (T)': 'bg-slate-100 text-slate-700 border-slate-200',
  'Uçuş Teknisyeni (Y)': 'bg-emerald-100 text-emerald-700 border-emerald-200',
};

export const STANDARD_REGIONS: Location[] = [
  { id: 'reg-antalya', name: 'Antalya', requiredExperienced: 1, requiredNew: 1, requiredMixed: 0 },
  { id: 'reg-izmir', name: 'İzmir', requiredExperienced: 1, requiredNew: 1, requiredMixed: 0 },
  { id: 'reg-mugla-guvercinlik', name: 'Muğla - Güvercinlik', requiredExperienced: 1, requiredNew: 1, requiredMixed: 0 },
  { id: 'reg-mugla-guvercinlik-2', name: 'Muğla - Güvercinlik Ekip 2', requiredExperienced: 1, requiredNew: 0, requiredMixed: 0 },
  { id: 'reg-mugla-milas', name: 'Muğla - Milas', requiredExperienced: 1, requiredNew: 1, requiredMixed: 0 },
  { id: 'reg-mugla-yatagan', name: 'Muğla - Yatağan', requiredExperienced: 1, requiredNew: 0, requiredMixed: 0 },
  { id: 'reg-mugla-ula', name: 'Muğla - Ula', requiredExperienced: 1, requiredNew: 1, requiredMixed: 0 },
  { id: 'reg-canakkale', name: 'Çanakkale', requiredExperienced: 1, requiredNew: 1, requiredMixed: 0 },
];

export const BELL429_STANDBY_REGIONS: Location[] = [
  {
    id: 'reg-ankara-1-bekleme',
    name: 'Ankara 1 Bekleme',
    requiredExperienced: 0,
    requiredNew: 0,
    requiredMixed: 1,
    rotationDays: 7,
  },
  {
    id: 'reg-ankara-2-bekleme',
    name: 'Ankara 2 Bekleme',
    requiredExperienced: 0,
    requiredNew: 0,
    requiredMixed: 1,
    rotationDays: 7,
  },
];

export const getBell429StandbyRegions = (personnelType?: PersonnelType): Location[] => {
  const dailyCount = personnelType === 'Pilot' ? 2 : 1;
  return BELL429_STANDBY_REGIONS.map(r => ({
    ...r,
    requiredExperienced: 0,
    requiredNew: 0,
    requiredMixed: dailyCount,
    rotationDays: 7,
    fleetUnit: 'Bell-429' as FleetDepartment,
  }));
};

export const isBell429StandbyRegion = (loc: { id: string; name?: string }): boolean => {
  if (loc.id === 'reg-ankara-1-bekleme' || loc.id === 'reg-ankara-2-bekleme') return true;
  const lower = (loc.name || '').toLocaleLowerCase('tr');
  return lower.includes('ankara') && lower.includes('bekleme');
};

export const resolveLocationFleetUnit = (
  loc: { id?: string; name?: string; fleetUnit?: FleetDepartment },
  fallbackDept?: DepartmentType
): FleetDepartment => {
  if (loc.fleetUnit && FLEET_DEPARTMENTS.includes(loc.fleetUnit)) {
    return loc.fleetUnit;
  }
  const idLower = (loc.id || '').toLocaleLowerCase('tr');
  if (idLower.includes('bell429') || idLower.includes('bell-429') || isBell429StandbyRegion({ id: loc.id || '', name: loc.name })) {
    return 'Bell-429';
  }
  if (idLower.includes('t70') || idLower.includes('t-70') || idLower.includes('guvercinlik') || idLower.includes('yaniklar') || idLower.includes('yatagan')) {
    return 'T-70';
  }
  if (idLower.includes('at802') || idLower.includes('at-802') || idLower.includes('milas')) {
    return 'AT-802';
  }
  if (idLower.includes('izmir') || idLower.includes('ula')) {
    return 'Bell-429';
  }
  if (fallbackDept && fallbackDept !== 'TÜMÜ') {
    return fallbackDept;
  }
  return 'Bell-429';
};

export const getShortLocationCode = (locName: string): string => {
  const lower = locName.toLocaleLowerCase('tr');
  if (lower.includes('güvercinlik') && lower.includes('2')) return 'GÜ2';
  return locName.replace(/^Muğla\s*-\s*/i, '').substring(0, 3).toLocaleUpperCase('tr');
};

const getDefaultAt802SeasonalOverrides = (prefix: string): LocationHeadcountOverride[] => {
  const year = getDefaultSeasonDates().year;
  return [
    {
      id: `${prefix}-ovr-1`,
      startDate: `${year}-05-06`,
      endDate: `${year}-06-02`,
      count: 2,
    },
    {
      id: `${prefix}-ovr-2`,
      startDate: `${year}-10-14`,
      endDate: `${year}-11-17`,
      count: 2,
    },
  ];
};

export const getRegionsForDepartment = (
  dept: DepartmentType,
  personnelType?: PersonnelType
): Location[] => {
  const isPilot = personnelType === 'Pilot';

  if (dept === 'AT-802') {
    if (isPilot) {
      return [
        { id: 'reg-antalya', name: 'Antalya', requiredExperienced: 0, requiredNew: 0, requiredMixed: 2, fleetUnit: 'AT-802' },
        {
          id: 'reg-mugla-milas',
          name: 'Muğla - Milas',
          requiredExperienced: 0,
          requiredNew: 0,
          requiredMixed: 3,
          fleetUnit: 'AT-802',
          seasonalOverrides: getDefaultAt802SeasonalOverrides('at802-milas'),
        },
        {
          id: 'reg-canakkale',
          name: 'Çanakkale',
          requiredExperienced: 0,
          requiredNew: 0,
          requiredMixed: 3,
          fleetUnit: 'AT-802',
          seasonalOverrides: getDefaultAt802SeasonalOverrides('at802-canakkale'),
        },
      ];
    }
    return [
      { id: 'reg-antalya', name: 'Antalya', requiredExperienced: 1, requiredNew: 1, requiredMixed: 0, fleetUnit: 'AT-802' },
      { id: 'reg-mugla-milas', name: 'Muğla - Milas', requiredExperienced: 1, requiredNew: 1, requiredMixed: 0, fleetUnit: 'AT-802' },
      { id: 'reg-canakkale', name: 'Çanakkale', requiredExperienced: 1, requiredNew: 1, requiredMixed: 0, fleetUnit: 'AT-802' },
    ];
  }
  if (dept === 'T-70') {
    if (isPilot) {
      return [
        { id: 'reg-mugla-guvercinlik', name: 'Muğla - Güvercinlik', requiredExperienced: 0, requiredNew: 0, requiredMixed: 2, fleetUnit: 'T-70' },
        { id: 'reg-mugla-guvercinlik-2', name: 'Muğla - Güvercinlik Ekip 2', requiredExperienced: 0, requiredNew: 0, requiredMixed: 2, fleetUnit: 'T-70' },
        { id: 'reg-mugla-yatagan', name: 'Muğla - Yanıklar', requiredExperienced: 0, requiredNew: 0, requiredMixed: 2, fleetUnit: 'T-70' },
      ];
    }
    return [
      { id: 'reg-mugla-guvercinlik', name: 'Muğla - Güvercinlik', requiredExperienced: 1, requiredNew: 0, requiredMixed: 0, fleetUnit: 'T-70' },
      { id: 'reg-mugla-guvercinlik-2', name: 'Muğla - Güvercinlik Ekip 2', requiredExperienced: 1, requiredNew: 0, requiredMixed: 0, fleetUnit: 'T-70' },
      { id: 'reg-mugla-yatagan', name: 'Muğla - Yanıklar', requiredExperienced: 1, requiredNew: 0, requiredMixed: 0, fleetUnit: 'T-70' },
    ];
  }
  if (dept === 'Bell-429') {
    if (isPilot) {
      return [
        { id: 'reg-antalya', name: 'Antalya', requiredExperienced: 0, requiredNew: 0, requiredMixed: 2, fleetUnit: 'Bell-429' },
        { id: 'reg-canakkale', name: 'Çanakkale', requiredExperienced: 0, requiredNew: 0, requiredMixed: 2, fleetUnit: 'Bell-429' },
        { id: 'reg-izmir', name: 'İzmir', requiredExperienced: 0, requiredNew: 0, requiredMixed: 2, fleetUnit: 'Bell-429' },
        { id: 'reg-mugla-ula', name: 'Muğla - Ula', requiredExperienced: 0, requiredNew: 0, requiredMixed: 2, fleetUnit: 'Bell-429' },
        ...getBell429StandbyRegions('Pilot'),
      ];
    }
    return [
      { id: 'reg-antalya', name: 'Antalya', requiredExperienced: 1, requiredNew: 0, requiredMixed: 0, fleetUnit: 'Bell-429' },
      { id: 'reg-canakkale', name: 'Çanakkale', requiredExperienced: 1, requiredNew: 0, requiredMixed: 0, fleetUnit: 'Bell-429' },
      { id: 'reg-izmir', name: 'İzmir', requiredExperienced: 1, requiredNew: 0, requiredMixed: 0, fleetUnit: 'Bell-429' },
      { id: 'reg-mugla-ula', name: 'Muğla - Ula', requiredExperienced: 1, requiredNew: 0, requiredMixed: 0, fleetUnit: 'Bell-429' },
      ...getBell429StandbyRegions('Uçuş Teknisyeni'),
    ];
  }
  if (dept === 'TÜMÜ') {
    if (isPilot) {
      return [
        // Bell-429 (12 Pilot / gün)
        { id: 'reg-bell429-antalya', name: 'Antalya', requiredExperienced: 0, requiredNew: 0, requiredMixed: 2, fleetUnit: 'Bell-429' },
        { id: 'reg-bell429-canakkale', name: 'Çanakkale', requiredExperienced: 0, requiredNew: 0, requiredMixed: 2, fleetUnit: 'Bell-429' },
        { id: 'reg-bell429-izmir', name: 'İzmir', requiredExperienced: 0, requiredNew: 0, requiredMixed: 2, fleetUnit: 'Bell-429' },
        { id: 'reg-bell429-mugla-ula', name: 'Muğla - Ula', requiredExperienced: 0, requiredNew: 0, requiredMixed: 2, fleetUnit: 'Bell-429' },
        ...getBell429StandbyRegions('Pilot'),
        // T-70 (6 Pilot / gün)
        { id: 'reg-t70-mugla-guvercinlik', name: 'Muğla - Güvercinlik', requiredExperienced: 0, requiredNew: 0, requiredMixed: 2, fleetUnit: 'T-70' },
        { id: 'reg-t70-mugla-guvercinlik-2', name: 'Muğla - Güvercinlik Ekip 2', requiredExperienced: 0, requiredNew: 0, requiredMixed: 2, fleetUnit: 'T-70' },
        { id: 'reg-t70-mugla-yaniklar', name: 'Muğla - Yanıklar', requiredExperienced: 0, requiredNew: 0, requiredMixed: 2, fleetUnit: 'T-70' },
        // AT-802 (8 Pilot / gün)
        { id: 'reg-at802-antalya', name: 'Antalya', requiredExperienced: 0, requiredNew: 0, requiredMixed: 2, fleetUnit: 'AT-802' },
        {
          id: 'reg-at802-mugla-milas',
          name: 'Muğla - Milas',
          requiredExperienced: 0,
          requiredNew: 0,
          requiredMixed: 3,
          fleetUnit: 'AT-802',
          seasonalOverrides: getDefaultAt802SeasonalOverrides('tumu-at802-milas'),
        },
        {
          id: 'reg-at802-canakkale',
          name: 'Çanakkale',
          requiredExperienced: 0,
          requiredNew: 0,
          requiredMixed: 3,
          fleetUnit: 'AT-802',
          seasonalOverrides: getDefaultAt802SeasonalOverrides('tumu-at802-canakkale'),
        },
      ];
    }
    return [
      { id: 'reg-bell429-antalya', name: 'Antalya', requiredExperienced: 1, requiredNew: 0, requiredMixed: 0, fleetUnit: 'Bell-429' },
      { id: 'reg-bell429-canakkale', name: 'Çanakkale', requiredExperienced: 1, requiredNew: 0, requiredMixed: 0, fleetUnit: 'Bell-429' },
      { id: 'reg-bell429-izmir', name: 'İzmir', requiredExperienced: 1, requiredNew: 0, requiredMixed: 0, fleetUnit: 'Bell-429' },
      { id: 'reg-bell429-mugla-ula', name: 'Muğla - Ula', requiredExperienced: 1, requiredNew: 0, requiredMixed: 0, fleetUnit: 'Bell-429' },
      ...getBell429StandbyRegions('Uçuş Teknisyeni'),
      { id: 'reg-t70-mugla-guvercinlik', name: 'Muğla - Güvercinlik', requiredExperienced: 1, requiredNew: 0, requiredMixed: 0, fleetUnit: 'T-70' },
      { id: 'reg-t70-mugla-guvercinlik-2', name: 'Muğla - Güvercinlik Ekip 2', requiredExperienced: 1, requiredNew: 0, requiredMixed: 0, fleetUnit: 'T-70' },
      { id: 'reg-t70-mugla-yaniklar', name: 'Muğla - Yanıklar', requiredExperienced: 1, requiredNew: 0, requiredMixed: 0, fleetUnit: 'T-70' },
      { id: 'reg-at802-antalya', name: 'Antalya', requiredExperienced: 1, requiredNew: 1, requiredMixed: 0, fleetUnit: 'AT-802' },
      { id: 'reg-at802-mugla-milas', name: 'Muğla - Milas', requiredExperienced: 1, requiredNew: 1, requiredMixed: 0, fleetUnit: 'AT-802' },
      { id: 'reg-at802-canakkale', name: 'Çanakkale', requiredExperienced: 1, requiredNew: 1, requiredMixed: 0, fleetUnit: 'AT-802' },
    ];
  }
  return STANDARD_REGIONS.map(r => ({ ...r }));
};

export const WEEKDAY_OPTIONS: Array<{ value: number; label: string }> = [
  { value: 1, label: 'Pazartesi' },
  { value: 2, label: 'Salı' },
  { value: 3, label: 'Çarşamba' },
  { value: 4, label: 'Perşembe' },
  { value: 5, label: 'Cuma' },
  { value: 6, label: 'Cumartesi' },
  { value: 0, label: 'Pazar' },
];

/**
 * Varsayılan sezon başlangıç ve bitiş tarihlerini her zaman bir sonraki yıl (currentYear + 1) için hesaplar:
 * - Başlangıç: Mayıs ayının ilk Perşembesi (örn. 2026 yılındayken -> 2027-05-06)
 * - Bitiş: 15 Kasım'ın bulunduğu orta haftanın (Pazartesi–Pazar) Çarşambası (örn. 2027-11-17)
 */
export const getDefaultSeasonDates = (
  referenceYear: number = new Date().getFullYear()
): { year: number; startDate: string; endDate: string } => {
  const year = referenceYear + 1;
  const may1 = new Date(Date.UTC(year, 4, 1));
  const daysToFirstThursday = (4 - may1.getUTCDay() + 7) % 7;
  const start = new Date(Date.UTC(year, 4, 1 + daysToFirstThursday));

  const nov15 = new Date(Date.UTC(year, 10, 15));
  const nov15MonOffset = (nov15.getUTCDay() + 6) % 7; // Pzt=0 ... Paz=6
  const weekMonday = new Date(Date.UTC(year, 10, 15 - nov15MonOffset));
  const end = new Date(Date.UTC(year, 10, weekMonday.getUTCDate() + 2));

  return {
    year,
    startDate: start.toISOString().split('T')[0],
    endDate: end.toISOString().split('T')[0],
  };
};

export const DEFAULT_SEASON_DATES = getDefaultSeasonDates();

export const DEFAULT_CONDITIONS: PlanningConditions = {
  startDate: DEFAULT_SEASON_DATES.startDate,
  endDate: DEFAULT_SEASON_DATES.endDate,
  dutyStartDayOfWeek: 4, // Perşembe
  rotationDays: 14,
  fmiDays: 5,
  requireAnkaraAfterFmi: true,
  minAnkaraDaysAfterFmi: 1,
  equalizeStandardPersonnel: true,
  staggeredStart: true,
  protectSpecialRolesOnFirstShift: true,
  includePreviousDutyBalance: false,
  requireSecondaryRoleAnkaraPresence: true,
  requireTechMaintenanceAnkaraRotation: true,
  bell429PilotConditionMode: 'KOSUL_2',
  bell429StandbyPersonnelIds: [],
  bell429TechSupport4DayFmi: true,
  enforceAmirlikAnkaraNorm: true,
  enforceDbyNoOverlap: true,
  enforceBell429HealthNoOverlap: true,
  enforceTasra28DayStandby: true,
  enforceTasraMandatoryCoverageAndEqualDuty: true,
  autoDetectLeaveWeeks: true,
  fixedAssignments: [],
  ankaraPairRules: [],
};

export const SYSTEM_PERSONNEL_NAMES: Record<PersonnelType, Record<FleetDepartment, string[]>> = {
  Pilot: {
    'Bell-429': [
      'RIFAT ÖNAL',
      'SABRİ AKSOY',
      'HAKAN KOZLU (MUĞLA-ULA)',
      'GÜRHAN AYDIN (İZMİR)',
      'SERHAT İVECAN (İZMİR)',
      'YÜCEL KIVRAK (ANTALYA)',
      'SUAT ÜNER',
      'BİLGE ERDOĞAN (MUĞLA-ULA)',
      'KADİR YILMAZ',
      'ADEM BİLGİN (ANTALYA)',
      'N.GÖKMEN GEÇER',
      'FETHİ ŞAHBAZ',
      'FATİH ŞAHİN',
      'BORA KOÇ',
      'HALİL İBRAHİM CENGİZ',
      'ERSEN YILMAZ',
      'ÖMER BÖLÜKBAŞI',
      'HİKMET DUMAN',
    ],
    'AT-802': [
      'BURHAN GÜLER',
      'ALPER GİDER',
      'OSMAN AKTAŞ',
      'KAĞAN BASKAK',
      'ATAKAN TANSÜYER',
      'MUZAFFER BARIŞ COŞAR',
      'SERDAR KADEMLİOĞLU',
      'AYDINER ÇILDIR',
      'MEHMET AKİF BOZKURT',
      'OSMAN UZUNER',
      'RECEP BEKEN',
      'OĞUZHAN ŞENSÖZ',
    ],
    'T-70': [
      'ERHAN BARAN',
      'MURAT ÖZÇAKMAK',
      'EMRAH YETİŞİR',
      'MEHMET HOCAOĞLU',
      'İBRAHİM İSMİHAN ERSUN',
      'SERDAR ÜNLÜYOL',
      'HAKAN BİNİCİ',
      'RAMAZAN AKKAŞ',
      'MUSTAFA SEVİNÇ',
      'MUSTAFA YİĞİT GÜMÜŞ',
      'ÜMİT KÖKCÜ',
      'CEM KARAHAN',
    ],
  },
  'Uçuş Teknisyeni': {
    'Bell-429': [
      'MEHMET SEFA YÜCEDAĞ',
      'İLYAS ARAT',
      'LEVENT ERDEM',
      'MEHMET IŞIK',
      'DURSUN ŞİMŞEK (ANTALYA)',
      'SERKAN BOZDAĞ',
      'ÜMİT NAİLLİOĞLU (İZMİR)',
      'HALİL AYGÖR',
    ],
    'AT-802': [
      'OKAN AKÇA',
      'KEMAL CAN',
      'DOĞAN ÖZTÜRK',
      'SERDAR TOY',
      'TAŞKIN ÇALIŞIR',
      'ÖZGÜR UYAR',
      'UĞUR GÜRCAN',
      'URAL UÇURUM',
      'YUNUS EROL',
      'SELÇUK İBİŞ',
      'ALİ TOPALAN',
      'FATİH PARLAK',
      'TALAT TÖNGÜŞ',
      'AHMET BİLGEN',
      'BARIŞ BUĞRA KARACA',
      'BARIŞ ÇELİKER',
      'KEMAL ÇAKMAK',
    ],
    'T-70': [
      'VELİ ERSOY',
      'YUSUF BAŞPINAR',
      'MUZAFFER SEMERCİ',
      'OĞUZ TALAY',
      'GÖKHAN ÇETİNKAYA',
      'HACI İBRAHİM YALABUK',
      'GÖKHAN KİRAZ',
      'ERSİN ÖNER',
      'KÜRŞAT ALKAN',
      'BAYKAN İSALAR',
      'ABDULRAHİM DEMİR',
      'İMDAT SALMAN',
    ],
  },
};

export interface PilotSecondaryAssignmentDef {
  matchNames: string[]; // Normalize edilmiş olası isim varyantları
  amirlik: AmirlikType;
  role: 'Kalite' | 'Harekat' | 'Ekip Planlama' | 'Personel';
  title: string; // Görevlendirildiği Görev (resmi çizelgedeki unvan)
  isDby?: boolean;
}

/**
 * Resmi Personel Görevlendirme Çizelgesi (Pilot İkincil Sorumluluk Tablosu)
 * Görev katsayısı sırası: Kalite (0.7) < Harekat / Ekip Planlama (0.8) < Personel (0.9) < Standart (1.0)
 * DBY (N. Gökmen GEÇER): 0.5 / 1.5 korunur ve aynı zamanda Kalite Amirliği'ne bağlıdır.
 */
export const DEFAULT_PILOT_SECONDARY_ASSIGNMENTS: PilotSecondaryAssignmentDef[] = [
  // KALİTE VE EMNİYET YÖNETİMİ (0.7 / 1.3 · DBY 0.5 / 1.5)
  { matchNames: ['N.GÖKMEN GEÇER', 'N. GÖKMEN GEÇER', 'GÖKMEN GEÇER'], amirlik: 'Kalite Amirliği', role: 'Kalite', title: 'Kalite ve Emniyet Yöneticisi', isDby: true },
  { matchNames: ['YÜCEL KIVRAK'], amirlik: 'Kalite Amirliği', role: 'Kalite', title: 'Kalite ve Emniyet Personeli' },
  { matchNames: ['HALİL İBRAHİM CENGİZ', 'H.İBRAHİM CENGİZ', 'H. İBRAHİM CENGİZ'], amirlik: 'Kalite Amirliği', role: 'Kalite', title: 'Kalite ve Emniyet Personeli' },
  { matchNames: ['RAMAZAN AKKAŞ'], amirlik: 'Kalite Amirliği', role: 'Kalite', title: 'Kalite ve Emniyet Personeli' },
  { matchNames: ['SERDAR ÜNLÜYOL'], amirlik: 'Kalite Amirliği', role: 'Kalite', title: 'Kalite ve Emniyet Personeli' },
  { matchNames: ['ADEM BİLGİN'], amirlik: 'Kalite Amirliği', role: 'Kalite', title: 'Kalite ve Emniyet Personeli' },

  // PERSONEL VE İDARİ İŞLER AMİRLİĞİ (0.9 / 1.1)
  { matchNames: ['SABRİ AKSOY'], amirlik: 'Personel Amirliği', role: 'Personel', title: 'Personel ve İdari İşler Amiri' },
  { matchNames: ['GÜRHAN AYDIN'], amirlik: 'Personel Amirliği', role: 'Personel', title: 'Personel ve İdari İşler Personeli' },
  { matchNames: ['ERSEN YILMAZ'], amirlik: 'Personel Amirliği', role: 'Personel', title: 'Personel ve İdari İşler Personeli' },

  // HAREKAT AMİRLİĞİ (0.8 / 1.2)
  { matchNames: ['ERHAN BARAN'], amirlik: 'Harekat Amirliği', role: 'Harekat', title: 'Harekat Personeli' },
  { matchNames: ['MEHMET HOCAOĞLU'], amirlik: 'Harekat Amirliği', role: 'Harekat', title: 'Harekat Personeli' },
  { matchNames: ['EMRAH YETİŞİR'], amirlik: 'Harekat Amirliği', role: 'Harekat', title: 'Harekat Personeli' },
  { matchNames: ['HAKAN KOZLU'], amirlik: 'Harekat Amirliği', role: 'Harekat', title: 'Harekat Personeli' },

  // EKİP PLANLAMA (Harekat Amirliği altında ayrı amirlik · 0.8 / 1.2)
  { matchNames: ['SERHAT İVECAN'], amirlik: 'Ekip Planlama Amirliği', role: 'Ekip Planlama', title: 'Ekip Planlama Personeli' },
  { matchNames: ['BİLGE ERDOĞAN'], amirlik: 'Ekip Planlama Amirliği', role: 'Ekip Planlama', title: 'Ekip Planlama Personeli' },
  { matchNames: ['ÖMER BÖLÜKBAŞI'], amirlik: 'Ekip Planlama Amirliği', role: 'Ekip Planlama', title: 'Ekip Planlama Personeli' },
  { matchNames: ['MUSTAFA SEVİNÇ'], amirlik: 'Ekip Planlama Amirliği', role: 'Ekip Planlama', title: 'Ekip Planlama Personeli' },
];

const normalizePersonMatchName = (name: string): string =>
  (name || '')
    .replace(/\([^)]*\)/g, '')
    .replace(/\./g, '. ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLocaleUpperCase('tr');

export const findDefaultPilotSecondaryAssignment = (
  name: string
): PilotSecondaryAssignmentDef | null => {
  const norm = normalizePersonMatchName(name);
  if (!norm) return null;
  for (const def of DEFAULT_PILOT_SECONDARY_ASSIGNMENTS) {
    if (def.matchNames.some(m => normalizePersonMatchName(m) === norm)) {
      return def;
    }
  }
  return null;
};

export const AMIRLIK_TO_ROLE_MAP: Record<
  AmirlikType,
  { role: 'Kalite' | 'Harekat' | 'Ekip Planlama' | 'Personel'; title: string }
> = {
  'Kalite Amirliği': { role: 'Kalite', title: 'Kalite ve Emniyet Personeli' },
  'Harekat Amirliği': { role: 'Harekat', title: 'Harekat Personeli' },
  'Ekip Planlama Amirliği': { role: 'Ekip Planlama', title: 'Ekip Planlama Personeli' },
  'Personel Amirliği': { role: 'Personel', title: 'Personel ve İdari İşler Personeli' },
};

export const ROLE_TO_AMIRLIK_MAP: Record<
  string,
  { amirlik: AmirlikType; title: string }
> = {
  Kalite: { amirlik: 'Kalite Amirliği', title: 'Kalite ve Emniyet Personeli' },
  Harekat: { amirlik: 'Harekat Amirliği', title: 'Harekat Personeli' },
  'Ekip Planlama': { amirlik: 'Ekip Planlama Amirliği', title: 'Ekip Planlama Personeli' },
  Personel: { amirlik: 'Personel Amirliği', title: 'Personel ve İdari İşler Personeli' },
};

export const DEFAULT_PILOT_AMIRLIK_MAP: Record<string, AmirlikType> = {
  'N.GÖKMEN GEÇER': 'Kalite Amirliği',
  'YÜCEL KIVRAK (ANTALYA)': 'Kalite Amirliği',
  'HALİL İBRAHİM CENGİZ': 'Kalite Amirliği',
  'RAMAZAN AKKAŞ': 'Kalite Amirliği',
  'SERDAR ÜNLÜYOL': 'Kalite Amirliği',
  'ADEM BİLGİN (ANTALYA)': 'Kalite Amirliği',
  'SABRİ AKSOY': 'Personel Amirliği',
  'GÜRHAN AYDIN (İZMİR)': 'Personel Amirliği',
  'ERSEN YILMAZ': 'Personel Amirliği',
  'ERHAN BARAN': 'Harekat Amirliği',
  'MEHMET HOCAOĞLU': 'Harekat Amirliği',
  'EMRAH YETİŞİR': 'Harekat Amirliği',
  'HAKAN KOZLU (MUĞLA-ULA)': 'Harekat Amirliği',
  'SERHAT İVECAN (İZMİR)': 'Ekip Planlama Amirliği',
  'BİLGE ERDOĞAN (MUĞLA-ULA)': 'Ekip Planlama Amirliği',
  'ÖMER BÖLÜKBAŞI': 'Ekip Planlama Amirliği',
  'MUSTAFA SEVİNÇ': 'Ekip Planlama Amirliği',
};

export interface B60AmirlikSupportDef {
  id: string;
  name: string;
  unitLabel: string;
  amirlik: AmirlikType;
  role: 'Personel' | 'Ekip Planlama' | 'Harekat' | 'Kalite';
  title: string;
  targetAnkaraDays: number;
  isB60Support: true;
}

export const B60_AMIRLIK_SUPPORT_PERSONNEL: B60AmirlikSupportDef[] = [
  {
    id: 'b60-serkan-kebapci',
    name: 'SERKAN KEBAPÇI',
    unitLabel: 'B360',
    amirlik: 'Personel Amirliği',
    role: 'Personel',
    title: 'Personel ve İdari İşler Personeli',
    targetAnkaraDays: 72,
    isB60Support: true,
  },
  {
    id: 'b60-a-alkan-sozen',
    name: 'A. ALKAN SÖZEN',
    unitLabel: 'B360',
    amirlik: 'Ekip Planlama Amirliği',
    role: 'Ekip Planlama',
    title: 'Ekip Planlama Personeli',
    targetAnkaraDays: 44,
    isB60Support: true,
  },
];

export const getB60AmirlikSupportEntries = (
  personnel: Array<{ amirlik?: AmirlikType | ''; role?: string }>,
  personnelType?: PersonnelType,
  totalSeasonDays = 189
): Array<{ def: B60AmirlikSupportDef; budgetDays: number }> => {
  if (personnelType && personnelType !== 'Pilot') return [];
  const hasRelevantAmirlik = B60_AMIRLIK_SUPPORT_PERSONNEL.some(def =>
    personnel.some(p => p.amirlik === def.amirlik || p.role === def.role)
  );
  if (!hasRelevantAmirlik) return [];
  return B60_AMIRLIK_SUPPORT_PERSONNEL.filter(def =>
    personnel.some(p => p.amirlik === def.amirlik || p.role === def.role)
  ).map(def => ({
    def,
    budgetDays: Math.max(
      0,
      Math.round((def.targetAnkaraDays * Math.max(1, totalSeasonDays)) / 189)
    ),
  }));
};

export const isDaireBaskanYardimcisi = (person: {
  role?: string;
  isDaireBaskanYrd?: boolean;
}): boolean =>
  person.isDaireBaskanYrd === true || person.role === 'Daire Başkan Yardımcısı';

export const isBell429HealthPairPerson = (person: {
  name?: string;
  fullName?: string;
}): boolean => {
  const norm = normalizePersonMatchName(person.name || person.fullName || '');
  if (!norm) return false;
  return norm === 'BORA KOÇ' || norm === 'SABRİ AKSOY' || norm === 'SABRI AKSOY';
};

export const isBirimAmiriOrSecondary = (person: {
  role?: string;
  amirlik?: AmirlikType | '';
  isDaireBaskanYrd?: boolean;
  secondaryResponsibilities?: string[];
}): boolean => {
  if (person.amirlik) return true;
  if (isDaireBaskanYardimcisi(person)) return true;
  if (person.secondaryResponsibilities && person.secondaryResponsibilities.length > 0) return true;
  const r = (person.role || '').trim();
  return r !== '' && !STANDARD_PLAIN_ROLES.has(r);
};

export const getPersonExcuses = (person: { excuses?: PilotExcuse[] }): PilotExcuse[] =>
  (person.excuses || [])
    .slice(0, 3)
    .filter(e => Boolean(e && e.date && /^\d{4}-\d{2}-\d{2}$/.test(e.date.trim())))
    .map(e => ({ date: e.date.trim(), reason: (e.reason || '').trim() }));

/**
 * Tek Havuz Sıralaması:
 * 1) Önce görev unvanı olanlar (DBY, Birim Amiri, İkincil Sorumlu)
 * 2) Birim sırası: Bell-429 -> T-70 -> AT-802
 * 3) Unvanlılarda görev katsayısı artan (0.5 -> 0.7 -> 0.8 -> 0.9), Bell-429 taşrada şehir sırası, sonra Sıra No
 */
export const sortPersonnelMasterPool = (list: Personnel[]): Personnel[] =>
  [...list].sort((a, b) => {
    const titledA = isBirimAmiriOrSecondary(a);
    const titledB = isBirimAmiriOrSecondary(b);
    if (titledA !== titledB) return titledA ? -1 : 1;

    const unitA = resolvePersonnelUnit({ id: a.id, name: a.name, fleetUnit: a.fleetUnit });
    const unitB = resolvePersonnelUnit({ id: b.id, name: b.name, fleetUnit: b.fleetUnit });
    const rankDiff = getMasterUnitRank(unitA) - getMasterUnitRank(unitB);
    if (rankDiff !== 0) return rankDiff;

    if (titledA && titledB) {
      const factorDiff = (a.workloadFactor ?? 1) - (b.workloadFactor ?? 1);
      if (Math.abs(factorDiff) > 0.001) return factorDiff;
    }

    const tasraA = isPersonnelTasra(a);
    const tasraB = isPersonnelTasra(b);
    if (unitA === 'Bell-429' && (tasraA || tasraB)) {
      if (tasraA !== tasraB) return tasraA ? -1 : 1;
      const cityDiff = getBell429TasraCityRank(a) - getBell429TasraCityRank(b);
      if (cityDiff !== 0) return cityDiff;
    }
    return (a.orderNo || 999) - (b.orderNo || 999);
  });

export const buildSamplePersonnel = (
  personnelType: PersonnelType,
  department: DepartmentType
): Personnel[] => {
  if (department === 'TÜMÜ') {
    const combined = MASTER_UNIT_SORT_ORDER.flatMap(fleet =>
      buildSamplePersonnel(personnelType, fleet)
    );
    return sortPersonnelMasterPool(combined).map((p, idx) => ({
      ...p,
      orderNo: idx + 1,
    }));
  }

  const defs = getRoleDefinitions(personnelType, department);
  const names = SYSTEM_PERSONNEL_NAMES[personnelType][department] || [];

  return names.map((name, idx) => {
    let role = getDefaultRoleForType(personnelType, idx, names.length);
    let isDby = false;
    let amirlik: AmirlikType | '' = '';
    let secondaryResponsibilities: string[] = [];

    if (personnelType === 'Pilot') {
      const sec = findDefaultPilotSecondaryAssignment(name);
      if (name === 'RIFAT ÖNAL') {
        role = 'Daire Başkan Yardımcısı';
        isDby = true;
      } else if (sec) {
        amirlik = sec.amirlik;
        secondaryResponsibilities = [sec.title];
        if (sec.isDby) {
          role = 'Daire Başkan Yardımcısı';
          isDby = true;
        } else {
          role = sec.role;
        }
      }
    }

    const def = defs[role] || Object.values(defs)[0];
    const isTasra = department === 'Bell-429' && isBell429TasraPerson({ name });
    const person: Personnel = {
      id: `p-${department}-${personnelType === 'Pilot' ? 'pil' : 'tek'}-${idx + 1}`,
      orderNo: idx + 1,
      name,
      role,
      experience: def.exp,
      workloadFactor: isDby ? 0.5 : def.duty,
      ankaraFactor: isDby ? 1.5 : def.ankara,
      previousDutyDays: 0,
      fleetUnit: department,
      amirlik,
      secondaryResponsibilities,
      isTasra,
      isDaireBaskanYrd: isDby,
      excuses: [],
    };
    return normalizeBell429Pilot(person, personnelType, department);
  });
};

export const resolvePersonnelUnit = (person: {
  id?: string;
  name?: string;
  fullName?: string;
  fleetUnit?: FleetDepartment;
}): FleetDepartment | 'Diğer' => {
  if (person.fleetUnit && FLEET_DEPARTMENTS.includes(person.fleetUnit)) {
    return person.fleetUnit;
  }
  const idUpper = (person.id || '').toUpperCase();
  if (idUpper.includes('AT-802') || idUpper.includes('AT802')) return 'AT-802';
  if (idUpper.includes('T-70') || idUpper.includes('T70')) return 'T-70';
  if (idUpper.includes('BELL-429') || idUpper.includes('BELL429')) return 'Bell-429';

  const normName = (person.name || person.fullName || '').trim().toLocaleUpperCase('tr');
  if (normName) {
    for (const pType of ['Pilot', 'Uçuş Teknisyeni'] as const) {
      for (const fleet of FLEET_DEPARTMENTS) {
        if (SYSTEM_PERSONNEL_NAMES[pType][fleet].some(n => n.toLocaleUpperCase('tr') === normName)) {
          return fleet;
        }
      }
    }
  }
  return 'Diğer';
};

export const getBell429TasraCityRank = (person: { name?: string; fullName?: string }): number => {
  const upper = (person.name || person.fullName || '').toLocaleUpperCase('tr');
  if (
    upper.includes('MUĞLA-ULA') ||
    upper.includes('MUGLA-ULA') ||
    upper.includes('MUĞLA - ULA') ||
    upper.includes('(MUĞLA') ||
    upper.includes('(MUGLA') ||
    upper.includes('(ULA)')
  ) {
    return 0; // Muğla
  }
  if (upper.includes('(İZMİR') || upper.includes('(IZMIR')) {
    return 1; // İzmir
  }
  if (upper.includes('(ANTALYA')) {
    return 2; // Antalya
  }
  return 99;
};

export const isBell429TasraPerson = (person: { name?: string; fullName?: string }): boolean =>
  getBell429TasraCityRank(person) < 99;

export const isPersonnelTasra = (person: {
  isTasra?: boolean;
  name?: string;
  fullName?: string;
}): boolean =>
  typeof person.isTasra === 'boolean' ? person.isTasra : isBell429TasraPerson(person);

export const normalizeBell429Pilot = (
  person: Personnel,
  personnelType: PersonnelType,
  deptContext?: DepartmentType
): Personnel => {
  if (personnelType !== 'Pilot') return person;
  const isBell429 = deptContext === 'Bell-429' || resolvePersonnelUnit(person) === 'Bell-429';
  if (!isBell429) return person;
  if (person.role === 'Daire Başkan Yardımcısı') return person;

  const nextRole = person.role === 'Pilot (Y)' ? 'Kaptan Pilot (T)' : person.role;
  if (nextRole === person.role && person.experience === 'Tecrübeli') {
    return person;
  }
  return {
    ...person,
    role: nextRole,
    experience: 'Tecrübeli',
  };
};

export { calculateTargetStats, type TargetCalculationResult } from './rosterMath';

export const parseAmirlikLabel = (raw: string): AmirlikType | '' => {
  const lower = raw.trim().toLocaleLowerCase('tr');
  if (!lower) return '';
  if (lower.includes('harekat') || lower.includes('haraket')) return 'Harekat Amirliği';
  if (lower.includes('personel')) return 'Personel Amirliği';
  if (lower.includes('kalite')) return 'Kalite Amirliği';
  if (lower.includes('ekip') || lower.includes('planlama')) return 'Ekip Planlama Amirliği';
  return '';
};

export const parseExcuseCell = (raw: string): PilotExcuse | null => {
  const text = (raw || '').trim();
  if (!text) return null;
  // Formatlar: "2026-06-14 - Kızımın düğünü var", "14.06.2026 - Açıklama", "2026-06-14"
  const isoMatch = text.match(/(\d{4}-\d{2}-\d{2})(?:\s*[-–:|]\s*(.+))?/);
  if (isoMatch) {
    return { date: isoMatch[1], reason: (isoMatch[2] || '').trim() };
  }
  const trMatch = text.match(/(\d{1,2})[./-](\d{1,2})[./-](\d{4})(?:\s*[-–:|]\s*(.+))?/);
  if (trMatch) {
    const dd = trMatch[1].padStart(2, '0');
    const mm = trMatch[2].padStart(2, '0');
    const yyyy = trMatch[3];
    return { date: `${yyyy}-${mm}-${dd}`, reason: (trMatch[4] || '').trim() };
  }
  return null;
};

export const downloadPersonnelTemplate = (
  department: DepartmentType,
  personnelType: PersonnelType,
  format: 'xlsx' | 'csv' = 'xlsx'
) => {
  const samplePool = department === 'TÜMÜ'
    ? buildSamplePersonnel(personnelType, 'TÜMÜ')
    : buildSamplePersonnel(personnelType, department);

  const rows = samplePool.slice(0, Math.max(samplePool.length, 1)).map((p, idx) => {
    const unit = resolvePersonnelUnit(p);
    return {
      'Sıra No': idx + 1,
      'Birim': unit === 'Diğer' ? (department === 'TÜMÜ' ? 'Bell-429' : department) : unit,
      'Personel Adı': p.name,
      'Görevi': p.role,
      'Birim Amirliği': p.amirlik || '',
      'Görev Katsayısı': p.workloadFactor,
      'Ankara Katsayısı': p.ankaraFactor,
      'DBY': isDaireBaskanYardimcisi(p) ? 'Evet' : '',
      'Taşra': isPersonnelTasra(p) ? 'Evet' : '',
      'Mazeret 1': p.excuses?.[0]?.date ? `${p.excuses[0].date}${p.excuses[0].reason ? ' - ' + p.excuses[0].reason : ''}` : (idx === 0 ? `${DEFAULT_SEASON_DATES.year}-06-14 - Örnek mazeret (siliniz)` : ''),
      'Mazeret 2': p.excuses?.[1]?.date ? `${p.excuses[1].date}${p.excuses[1].reason ? ' - ' + p.excuses[1].reason : ''}` : '',
      'Mazeret 3': p.excuses?.[2]?.date ? `${p.excuses[2].date}${p.excuses[2].reason ? ' - ' + p.excuses[2].reason : ''}` : '',
    };
  });

  const safeType = personnelType === 'Pilot' ? 'Pilot' : 'Ucus_Teknisyeni';
  const safeDept = department === 'TÜMÜ' ? 'Tum_Birimler' : department;
  const fileNameBase = `Personel_Sablon_${safeDept}_${safeType}`;

  if (format === 'csv') {
    const headers = [
      'Sıra No',
      'Birim',
      'Personel Adı',
      'Görevi',
      'Birim Amirliği',
      'Görev Katsayısı',
      'Ankara Katsayısı',
      'DBY',
      'Taşra',
      'Mazeret 1',
      'Mazeret 2',
      'Mazeret 3',
    ];
    const body = rows
      .map(r => headers.map(h => String((r as Record<string, unknown>)[h] ?? '').replace(/;/g, ',')).join(';'))
      .join('\n');
    const blob = new Blob(['\uFEFF' + headers.join(';') + '\n' + body], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${fileNameBase}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    return;
  }

  const worksheet = XLSX.utils.json_to_sheet(rows);
  worksheet['!cols'] = [
    { wch: 8 },
    { wch: 11 },
    { wch: 28 },
    { wch: 22 },
    { wch: 24 },
    { wch: 15 },
    { wch: 15 },
    { wch: 8 },
    { wch: 8 },
    { wch: 28 },
    { wch: 28 },
    { wch: 28 },
  ];
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Personel Havuzu');
  XLSX.writeFile(workbook, `${fileNameBase}.xlsx`);
};

export const parsePersonnelFile = async (
  file: File,
  personnelType: PersonnelType,
  department?: DepartmentType
): Promise<Personnel[]> => {
  const ext = file.name.split('.').pop()?.toLowerCase();
  let rawRows: Array<Record<string, unknown>> = [];

  if (ext === 'csv') {
    const text = await file.text();
    const cleaned = text.replace(/^\uFEFF/, '');
    const lines = cleaned.split(/\r?\n/).filter(l => l.trim().length > 0);
    if (lines.length === 0) return [];
    const delimiter = lines[0].includes(';') ? ';' : ',';
    const headers = lines[0].split(delimiter).map(h => h.trim().replace(/^"|"$/g, ''));
    for (let i = 1; i < lines.length; i++) {
      const cells = lines[i].split(delimiter).map(c => c.trim().replace(/^"|"$/g, ''));
      const obj: Record<string, unknown> = {};
      headers.forEach((h, idx) => {
        obj[h] = cells[idx] ?? '';
      });
      rawRows.push(obj);
    }
  } else {
    const buffer = await file.arrayBuffer();
    const workbook = XLSX.read(buffer, { type: 'array' });
    const firstSheetName = workbook.SheetNames[0];
    if (!firstSheetName) return [];
    const sheet = workbook.Sheets[firstSheetName];
    rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });
  }

  const defs = getRoleDefinitions(personnelType, department);
  const validEntries: Array<{
    orderNo: number;
    name: string;
    fleetUnit?: FleetDepartment;
    role?: string;
    amirlik?: AmirlikType | '';
    workloadFactor?: number;
    ankaraFactor?: number;
    isDby?: boolean;
    isTasra?: boolean;
    prevDays?: number;
    excuses: PilotExcuse[];
  }> = [];

  const isTrueish = (v: unknown): boolean => {
    const s = String(v ?? '').trim().toLocaleLowerCase('tr');
    return s === 'evet' || s === 'e' || s === 'true' || s === '1' || s === 'x' || s === 'var';
  };

  rawRows.forEach((row, index) => {
    const keys = Object.keys(row);
    const findKey = (predicate: (lower: string) => boolean) =>
      keys.find(k => predicate(k.toLocaleLowerCase('tr')));

    const orderKey = findKey(k => k.includes('sıra') || k.includes('sira') || k === 'no');
    const unitKey = findKey(k => k === 'birim' || k.includes('filo') || k.includes('hava aracı'));
    const nameKey = findKey(k => k.includes('ad') || k.includes('isim') || k.includes('personel'));
    const roleKey = findKey(k => k === 'görevi' || k === 'gorevi' || k === 'rol' || (k.includes('görev') && !k.includes('katsayı') && !k.includes('katsayi')));
    const amirlikKey = findKey(k => k.includes('amirlik') || k.includes('amirliği') || k.includes('amirligi'));
    const dutyFactorKey = findKey(k => k.includes('görev') && (k.includes('katsayı') || k.includes('katsayi')));
    const ankFactorKey = findKey(k => k.includes('ankara') && (k.includes('katsayı') || k.includes('katsayi')));
    const dbyKey = findKey(k => k === 'dby' || k.includes('başkan yard') || k.includes('baskan yard'));
    const tasraKey = findKey(k => k.includes('taşra') || k.includes('tasra'));
    const prevKey = findKey(k => k.includes('geçmiş') || k.includes('önceki'));
    const excuse1Key = findKey(k => k.includes('mazeret 1') || k.includes('mazeret1'));
    const excuse2Key = findKey(k => k.includes('mazeret 2') || k.includes('mazeret2'));
    const excuse3Key = findKey(k => k.includes('mazeret 3') || k.includes('mazeret3'));

    const rawName = String(nameKey ? row[nameKey] : (keys[1] ? row[keys[1]] : row[keys[0]]) ?? '').trim();
    if (!rawName || rawName.toLowerCase().startsWith('örnek:')) return;

    const rawOrder = orderKey ? Number(row[orderKey]) : Number(keys[0] ? row[keys[0]] : index + 1);
    const orderNo = !isNaN(rawOrder) && rawOrder > 0 ? Math.floor(rawOrder) : validEntries.length + 1;

    const detectedUnit = unitKey ? detectDepartmentFromText(String(row[unitKey] ?? '')) : null;
    const fleetUnit = detectedUnit && detectedUnit !== 'TÜMÜ'
      ? detectedUnit
      : (department && department !== 'TÜMÜ' ? department : undefined);

    const rawRole = roleKey ? String(row[roleKey] ?? '').trim() : '';
    const amirlik = amirlikKey ? parseAmirlikLabel(String(row[amirlikKey] ?? '')) : '';
    const isDby = (dbyKey ? isTrueish(row[dbyKey]) : false) || rawRole === 'Daire Başkan Yardımcısı';
    const isTasra = (tasraKey ? isTrueish(row[tasraKey]) : false) || isBell429TasraPerson({ name: rawName });

    const rawDutyFactor = dutyFactorKey ? Number(String(row[dutyFactorKey]).replace(',', '.')) : NaN;
    const rawAnkFactor = ankFactorKey ? Number(String(row[ankFactorKey]).replace(',', '.')) : NaN;
    const rawPrev = prevKey ? Number(row[prevKey]) : 0;

    const excuses: PilotExcuse[] = [];
    for (const ek of [excuse1Key, excuse2Key, excuse3Key]) {
      if (!ek) continue;
      const rawExc = String(row[ek] ?? '');
      if (rawExc.toLocaleLowerCase('tr').includes('örnek mazeret')) continue;
      const parsed = parseExcuseCell(rawExc);
      if (parsed && excuses.length < 3) excuses.push(parsed);
    }

    validEntries.push({
      orderNo,
      name: rawName,
      fleetUnit,
      role: rawRole && defs[rawRole] ? rawRole : (isDby ? 'Daire Başkan Yardımcısı' : undefined),
      amirlik,
      workloadFactor: !isNaN(rawDutyFactor) && rawDutyFactor >= 0 ? rawDutyFactor : undefined,
      ankaraFactor: !isNaN(rawAnkFactor) && rawAnkFactor >= 0 ? rawAnkFactor : undefined,
      isDby,
      isTasra,
      prevDays: !isNaN(rawPrev) && rawPrev >= 0 ? rawPrev : 0,
      excuses,
    });
  });

  const built = validEntries.map((entry, idx) => {
    const autoSec = personnelType === 'Pilot' ? findDefaultPilotSecondaryAssignment(entry.name) : null;
    const assignedRole =
      entry.role ||
      (autoSec && !autoSec.isDby ? autoSec.role : undefined) ||
      getDefaultRoleForType(personnelType, idx, validEntries.length);
    const def = defs[assignedRole] || Object.values(defs)[0];
    const isDby = Boolean(entry.isDby || autoSec?.isDby || assignedRole === 'Daire Başkan Yardımcısı');
    const finalAmirlik = entry.amirlik || autoSec?.amirlik || '';
    const finalSecondary = autoSec ? [autoSec.title] : [];
    const person: Personnel = {
      id: `p-imp-${Date.now()}-${idx}`,
      orderNo: entry.orderNo,
      name: entry.name,
      role: isDby ? 'Daire Başkan Yardımcısı' : assignedRole,
      experience: def.exp,
      workloadFactor: isDby ? 0.5 : (entry.workloadFactor ?? def.duty),
      ankaraFactor: isDby ? 1.5 : (entry.ankaraFactor ?? def.ankara),
      previousDutyDays: entry.prevDays || 0,
      fleetUnit: entry.fleetUnit,
      amirlik: finalAmirlik,
      secondaryResponsibilities: finalSecondary,
      isDaireBaskanYrd: isDby,
      isTasra: Boolean(entry.isTasra),
      excuses: entry.excuses.slice(0, 3),
    };
    return normalizeBell429Pilot(person, personnelType, department);
  });

  return sortPersonnelMasterPool(built).map((p, i) => ({ ...p, orderNo: i + 1 }));
};

export const DEFAULT_PILOT_YOKLAMA_URL =
  'https://docs.google.com/spreadsheets/d/1wjlnDNIGS_kAqHs226PHJQJaca7hokn7yiOLb-JR5x0/edit?gid=417699309#gid=417699309';

export const DEFAULT_TECH_YOKLAMA_URL =
  'https://docs.google.com/spreadsheets/d/1EbwS6gIo8DHIdpZKyrX4JwM0aDejCrhRBsK-PK0f_fk/edit?gid=0#gid=0';

export const detectDepartmentFromText = (rawText: string): DepartmentType | null => {
  const norm = rawText.toLocaleUpperCase('tr').replace(/[\s_-]+/g, '');
  if (norm.includes('AT802')) return 'AT-802';
  if (norm.includes('T70')) return 'T-70';
  if (norm.includes('BELL429') || norm.includes('B429')) return 'Bell-429';
  return null;
};

export const mapExternalTitleToRole = (
  rawText: string,
  personnelType: PersonnelType,
  idx: number,
  total: number,
  department?: DepartmentType
): string => {
  const lower = rawText.toLocaleLowerCase('tr');

  if (personnelType === 'Pilot') {
    if (lower.includes('daire') || lower.includes('başkan y') || lower.includes('baskan y')) {
      return 'Daire Başkan Yardımcısı';
    }
    if (lower.includes('müdür') || lower.includes('mudur')) return 'Müdür';
    if (lower.includes('kalite')) {
      return 'Kalite';
    }
    if (
      lower.includes('harekat') ||
      lower.includes('haraket') ||
      lower.includes('idari')
    ) {
      return 'Harekat';
    }
    if (lower.includes('başpilot') || lower.includes('baspilot') || lower.includes('şef') || lower.includes('sef')) {
      return 'Başpilot';
    }
    if (lower.includes('öğrenci') || lower.includes('ogrenci') || lower.includes('stajyer')) {
      return 'Öğrenci Pilot';
    }
    return 'Kaptan Pilot (T)';
  }

  if (lower.includes('tip şef') || lower.includes('tip sef') || lower.includes('şef') || lower.includes('sef')) {
    return 'Tip Şefi';
  }
  if (lower.includes('bakım') || lower.includes('bakim')) return 'Bakım Yönetimi';
  if (lower.includes('ikmal')) return 'İkmal';
  if (lower.includes('yer destek')) return 'Yer Destek Tesisatları';
  if (lower.includes('takım') || lower.includes('takim') || lower.includes('alet')) {
    return 'Takımhane / Özel Alet';
  }
  return 'Uçuş Teknisyeni (T)';
};

export const getTasraStandbyTargetDays = (
  person?: { tasraStandbyDays?: number } | null
): number => {
  if (typeof person?.tasraStandbyDays === 'number' && !isNaN(person.tasraStandbyDays)) {
    const safe = Math.max(0, Math.round(person.tasraStandbyDays));
    return Math.round(safe / 7) * 7;
  }
  return 28;
};

export const getLocationBaseDailyCount = (
  loc: Location,
  supportsNewSplit = true
): number => {
  const mixed = Number(loc.requiredMixed) || 0;
  if (mixed > 0) return mixed;
  const exp = Math.max(0, Number(loc.requiredExperienced) || 0);
  const nw = supportsNewSplit ? Math.max(0, Number(loc.requiredNew) || 0) : 0;
  return exp + nw;
};

export const getLocationDailyCountForDate = (
  loc: Location,
  dateStr: string,
  supportsNewSplit = true
): number => {
  const overrides = loc.seasonalOverrides;
  if (overrides && overrides.length > 0 && dateStr) {
    for (let i = overrides.length - 1; i >= 0; i--) {
      const ovr = overrides[i];
      if (!ovr || !ovr.startDate || !ovr.endDate) continue;
      if (ovr.startDate <= dateStr && dateStr <= ovr.endDate) {
        const val = Number(ovr.count);
        return isNaN(val) ? getLocationBaseDailyCount(loc, supportsNewSplit) : Math.max(0, Math.round(val));
      }
    }
  }
  return getLocationBaseDailyCount(loc, supportsNewSplit);
};

export const getLocationMaxDailyCount = (
  loc: Location,
  supportsNewSplit = true
): number => {
  let maxCount = getLocationBaseDailyCount(loc, supportsNewSplit);
  if (loc.seasonalOverrides && loc.seasonalOverrides.length > 0) {
    for (const ovr of loc.seasonalOverrides) {
      const val = Number(ovr.count);
      if (!isNaN(val) && Math.round(val) > maxCount) {
        maxCount = Math.round(val);
      }
    }
  }
  return Math.max(0, maxCount);
};


