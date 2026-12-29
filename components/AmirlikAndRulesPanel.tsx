import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CalendarX,
  CheckCircle2,
  Download,
  FileText,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import {
  DepartmentType,
  Location,
  Personnel,
  PersonnelType,
  PlanningConditions,
  RosterAssignment,
} from '../types';
import {
  AMIRLIK_COLORS,
  getPersonExcuses,
  isBirimAmiriOrSecondary,
  resolvePersonnelUnit,
  sortPersonnelMasterPool,
  DEFAULT_SEASON_DATES,
} from '../constants/planningConfig';
import {
  buildDateList,
  buildPersonDayStatusMap,
  computeB60AmirlikCoverage,
  detectAnkaraMesaiLeavePeriods,
  evaluateAmirlikCompliance,
  evaluateDbyNoOverlap,
  evaluateExcuseCompliance,
  evaluateTasraStandbyCompliance,
  formatTrDateShort,
  getAllRulesAndInstructions,
} from '../utils/rosterAnalytics';
import { downloadInstructionsWord } from '../utils/wordInstructionsExport';

interface AmirlikAndRulesPanelProps {
  mode: 'AMIRLIK' | 'RULES';
  department: DepartmentType;
  personnelType: PersonnelType;
  conditions: PlanningConditions;
  assignments: RosterAssignment[];
  locations: Location[];
  personnel: Personnel[];
}

const AmirlikAndRulesPanel: React.FC<AmirlikAndRulesPanelProps> = ({
  mode,
  department,
  personnelType,
  conditions,
  assignments,
  locations,
  personnel,
}) => {
  const [isExportingWord, setIsExportingWord] = useState(false);

  const allDates = useMemo(
    () => buildDateList(conditions.startDate || DEFAULT_SEASON_DATES.startDate, conditions.endDate || DEFAULT_SEASON_DATES.endDate),
    [conditions.startDate, conditions.endDate]
  );

  const amirlikCompliance = useMemo(
    () => evaluateAmirlikCompliance(personnel, assignments, locations, allDates, personnelType),
    [personnel, assignments, locations, allDates, personnelType]
  );

  const dbyResult = useMemo(
    () => evaluateDbyNoOverlap(personnel, assignments, locations, allDates),
    [personnel, assignments, locations, allDates]
  );

  const tasraAudit = useMemo(
    () => evaluateTasraStandbyCompliance(personnel, assignments, locations, allDates),
    [personnel, assignments, locations, allDates]
  );

  const excuseResult = useMemo(
    () => evaluateExcuseCompliance(personnel, assignments, locations),
    [personnel, assignments, locations]
  );

  const b60CoverageMap = useMemo(
    () => computeB60AmirlikCoverage(personnel, assignments, locations, allDates, personnelType),
    [personnel, assignments, locations, allDates, personnelType]
  );

  const allSecondaryRows = useMemo(() => {
    const list = sortPersonnelMasterPool(personnel.filter(p => isBirimAmiriOrSecondary(p)));
    const activeRows = list.map(p => {
      const dm = buildPersonDayStatusMap(p.id, assignments, locations);
      let dutyDays = 0;
      let standbyDays = 0;
      let fmiDays = 0;
      let mesaiDays = 0;
      allDates.forEach(d => {
        const k = dm.get(d)?.kind || 'MESAI';
        if (k === 'GOREV') dutyDays++;
        else if (k === 'STANDBY_ANKARA') standbyDays++;
        else if (k === 'FMI') fmiDays++;
        else mesaiDays++;
      });
      return {
        isB60Support: false as const,
        person: p,
        unit: resolvePersonnelUnit(p),
        dutyDays,
        standbyDays,
        fmiDays,
        mesaiDays,
        totalAnkaraDays: standbyDays + mesaiDays,
        b60BudgetDays: 0,
        leaveWeeks:
          conditions.autoDetectLeaveWeeks !== false
            ? detectAnkaraMesaiLeavePeriods(p.id, assignments, locations, allDates, 2)
            : [],
        excuses: getPersonExcuses(p),
      };
    });

    const b60Rows: typeof activeRows extends Array<infer _T>
      ? Array<{
          isB60Support: true;
          person: Personnel;
          unit: string;
          dutyDays: number;
          standbyDays: number;
          fmiDays: number;
          mesaiDays: number;
          totalAnkaraDays: number;
          b60BudgetDays: number;
          leaveWeeks: never[];
          excuses: never[];
        }>
      : never = [];

    b60CoverageMap.forEach(items => {
      items.forEach(item => {
        const syntheticPerson: Personnel = {
          id: item.def.id,
          orderNo: 999,
          name: item.def.name,
          role: 'B360 Pilotu (Görev Planı Yok)',
          experience: 'N/F',
          workloadFactor: 0,
          ankaraFactor: 1,
          amirlik: item.def.amirlik,
          secondaryResponsibilities: [item.def.title],
        };
        b60Rows.push({
          isB60Support: true,
          person: syntheticPerson,
          unit: item.def.unitLabel,
          dutyDays: 0,
          standbyDays: 0,
          fmiDays: 0,
          mesaiDays: item.coveredDays,
          totalAnkaraDays: item.coveredDays,
          b60BudgetDays: item.budgetDays,
          leaveWeeks: [],
          excuses: [],
        });
      });
    });

    return [...activeRows, ...b60Rows];
  }, [personnel, assignments, locations, allDates, conditions.autoDetectLeaveWeeks, b60CoverageMap]);

  const allAutoLeaveEntries = useMemo(() => {
    if (conditions.autoDetectLeaveWeeks === false) return [];
    const entries: Array<{
      person: Personnel;
      unit: string;
      weekStart: string;
      weekEnd: string;
      weekIndex: number;
      maxConsecutiveMesai: number;
      mesaiDaysCount: number;
    }> = [];
    sortPersonnelMasterPool(personnel).forEach(p => {
      const wks = detectAnkaraMesaiLeavePeriods(p.id, assignments, locations, allDates, 2);
      wks.forEach(w => {
        entries.push({
          person: p,
          unit: resolvePersonnelUnit(p),
          weekStart: w.weekStart,
          weekEnd: w.weekEnd,
          weekIndex: w.weekIndex,
          maxConsecutiveMesai: w.maxConsecutiveMesai,
          mesaiDaysCount: w.mesaiDaysCount,
        });
      });
    });
    return entries;
  }, [personnel, assignments, locations, allDates, conditions.autoDetectLeaveWeeks]);

  const rulesCatalog = useMemo(() => getAllRulesAndInstructions(conditions), [conditions]);

  const handleDownloadWord = async () => {
    try {
      setIsExportingWord(true);
      await downloadInstructionsWord({
        department,
        personnelType,
        conditions,
        personnel,
        rulesOverride: rulesCatalog,
      });
    } finally {
      setIsExportingWord(false);
    }
  };

  if (mode === 'AMIRLIK') {
    return (
      <div className="space-y-5">
        {/* 4 Amirlik Ankara Bulundurma Normu Kartları */}
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
          {amirlikCompliance.map(item => (
            <div
              key={item.amirlik}
              className={`p-4 rounded-xl border bg-white ${
                item.members.length === 0
                  ? 'border-slate-200'
                  : item.isCompliant
                  ? 'border-emerald-200'
                  : 'border-amber-300'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-xs font-bold text-slate-900">{item.amirlik}</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    {item.members.length} Havuz Üyesi
                    {item.b60SupportMembers.length > 0 && (
                      <span className="ml-1.5 px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 font-semibold border border-amber-300">
                        +{item.b60SupportMembers.length} B360 ({item.b60SupportMembers.map(b => `${b.coveredDays}/${b.budgetDays}G`).join(', ')})
                      </span>
                    )}
                  </div>
                </div>
                {item.members.length > 0 &&
                  (item.isCompliant ? (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                      <CheckCircle2 className="w-3 h-3" /> Uygun
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-300">
                      <AlertTriangle className="w-3 h-3" /> {item.missingDates.length}G Eksik
                    </span>
                  ))}
              </div>
              <div className="mt-3 pt-2.5 border-t border-slate-100 grid grid-cols-2 gap-2 text-[11px]">
                <div>
                  <span className="text-slate-500 block">Ankara Normu</span>
                  <span className="font-mono font-bold text-slate-900">
                    {item.members.length > 0 ? `${item.coveredDays}/${item.totalDays}G` : '—'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Denge Farkı</span>
                  <span className="font-mono font-bold text-slate-900">
                    {item.members.length > 1 ? `${item.imbalanceDays}G` : '—'}
                  </span>
                </div>
              </div>
            </div>
          ))}
        </div>

        {/* Birim Amirlikleri ve İkincil Sorumlular Özet Tablosu */}
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
          <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Building2 className="w-4 h-4 text-indigo-600" />
                Birim Amirlikleri ve İkincil Sorumlu Personel Dağılımı ({allSecondaryRows.length} Kişi)
              </h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Birim sırası: Bell-429 → T-70 → AT-802. Bu personel kendi filo takviminde normal şekilde yer alır ve Excel’de ayrı “Birim Amirlikleri” sayfasına aktarılır.
              </p>
            </div>
          </div>

          {allSecondaryRows.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              Bu görünümde tanımlı birim amiri veya ikincil sorumluluk sahibi personel bulunmuyor.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse min-w-[960px]">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="py-2.5 px-3 font-semibold">Birim</th>
                    <th className="py-2.5 px-3 font-semibold">Personel Adı</th>
                    <th className="py-2.5 px-3 font-semibold">Birim Amirliği</th>
                    <th className="py-2.5 px-3 font-semibold">Görev / İkincil Unvan</th>
                    <th className="py-2.5 px-3 font-semibold text-center">Katsayı</th>
                    <th className="py-2.5 px-3 font-semibold text-center">Dış Görev</th>
                    <th className="py-2.5 px-3 font-semibold text-center">Ankara Bekleme</th>
                    <th className="py-2.5 px-3 font-semibold text-center">FMİ</th>
                    <th className="py-2.5 px-3 font-semibold text-center">Ankara Mesai</th>
                    <th className="py-2.5 px-3 font-semibold text-center">Toplam Ankara</th>
                    <th className="py-2.5 px-3 font-semibold text-center">İzin Varsayılan</th>
                    <th className="py-2.5 px-3 font-semibold">Mazeretler</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {allSecondaryRows.map(row => (
                    <tr
                      key={row.person.id}
                      className={
                        row.isB60Support
                          ? 'bg-amber-100/90 hover:bg-amber-100'
                          : 'hover:bg-slate-50/70'
                      }
                    >
                      <td className="py-2 px-3 font-semibold text-slate-700 whitespace-nowrap">
                        {row.unit}
                      </td>
                      <td className="py-2 px-3 font-semibold text-slate-900 whitespace-nowrap">
                        <span>{row.person.name}</span>
                        {row.isB60Support && (
                          <span className="ml-2 px-1.5 py-0.5 rounded bg-amber-200 text-amber-950 border border-amber-400 text-[10px] font-bold">
                            B360 · Havuz Dışı
                          </span>
                        )}
                      </td>
                      <td className="py-2 px-3 whitespace-nowrap">
                        {row.person.amirlik ? (
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${AMIRLIK_COLORS[row.person.amirlik]}`}>
                            {row.person.amirlik}
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="py-2 px-3 text-slate-600">
                        <div>{row.person.role}</div>
                        {row.person.secondaryResponsibilities?.[0] && (
                          <div className="text-[10px] text-slate-500">
                            {row.person.secondaryResponsibilities[0]}
                          </div>
                        )}
                      </td>
                      <td className="py-2 px-3 text-center font-mono text-slate-700">
                        {row.isB60Support
                          ? '—'
                          : `${row.person.workloadFactor.toFixed(1)} / ${row.person.ankaraFactor.toFixed(1)}`}
                      </td>
                      <td className="py-2 px-3 text-center font-mono font-semibold text-indigo-700">
                        {row.isB60Support ? '—' : row.dutyDays}
                      </td>
                      <td className="py-2 px-3 text-center font-mono text-amber-700">
                        {row.standbyDays > 0 ? row.standbyDays : '—'}
                      </td>
                      <td className="py-2 px-3 text-center font-mono text-purple-700">
                        {row.isB60Support ? '—' : row.fmiDays}
                      </td>
                      <td className="py-2 px-3 text-center font-mono text-emerald-700">
                        {row.mesaiDays}
                      </td>
                      <td className="py-2 px-3 text-center font-mono font-bold text-slate-900">
                        {row.isB60Support ? (
                          <span title={`Hedef B360 Amirlik Desteği: ${row.b60BudgetDays}G`}>
                            {row.totalAnkaraDays} / {row.b60BudgetDays}G
                          </span>
                        ) : (
                          row.totalAnkaraDays
                        )}
                      </td>
                      <td className="py-2 px-3 text-center">
                        {row.leaveWeeks.length > 0 ? (
                          <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-semibold">
                            {row.leaveWeeks.length} Hafta
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="py-2 px-3 text-[11px] text-red-700">
                        {row.excuses.length > 0
                          ? row.excuses.map(e => `${formatTrDateShort(e.date)}${e.reason ? ` (${e.reason})` : ''}`).join(', ')
                          : <span className="text-slate-400">—</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Taşra 28 Gün Ankara Bekleme Denetimi */}
        {tasraAudit.length > 0 && (
          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200">
              <h3 className="text-sm font-bold text-slate-900">
                Taşra Ekipleri — Ankara Bekleme Dağılım Denetimi
              </h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Belirlenen yedi&apos;nin katsayılarına göre birebir rapor uygulanır (tek blok en fazla 7 gün, ardışık olmayan haftalar halinde dengeli dağılım).
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="py-2.5 px-3 font-semibold">Birim</th>
                    <th className="py-2.5 px-3 font-semibold">Personel</th>
                    <th className="py-2.5 px-3 font-semibold text-center">Toplam Bekleme</th>
                    <th className="py-2.5 px-3 font-semibold text-center">En Uzun Blok</th>
                    <th className="py-2.5 px-3 font-semibold text-center">Ardışık Blok</th>
                    <th className="py-2.5 px-3 font-semibold">Bekleme Haftaları</th>
                    <th className="py-2.5 px-3 font-semibold text-center">Durum</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {tasraAudit.map(item => (
                    <tr key={item.person.id} className="hover:bg-slate-50/70">
                      <td className="py-2 px-3 font-medium text-slate-600">{item.unit}</td>
                      <td className="py-2 px-3 font-semibold text-slate-900">{item.person.name}</td>
                      <td className="py-2 px-3 text-center font-mono font-bold">
                        {item.totalStandbyDays} / {item.targetStandbyDays}G
                      </td>
                      <td className="py-2 px-3 text-center font-mono">{item.maxBlockDays}G</td>
                      <td className="py-2 px-3 text-center">
                        {item.hasConsecutiveBlocks ? (
                          <span className="text-red-700 font-semibold">Var</span>
                        ) : (
                          <span className="text-emerald-700 font-semibold">Yok</span>
                        )}
                      </td>
                      <td className="py-2 px-3 text-[11px] text-slate-600">
                        {item.blocks.length > 0
                          ? item.blocks.map(b => `${formatTrDateShort(b.startDate)} (${b.days}G)`).join(' · ')
                          : '—'}
                      </td>
                      <td className="py-2 px-3 text-center">
                        {item.isCompliant ? (
                          <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold">
                            Uygun
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-bold">
                            Kontrol
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Otomatik Yıllık İzin Aralıkları */}
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
          <div className="px-4 py-3 bg-slate-50 border-b border-slate-200">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <UserCheck className="w-4 h-4 text-amber-600" />
              Otomatik Tespit Edilen “Yıllık İzin Kullanılabilir Aralıklar” ({allAutoLeaveEntries.length})
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Görev, bekleme ve FMİ haricinde takvimde kalan tüm kesintisiz Ankara mesai boşlukları (2, 3, 4, 5, 6, 7+ gün; Koşul 2 taşra personelinin 2×7G Ankara mesaileri dahil) listelenir.
            </p>
          </div>
          {allAutoLeaveEntries.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              En az 2 günlük kesintisiz Ankara mesai boşluğu tespit edilmedi.
            </div>
          ) : (
            <div className="max-h-72 overflow-y-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-slate-50 text-slate-600 sticky top-0 border-b border-slate-200">
                  <tr>
                    <th className="py-2 px-3 font-semibold">Birim</th>
                    <th className="py-2 px-3 font-semibold">Personel</th>
                    <th className="py-2 px-3 font-semibold">Mesai Aralığı</th>
                    <th className="py-2 px-3 font-semibold text-center">Ardışık Mesai</th>
                    <th className="py-2 px-3 font-semibold text-center">Etiket</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {allAutoLeaveEntries.map((entry, i) => (
                    <tr key={`${entry.person.id}-${entry.weekStart}-${i}`} className="hover:bg-slate-50/70">
                      <td className="py-2 px-3 text-slate-600">{entry.unit}</td>
                      <td className="py-2 px-3 font-semibold text-slate-900">{entry.person.name}</td>
                      <td className="py-2 px-3 font-mono text-[11px] text-slate-700">
                        {formatTrDateShort(entry.weekStart)} – {formatTrDateShort(entry.weekEnd)}
                      </td>
                      <td className="py-2 px-3 text-center font-mono font-bold text-amber-800">
                        {entry.maxConsecutiveMesai} Gün
                      </td>
                      <td className="py-2 px-3 text-center">
                        <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-semibold">
                          Yıllık İzin Aralığı
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    );
  }

  // MODE === 'RULES'
  const totalMissingAmirlikDays = amirlikCompliance.reduce((s, a) => s + a.missingDates.length, 0);

  return (
    <div className="space-y-5">
      {/* Üst Başlık ve Word İndirme Butonu */}
      <div className="bg-white rounded-xl border border-slate-200 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <FileText className="w-5 h-5 text-indigo-600" />
            Tüm Talimatlar, Ana Kurallar ve Alt Koşullar
          </h3>
          <p className="text-xs text-slate-500 mt-1">
            Sistemde aktif olan tüm kesin kısıtlar, dengeleme kuralları, Birim Amirlikleri normları, mazeret kuralları ve raporlama standartları.
          </p>
        </div>
        <button
          type="button"
          onClick={handleDownloadWord}
          disabled={isExportingWord}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-bold rounded-xl shadow-sm transition-colors whitespace-nowrap shrink-0"
        >
          <Download className="w-4 h-4" />
          {isExportingWord ? 'Hazırlanıyor...' : 'Tüm Talimatları ve Koşulları İndir (Word)'}
        </button>
      </div>

      {/* Canlı Kural Uyumluluk Özeti */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className={`p-3.5 rounded-xl border bg-white ${totalMissingAmirlikDays === 0 ? 'border-emerald-200' : 'border-amber-300'}`}>
          <div className="text-[11px] font-medium text-slate-500">Birim Amirlikleri Ankara Normu</div>
          <div className="mt-1 flex items-center gap-1.5 text-sm font-bold text-slate-900">
            {totalMissingAmirlikDays === 0 ? (
              <><CheckCircle2 className="w-4 h-4 text-emerald-600" /> Tam Uygun</>
            ) : (
              <><AlertTriangle className="w-4 h-4 text-amber-600" /> {totalMissingAmirlikDays} Gün Eksik</>
            )}
          </div>
        </div>
        <div className={`p-3.5 rounded-xl border bg-white ${dbyResult.isCompliant ? 'border-emerald-200' : 'border-red-300'}`}>
          <div className="text-[11px] font-medium text-slate-500">DBY Çakışma & Katsayı</div>
          <div className="mt-1 flex items-center gap-1.5 text-sm font-bold text-slate-900">
            {dbyResult.isCompliant ? (
              <><CheckCircle2 className="w-4 h-4 text-emerald-600" /> Çakışma Yok</>
            ) : (
              <><AlertTriangle className="w-4 h-4 text-red-600" /> {dbyResult.overlapDates.length} Çakışma</>
            )}
          </div>
        </div>
        <div className={`p-3.5 rounded-xl border bg-white ${excuseResult.isCompliant ? 'border-emerald-200' : 'border-red-300'}`}>
          <div className="text-[11px] font-medium text-slate-500">Pilot Mazeret Tarihleri</div>
          <div className="mt-1 flex items-center gap-1.5 text-sm font-bold text-slate-900">
            {excuseResult.isCompliant ? (
              <><CheckCircle2 className="w-4 h-4 text-emerald-600" /> {excuseResult.totalDefinedExcuses} Kayıt · İhlal Yok</>
            ) : (
              <><AlertTriangle className="w-4 h-4 text-red-600" /> {excuseResult.violations.length} İhlal</>
            )}
          </div>
        </div>
        <div className="p-3.5 rounded-xl border border-slate-200 bg-white">
          <div className="text-[11px] font-medium text-slate-500">Yıllık İzin Aralıkları</div>
          <div className="mt-1 flex items-center gap-1.5 text-sm font-bold text-slate-900">
            <ShieldCheck className="w-4 h-4 text-indigo-600" />
            {allAutoLeaveEntries.length} Aralık Tespit Edildi
          </div>
        </div>
      </div>

      {/* Tanımlı Mazeretler (varsa) */}
      {excuseResult.byPerson.length > 0 && (
        <div className="bg-white rounded-xl border border-red-200 overflow-hidden">
          <div className="px-4 py-3 bg-red-50/70 border-b border-red-200">
            <h4 className="text-xs font-bold text-red-900 flex items-center gap-2">
              <CalendarX className="w-4 h-4 text-red-600" />
              Tanımlı Pilot Mazeretleri ({excuseResult.totalDefinedExcuses} Adet)
            </h4>
          </div>
          <div className="p-4 divide-y divide-slate-100 text-xs">
            {excuseResult.byPerson.map(item => (
              <div key={item.person.id} className="py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <span className="font-semibold text-slate-900">{item.person.name}</span>
                <div className="flex flex-wrap gap-1.5">
                  {item.excuses.map((e, i) => (
                    <span
                      key={`${e.date}-${i}`}
                      className="px-2 py-0.5 rounded bg-red-50 text-red-800 border border-red-200 text-[11px]"
                    >
                      {formatTrDateShort(e.date)}{e.reason ? ` — ${e.reason}` : ''}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Tüm Talimatlar ve Alt Koşullar Tek Düzenli Liste */}
      <div className="space-y-3">
        {rulesCatalog.map(section => (
          <div
            key={section.id}
            className="bg-white rounded-xl border border-slate-200 overflow-hidden"
          >
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="w-6 h-6 rounded-md bg-indigo-600 text-white text-xs font-bold flex items-center justify-center shrink-0">
                  {section.code}
                </span>
                <div>
                  <h4 className="text-xs font-bold text-slate-900">{section.title}</h4>
                  <p className="text-[11px] text-slate-500">{section.summary}</p>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                  {section.category}
                </span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                    section.active
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : 'bg-slate-100 text-slate-500 border-slate-200'
                  }`}
                >
                  {section.active ? 'Aktif' : 'Pasif'}
                </span>
              </div>
            </div>
            <ul className="px-5 py-3 space-y-1.5 text-xs text-slate-700 list-disc list-inside">
              {section.subRules.map((sub, i) => (
                <li key={i} className="leading-relaxed">{sub}</li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );
};

export default AmirlikAndRulesPanel;
