import * as XLSX from 'xlsx';
import {
  DepartmentType,
  ExperienceLevel,
  FleetDepartment,
  Location,
  Personnel,
  PersonnelType,
  PlanningConditions,
} from '../types';

export interface RoleDefinition {
  duty: number;
  ankara: number;
  exp: ExperienceLevel;
}

export const FLEET_DEPARTMENTS: FleetDepartment[] = ['AT-802', 'T-70', 'Bell-429'];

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
  'Harekat': { duty: 0.8, ankara: 1.2, exp: 'N/F' },
  'Kalite': { duty: 0.7, ankara: 1.3, exp: 'N/F' },
  'Başpilot': { duty: 0.5, ankara: 1.5, exp: 'N/F' },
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
  'Harekat': 'bg-amber-100 text-amber-800 border-amber-200',
  'Kalite': 'bg-teal-100 text-teal-800 border-teal-200',
  'Başpilot': 'bg-cyan-100 text-cyan-800 border-cyan-200',
  'Öğrenci Pilot': 'bg-sky-100 text-sky-800 border-sky-200',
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
  }));
};

export const isBell429StandbyRegion = (loc: { id: string; name?: string }): boolean => {
  if (loc.id === 'reg-ankara-1-bekleme' || loc.id === 'reg-ankara-2-bekleme') return true;
  const lower = (loc.name || '').toLocaleLowerCase('tr');
  return lower.includes('ankara') && lower.includes('bekleme');
};

export const getShortLocationCode = (locName: string): string => {
  const lower = locName.toLocaleLowerCase('tr');
  if (lower.includes('güvercinlik') && lower.includes('2')) return 'GÜ2';
  return locName.replace(/^Muğla\s*-\s*/i, '').substring(0, 3).toLocaleUpperCase('tr');
};

export const getRegionsForDepartment = (
  dept: DepartmentType,
  personnelType?: PersonnelType
): Location[] => {
  const isPilot = personnelType === 'Pilot';

  if (dept === 'AT-802') {
    if (isPilot) {
      return [
        { id: 'reg-antalya', name: 'Antalya', requiredExperienced: 0, requiredNew: 0, requiredMixed: 2 },
        { id: 'reg-mugla-milas', name: 'Muğla - Milas', requiredExperienced: 0, requiredNew: 0, requiredMixed: 3 },
        { id: 'reg-canakkale', name: 'Çanakkale', requiredExperienced: 0, requiredNew: 0, requiredMixed: 3 },
      ];
    }
    return [
      { id: 'reg-antalya', name: 'Antalya', requiredExperienced: 1, requiredNew: 1, requiredMixed: 0 },
      { id: 'reg-mugla-milas', name: 'Muğla - Milas', requiredExperienced: 1, requiredNew: 1, requiredMixed: 0 },
      { id: 'reg-canakkale', name: 'Çanakkale', requiredExperienced: 1, requiredNew: 1, requiredMixed: 0 },
    ];
  }
  if (dept === 'T-70') {
    if (isPilot) {
      return [
        { id: 'reg-mugla-guvercinlik', name: 'Muğla - Güvercinlik', requiredExperienced: 0, requiredNew: 0, requiredMixed: 2 },
        { id: 'reg-mugla-guvercinlik-2', name: 'Muğla - Güvercinlik Ekip 2', requiredExperienced: 0, requiredNew: 0, requiredMixed: 2 },
        { id: 'reg-mugla-yatagan', name: 'Muğla - Yanıklar', requiredExperienced: 0, requiredNew: 0, requiredMixed: 2 },
      ];
    }
    return [
      { id: 'reg-mugla-guvercinlik', name: 'Muğla - Güvercinlik', requiredExperienced: 1, requiredNew: 0, requiredMixed: 0 },
      { id: 'reg-mugla-guvercinlik-2', name: 'Muğla - Güvercinlik Ekip 2', requiredExperienced: 1, requiredNew: 0, requiredMixed: 0 },
      { id: 'reg-mugla-yatagan', name: 'Muğla - Yanıklar', requiredExperienced: 1, requiredNew: 0, requiredMixed: 0 },
    ];
  }
  if (dept === 'Bell-429') {
    if (isPilot) {
      return [
        { id: 'reg-antalya', name: 'Antalya', requiredExperienced: 0, requiredNew: 0, requiredMixed: 2 },
        { id: 'reg-canakkale', name: 'Çanakkale', requiredExperienced: 0, requiredNew: 0, requiredMixed: 2 },
        { id: 'reg-izmir', name: 'İzmir', requiredExperienced: 0, requiredNew: 0, requiredMixed: 2 },
        { id: 'reg-mugla-ula', name: 'Muğla - Ula', requiredExperienced: 0, requiredNew: 0, requiredMixed: 2 },
        ...getBell429StandbyRegions('Pilot'),
      ];
    }
    return [
      { id: 'reg-antalya', name: 'Antalya', requiredExperienced: 1, requiredNew: 0, requiredMixed: 0 },
      { id: 'reg-canakkale', name: 'Çanakkale', requiredExperienced: 1, requiredNew: 0, requiredMixed: 0 },
      { id: 'reg-izmir', name: 'İzmir', requiredExperienced: 1, requiredNew: 0, requiredMixed: 0 },
      { id: 'reg-mugla-ula', name: 'Muğla - Ula', requiredExperienced: 1, requiredNew: 0, requiredMixed: 0 },
      ...getBell429StandbyRegions('Uçuş Teknisyeni'),
    ];
  }
  if (dept === 'TÜMÜ') {
    if (isPilot) {
      return [
        { id: 'reg-antalya', name: 'Antalya', requiredExperienced: 0, requiredNew: 0, requiredMixed: 2 },
        { id: 'reg-izmir', name: 'İzmir', requiredExperienced: 0, requiredNew: 0, requiredMixed: 2 },
        { id: 'reg-mugla-guvercinlik', name: 'Muğla - Güvercinlik', requiredExperienced: 0, requiredNew: 0, requiredMixed: 2 },
        { id: 'reg-mugla-guvercinlik-2', name: 'Muğla - Güvercinlik Ekip 2', requiredExperienced: 0, requiredNew: 0, requiredMixed: 2 },
        { id: 'reg-mugla-milas', name: 'Muğla - Milas', requiredExperienced: 0, requiredNew: 0, requiredMixed: 3 },
        { id: 'reg-mugla-yatagan', name: 'Muğla - Yanıklar', requiredExperienced: 0, requiredNew: 0, requiredMixed: 2 },
        { id: 'reg-mugla-ula', name: 'Muğla - Ula', requiredExperienced: 0, requiredNew: 0, requiredMixed: 2 },
        { id: 'reg-canakkale', name: 'Çanakkale', requiredExperienced: 0, requiredNew: 0, requiredMixed: 3 },
        ...getBell429StandbyRegions('Pilot'),
      ];
    }
    return [
      { id: 'reg-antalya', name: 'Antalya', requiredExperienced: 1, requiredNew: 1, requiredMixed: 0 },
      { id: 'reg-izmir', name: 'İzmir', requiredExperienced: 1, requiredNew: 0, requiredMixed: 0 },
      { id: 'reg-mugla-guvercinlik', name: 'Muğla - Güvercinlik', requiredExperienced: 1, requiredNew: 0, requiredMixed: 0 },
      { id: 'reg-mugla-guvercinlik-2', name: 'Muğla - Güvercinlik Ekip 2', requiredExperienced: 1, requiredNew: 0, requiredMixed: 0 },
      { id: 'reg-mugla-milas', name: 'Muğla - Milas', requiredExperienced: 1, requiredNew: 1, requiredMixed: 0 },
      { id: 'reg-mugla-yatagan', name: 'Muğla - Yanıklar', requiredExperienced: 1, requiredNew: 0, requiredMixed: 0 },
      { id: 'reg-mugla-ula', name: 'Muğla - Ula', requiredExperienced: 1, requiredNew: 0, requiredMixed: 0 },
      { id: 'reg-canakkale', name: 'Çanakkale', requiredExperienced: 1, requiredNew: 1, requiredMixed: 0 },
      ...getBell429StandbyRegions('Uçuş Teknisyeni'),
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

export const DEFAULT_CONDITIONS: PlanningConditions = {
  startDate: '2026-05-07',
  endDate: '2026-11-11',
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
  bell429PilotConditionMode: 'KOSUL_1',
  bell429StandbyPersonnelIds: [],
  bell429TechSupport4DayFmi: true,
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

export const buildSamplePersonnel = (
  personnelType: PersonnelType,
  department: DepartmentType
): Personnel[] => {
  if (department === 'TÜMÜ') {
    let seq = 1;
    return FLEET_DEPARTMENTS.flatMap(fleet =>
      buildSamplePersonnel(personnelType, fleet).map(p => ({
        ...p,
        orderNo: seq++,
      }))
    );
  }

  const defs = getRoleDefinitions(personnelType, department);
  const names = SYSTEM_PERSONNEL_NAMES[personnelType][department] || [];

  return names.map((name, idx) => {
    let role = getDefaultRoleForType(personnelType, idx, names.length);
    if (personnelType === 'Pilot' && (name === 'RIFAT ÖNAL' || name === 'N.GÖKMEN GEÇER')) {
      role = 'Daire Başkan Yardımcısı';
    }
    const def = defs[role] || Object.values(defs)[0];
    const person: Personnel = {
      id: `p-${department}-${personnelType === 'Pilot' ? 'pil' : 'tek'}-${idx + 1}`,
      orderNo: idx + 1,
      name,
      role,
      experience: def.exp,
      workloadFactor: def.duty,
      ankaraFactor: def.ankara,
      previousDutyDays: 0,
      fleetUnit: department,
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

export const downloadPersonnelTemplate = (
  department: DepartmentType,
  personnelType: PersonnelType,
  format: 'xlsx' | 'csv' = 'xlsx'
) => {
  const rows: Array<{ 'Sıra No': number; 'Personel Adı': string }> = [];
  for (let i = 1; i <= 20; i++) {
    rows.push({
      'Sıra No': i,
      'Personel Adı': i === 1 ? 'Örnek: Ahmet Yılmaz' : '',
    });
  }

  const safeType = personnelType === 'Pilot' ? 'Pilot' : 'Ucus_Teknisyeni';
  const safeDept = department === 'TÜMÜ' ? 'Tum_Birimler' : department;
  const fileNameBase = `Personel_Sablon_${safeDept}_${safeType}`;

  if (format === 'csv') {
    const header = 'Sıra No;Personel Adı\n';
    const body = rows.map(r => `${r['Sıra No']};${r['Personel Adı']}`).join('\n');
    const blob = new Blob(['\uFEFF' + header + body], { type: 'text/csv;charset=utf-8;' });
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
  worksheet['!cols'] = [{ wch: 12 }, { wch: 36 }];
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Personel Listesi');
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
  const validEntries: Array<{ orderNo: number; name: string; role?: string; prevDays?: number }> = [];

  rawRows.forEach((row, index) => {
    const keys = Object.keys(row);
    const orderKey = keys.find(k =>
      k.toLocaleLowerCase('tr').includes('sıra') ||
      k.toLocaleLowerCase('tr').includes('sira') ||
      k.toLocaleLowerCase('tr') === 'no'
    );
    const nameKey = keys.find(k =>
      k.toLocaleLowerCase('tr').includes('ad') ||
      k.toLocaleLowerCase('tr').includes('isim') ||
      k.toLocaleLowerCase('tr').includes('personel')
    );
    const roleKey = keys.find(k =>
      k.toLocaleLowerCase('tr').includes('görev') ||
      k.toLocaleLowerCase('tr').includes('gorev') ||
      k.toLocaleLowerCase('tr').includes('rol')
    );
    const prevKey = keys.find(k =>
      k.toLocaleLowerCase('tr').includes('geçmiş') ||
      k.toLocaleLowerCase('tr').includes('önceki')
    );

    const rawName = String(nameKey ? row[nameKey] : (keys[1] ? row[keys[1]] : row[keys[0]]) ?? '').trim();
    if (!rawName || rawName.toLowerCase().startsWith('örnek:')) return;

    const rawOrder = orderKey ? Number(row[orderKey]) : Number(keys[0] ? row[keys[0]] : index + 1);
    const orderNo = !isNaN(rawOrder) && rawOrder > 0 ? Math.floor(rawOrder) : validEntries.length + 1;

    const rawRole = roleKey ? String(row[roleKey] ?? '').trim() : '';
    const rawPrev = prevKey ? Number(row[prevKey]) : 0;

    validEntries.push({
      orderNo,
      name: rawName,
      role: rawRole && defs[rawRole] ? rawRole : undefined,
      prevDays: !isNaN(rawPrev) && rawPrev >= 0 ? rawPrev : 0,
    });
  });

  validEntries.sort((a, b) => a.orderNo - b.orderNo);

  return validEntries.map((entry, idx) => {
    const assignedRole = entry.role || getDefaultRoleForType(personnelType, idx, validEntries.length);
    const def = defs[assignedRole];
    const person: Personnel = {
      id: `p-imp-${Date.now()}-${idx}`,
      orderNo: entry.orderNo,
      name: entry.name,
      role: assignedRole,
      experience: def.exp,
      workloadFactor: def.duty,
      ankaraFactor: def.ankara,
      previousDutyDays: entry.prevDays || 0,
    };
    return normalizeBell429Pilot(person, personnelType, department);
  });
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

