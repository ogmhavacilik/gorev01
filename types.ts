export type FleetDepartment = 'AT-802' | 'T-70' | 'Bell-429';
export type DepartmentType = FleetDepartment | 'TÜMÜ';

export type PersonnelType = 'Pilot' | 'Uçuş Teknisyeni';

export type ExperienceLevel = 'Tecrübeli' | 'Yeni' | 'N/F';

export type AmirlikType =
  | 'Harekat Amirliği'
  | 'Personel Amirliği'
  | 'Kalite Amirliği'
  | 'Ekip Planlama Amirliği';

export interface PilotExcuse {
  date: string; // YYYY-MM-DD
  reason: string; // Kısa açıklama (örn: "Kızımın düğünü var")
}

export interface Personnel {
  id: string;
  orderNo: number; // Sıra No
  name: string; // Personel Adı
  role: string; // Görevi
  experience: ExperienceLevel;
  workloadFactor: number; // Görev Katsayısı (0.0 - 2.0)
  ankaraFactor: number; // Ankara Katsayısı (0.0 - 2.0)
  previousDutyDays?: number; // Geçmiş program / önceki dönem görev günü
  targetDutyDays?: number; // Manuel belirlenen hedef görev günü (opsiyonel; boşsa katsayıdan hesaplanır)
  fleetUnit?: FleetDepartment; // Bağlı olduğu hava aracı birimi (Bell-429 / T-70 / AT-802)
  amirlik?: AmirlikType | ''; // Birim Amirliği (Harekat, Personel, Kalite, Ekip Planlama)
  secondaryResponsibilities?: string[]; // Ek ikincil sorumluluklar
  isTasra?: boolean; // Taşra ekibi işareti
  tasraStandbyDays?: number; // Taşra ekibi için özel Ankara Bekleme hedef günü (varsayılan 28)
  isDaireBaskanYrd?: boolean; // Daire Başkan Yardımcısı işareti (görev katsayısı 0.5, çakışma yasak)
  excuses?: PilotExcuse[]; // En fazla 3 mazeret tarihi ve açıklaması (Mazeret 1, 2, 3)
}

export interface FixedAssignmentRule {
  id: string;
  personnelId: string;
  locationId: string;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  includeFmiAfter?: boolean; // Görev bitiminde FMI dinlenme eklensin mi (varsayılan true)
  note?: string;
}

export interface AnkaraPairRule {
  id: string;
  personAId: string;
  personBId: string;
  label?: string;
}

export interface LocationHeadcountOverride {
  id: string;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  count: number; // Bu tarih aralığındaki günlük kişi/pilot sayısı (örn. 3 yerine 2)
}

export interface Location {
  id: string;
  name: string;
  requiredExperienced: number;
  requiredNew: number;
  requiredMixed?: number; // N/F (Bilgi Yok / Karma) günlük ihtiyaç
  rotationDays?: number; // Bölgeye özel görev süresi (örn. Ankara 1/2 Bekleme için 7 gün)
  fleetUnit?: FleetDepartment; // Bölgenin bağlı olduğu hava aracı birimi (Bell-429 / T-70 / AT-802)
  seasonalOverrides?: LocationHeadcountOverride[]; // Tarih aralığına göre geçici günlük personel sayısı değişiklikleri
}

export type Bell429PilotConditionMode = 'KOSUL_1' | 'KOSUL_2';

export interface PlanningConditions {
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  dutyStartDayOfWeek: number; // 0 = Pazar, 1 = Pazartesi, ..., 6 = Cumartesi
  rotationDays: number; // Standart görev süresi (varsayılan 14 gün)
  fmiDays: number; // Görev bitişi FMI dinlenme süresi (varsayılan 5 gün)
  requireAnkaraAfterFmi: boolean; // Her FMI dönüşü Ankara mesai zorunlu
  minAnkaraDaysAfterFmi: number; // FMI sonrası zorunlu minimum Ankara mesai günü
  equalizeStandardPersonnel: boolean; // 1.0 / 1.0 katsayılı (ikincil sorumluluğu olmayan) personele eşit dağılım
  staggeredStart: boolean; // Bindirmeli rotasyon (İlk grup Yeni personel 7 gün)
  protectSpecialRolesOnFirstShift: boolean; // Katsayısı < 1.0 olanlar ilk grupta sahaya çıkmaz
  includePreviousDutyBalance: boolean; // Geçmiş dönem gün dengesini hesaplamaya dahil et
  requireSecondaryRoleAnkaraPresence?: boolean; // İkincil görevi olanlarda en az 1 kişi Ankara mesai zorunlu
  requireTechMaintenanceAnkaraRotation?: boolean; // Bakım Yönetimi / Yer Destek / Takımhane içinde en az 1 kişi Ankara'da devir daim
  enforceAmirlikAnkaraNorm?: boolean; // 4 amirlikte her zaman en az 1 kişi Ankara'da (Bekleme veya Mesai)
  enforceDbyNoOverlap?: boolean; // İki Daire Başkan Yardımcısı aynı anda görevde olamaz
  enforceBell429HealthNoOverlap?: boolean; // Sağlık durumu kısıtlı ikili (Bora Koç & Sabri Aksoy) 429'da aynı anda görev yapamaz
  enforceTasra28DayStandby?: boolean; // Taşra ekipleri 6 ayda toplam 28G Ankara bekleme (max 7G, ardışık olmayan)
  enforceTasraMandatoryCoverageAndEqualDuty?: boolean; // Zorunlu & kilitli: her taşra üssünde en az 1 taşra pilotu ve tüm taşra pilotlarında eşit dış görev günü
  autoDetectLeaveWeeks?: boolean; // Haftada 4 günden az (1-3G) mesai = İzin Varsayılan Hafta
  bell429PilotConditionMode?: Bell429PilotConditionMode; // Bell-429 Pilot/Teknisyen Koşul 1 vs Koşul 2
  bell429StandbyPersonnelIds?: string[]; // Bell-429 Ankara 1 & 2 Bekleme için seçilen ekip ID'leri
  bell429TechSupport4DayFmi?: boolean; // Bell-429 İzmir/Antalya 5 gün destekleme sonrası 4 gün FMI ve Pazartesi mesaiye katılım
  fixedAssignments?: FixedAssignmentRule[]; // Manuel sabitlenmiş görev tarihleri ve yerleri
  ankaraPairRules?: AnkaraPairRule[]; // İki kişiden en az biri her gün Ankara'da olacak kuralları
}

export type AssignmentType = 'GOREV' | 'FMI' | 'ANKARA';

export interface RosterAssignment {
  id?: string;
  startDate: string; // YYYY-MM-DD
  endDate: string;   // YYYY-MM-DD
  locationId?: string;
  personnelId: string;
  type?: AssignmentType;
  isSupportDuty?: boolean; // Bell-429 Dış Görev Destekleme (İzmir / Antalya 5 günlük destekleme)
  isFixed?: boolean; // Kullanıcı tarafından sabitlenen görev ataması
  note?: string;
}

export interface FMIPostponement {
  id: string;
  personnelId: string;
  originalFmiDate: string;
  daysDeferred: number;
  reason: 'ANKARA_MESAI' | 'EKSTRA_GOREV';
  extraTaskLocation?: string;
  note?: string;
}

export interface WorkloadStat {
  personnelId: string;
  personnelName: string;
  dutyDays: number;
  ankaraDays: number;
  weightedScore: number;
}

export interface GenerationProgress {
  percent: number;
  stage: string;
  elapsedSeconds: number;
}

export interface YoklamaSourceRecord {
  externalKey: string;
  orderNo: number;
  name: string;
  department: DepartmentType;
  personnelType: PersonnelType;
  rawFleetRole: string;
  mappedRole: string;
}

export interface YoklamaSourceStatus {
  sourceType: PersonnelType;
  url: string;
  connected: boolean;
  hasRows: boolean;
  rowCount: number;
  sheetTitle?: string;
  requiresAuth?: boolean;
  apiMessage?: string;
  error?: string;
}

export interface YoklamaSyncResponse {
  syncedAt: string;
  records: YoklamaSourceRecord[];
  sources: {
    pilot: YoklamaSourceStatus;
    technician: YoklamaSourceStatus;
  };
}