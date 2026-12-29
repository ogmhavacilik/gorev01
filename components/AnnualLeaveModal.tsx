import React, { useMemo, useState } from 'react';
import {
  CalendarCheck2,
  Download,
  Search,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import {
  DepartmentType,
  FleetDepartment,
  Location,
  Personnel,
  PersonnelType,
  PlanningConditions,
  RosterAssignment,
} from '../types';
import { DEFAULT_SEASON_DATES, isBirimAmiriOrSecondary } from '../constants/planningConfig';
import { buildAnnualLeavePlans } from '../utils/annualLeavePlanner';

interface AnnualLeaveModalProps {
  isOpen: boolean;
  onClose: () => void;
  department: DepartmentType;
  personnelType: PersonnelType;
  personnel: Personnel[];
  assignments: RosterAssignment[];
  locations: Location[];
  conditions: PlanningConditions;
  onExportExcel?: () => void;
  isExportingExcel?: boolean;
}

type LeaveModalFilter = 'ALL' | FleetDepartment | 'AMIRLER';

const UNIT_BADGE_CLASS: Record<string, string> = {
  'Bell-429': 'bg-indigo-50 text-indigo-700 border-indigo-200',
  'T-70': 'bg-emerald-50 text-emerald-700 border-emerald-200',
  'AT-802': 'bg-amber-50 text-amber-800 border-amber-200',
  Diğer: 'bg-slate-100 text-slate-700 border-slate-200',
};

export const AnnualLeaveModal: React.FC<AnnualLeaveModalProps> = ({
  isOpen,
  onClose,
  department,
  personnelType,
  personnel,
  assignments,
  locations,
  conditions,
  onExportExcel,
  isExportingExcel = false,
}) => {
  const [unitFilter, setUnitFilter] = useState<LeaveModalFilter>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  const { plans, maxPeriodCount } = useMemo(() => {
    if (!isOpen || personnel.length === 0) {
      return { plans: [], maxPeriodCount: 0 };
    }
    const seasonStart =
      conditions.startDate && conditions.startDate.trim() !== '' ? conditions.startDate : DEFAULT_SEASON_DATES.startDate;
    const seasonEnd =
      conditions.endDate && conditions.endDate.trim() !== '' ? conditions.endDate : DEFAULT_SEASON_DATES.endDate;
    return buildAnnualLeavePlans({
      personnel,
      assignments,
      locations,
      seasonStartDate: seasonStart,
      seasonEndDate: seasonEnd,
    });
  }, [isOpen, personnel, assignments, locations, conditions.startDate, conditions.endDate]);

  const amirCount = useMemo(
    () => plans.filter(pl => isBirimAmiriOrSecondary(pl.person)).length,
    [plans]
  );

  const unitCounts = useMemo(() => {
    const counts: Record<FleetDepartment, number> = {
      'Bell-429': 0,
      'T-70': 0,
      'AT-802': 0,
    };
    plans.forEach(pl => {
      if (pl.unit === 'Bell-429' || pl.unit === 'T-70' || pl.unit === 'AT-802') {
        counts[pl.unit] += 1;
      }
    });
    return counts;
  }, [plans]);

  const filteredPlans = useMemo(() => {
    const q = searchQuery.trim().toLocaleLowerCase('tr');
    return plans.filter(pl => {
      if (unitFilter === 'AMIRLER') {
        if (!isBirimAmiriOrSecondary(pl.person)) return false;
      } else if (unitFilter !== 'ALL') {
        if (pl.unit !== unitFilter) return false;
      }
      if (!q) return true;
      const inName = pl.person.name.toLocaleLowerCase('tr').includes(q);
      const inRole = (pl.person.role || '').toLocaleLowerCase('tr').includes(q);
      const inAmirlik = (pl.person.amirlik || '').toLocaleLowerCase('tr').includes(q);
      const inPeriods = pl.estimatedLeavePeriods.some(per =>
        per.dotRangeText.toLocaleLowerCase('tr').includes(q)
      );
      return inName || inRole || inAmirlik || inPeriods;
    });
  }, [plans, unitFilter, searchQuery]);

  const totalPeriodsVisible = useMemo(
    () => filteredPlans.reduce((sum, pl) => sum + pl.estimatedLeavePeriods.length, 0),
    [filteredPlans]
  );

  const totalUsableLeaveDaysVisible = useMemo(
    () => filteredPlans.reduce((sum, pl) => sum + pl.totalUsableLeaveDays, 0),
    [filteredPlans]
  );

  if (!isOpen) return null;

  const showUnitTabs = department === 'TÜMÜ' || amirCount > 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="annual-leave-modal-title"
    >
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-7xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 bg-slate-900 text-white flex items-start justify-between gap-4 shrink-0">
          <div className="flex items-start gap-3">
            <div className="p-2.5 rounded-xl bg-indigo-500/20 border border-indigo-400/30 text-indigo-200 shrink-0 mt-0.5">
              <CalendarCheck2 className="w-5 h-5" />
            </div>
            <div>
              <h2 id="annual-leave-modal-title" className="text-base font-bold tracking-tight">
                İzin Oluşturma Penceresi — Kişi Bazlı Yıllık İzin Kullanılabilir Listesi
              </h2>
              <p className="text-xs text-slate-300 mt-0.5 leading-relaxed">
                {department === 'TÜMÜ' ? 'Tüm Birimler' : department} · {personnelType} rotasyonu
                tamamlandı. Görev, Ankara bekleme ve FMİ haricinde takvimde kalan tüm kesintisiz
                Ankara mesai boşlukları (2, 3, 4, 5, 6, 7+ gün; Koşul 2 taşra personelinin 2×7G Ankara
                mesaileri dahil) yıllık izin kullanılabilir tarih aralıkları olarak listelenmiştir.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 transition-colors shrink-0"
            aria-label="Pencereyi Kapat"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Filter & Summary Bar */}
        <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex flex-wrap items-center gap-1.5">
            {showUnitTabs && (
              <>
                <button
                  type="button"
                  onClick={() => setUnitFilter('ALL')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                    unitFilter === 'ALL'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  Tümü ({plans.length})
                </button>
                {department === 'TÜMÜ' &&
                  (['Bell-429', 'T-70', 'AT-802'] as FleetDepartment[]).map(u =>
                    unitCounts[u] > 0 ? (
                      <button
                        key={u}
                        type="button"
                        onClick={() => setUnitFilter(u)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                          unitFilter === u
                            ? 'bg-indigo-600 text-white border-indigo-600'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {u} ({unitCounts[u]})
                      </button>
                    ) : null
                  )}
                {amirCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setUnitFilter('AMIRLER')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors flex items-center gap-1 ${
                      unitFilter === 'AMIRLER'
                        ? 'bg-teal-700 text-white border-teal-700'
                        : 'bg-white text-teal-800 border-teal-200 hover:bg-teal-50'
                    }`}
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    Amirler ({amirCount})
                  </button>
                )}
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-3 text-xs text-slate-600">
              <span className="inline-flex items-center gap-1 font-medium">
                <Users className="w-3.5 h-3.5 text-slate-400" />
                {filteredPlans.length} Personel
              </span>
              <span className="text-slate-300">|</span>
              <span className="font-semibold text-indigo-700">
                {totalPeriodsVisible} Tahmini İzin Periyodu (Maks. {maxPeriodCount} periyot/kişi)
              </span>
              <span className="text-slate-300">|</span>
              <span className="font-semibold text-emerald-700">
                Toplam {totalUsableLeaveDaysVisible} Gün Kullanılabilir İzin
              </span>
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder="Personel, görev veya tarih ara..."
                className="pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500 w-56"
              />
            </div>
          </div>
        </div>

        {/* Wide Scrollable Per-Person Table */}
        <div className="flex-1 overflow-auto bg-white">
          <table className="w-full text-left border-collapse">
            <thead className="sticky top-0 z-10 bg-slate-100 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-600">
              <tr>
                <th className="py-2.5 px-3 w-12 text-center border-r border-slate-200">Sıra</th>
                <th className="py-2.5 px-3 w-24 border-r border-slate-200">Birim</th>
                <th className="py-2.5 px-3 min-w-[210px] border-r border-slate-200">
                  Personel Adı / Görevi
                </th>
                <th className="py-2.5 px-3 w-24 text-center border-r border-slate-200">
                  Ankara Mesai
                </th>
                <th className="py-2.5 px-3 w-24 text-center border-r border-slate-200">
                  Periyot
                </th>
                <th className="py-2.5 px-3 w-36 text-center border-r border-slate-200">
                  Toplam Yıllık İzin (Gün)
                </th>
                <th className="py-2.5 px-3">
                  Tahmini Yıllık İzin Kullanılabilir Periyotlar (Tarih Aralıkları)
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-xs">
              {filteredPlans.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-slate-400">
                    Arama veya filtreye uygun personel kaydı bulunamadı.
                  </td>
                </tr>
              ) : (
                filteredPlans.map((plan, idx) => (
                  <tr
                    key={plan.person.id}
                    className={idx % 2 === 0 ? 'bg-white hover:bg-slate-50/80' : 'bg-slate-50/40 hover:bg-slate-100/60'}
                  >
                    <td className="py-3 px-3 text-center font-semibold text-slate-500 border-r border-slate-100 align-top">
                      {idx + 1}
                    </td>
                    <td className="py-3 px-3 border-r border-slate-100 align-top">
                      <span
                        className={`inline-block px-2 py-0.5 rounded-md border text-[11px] font-semibold whitespace-nowrap ${
                          UNIT_BADGE_CLASS[plan.unit] || UNIT_BADGE_CLASS.Diğer
                        }`}
                      >
                        {plan.unit}
                      </span>
                    </td>
                    <td className="py-3 px-3 border-r border-slate-100 align-top">
                      <div className="font-bold text-slate-900">{plan.person.name}</div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        {plan.person.role}
                        {plan.person.amirlik ? ` · ${plan.person.amirlik}` : ''}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-center border-r border-slate-100 align-top">
                      <span className="font-semibold text-slate-800">{plan.ankaraMesaiDays}</span>
                      <span className="text-slate-400"> G</span>
                    </td>
                    <td className="py-3 px-3 text-center border-r border-slate-100 align-top">
                      <span className="inline-flex items-center justify-center px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 font-bold border border-indigo-200">
                        {plan.estimatedLeavePeriods.length} Hafta
                      </span>
                    </td>
                    <td className="py-3 px-3 text-center border-r border-slate-100 align-top">
                      <span
                        className="inline-flex items-center justify-center px-2.5 py-0.5 rounded-md bg-emerald-50 text-emerald-800 font-bold border border-emerald-200 tabular-nums"
                        title={
                          plan.estimatedLeavePeriods.length > 0
                            ? `Periyot günleri toplamı: ${plan.estimatedLeavePeriods
                                .map(p => `${p.mesaiDaysCount}G`)
                                .join(' + ')} = ${plan.totalUsableLeaveDays} Gün`
                            : 'Kullanılabilir izin günü yok'
                        }
                      >
                        {plan.totalUsableLeaveDays} Gün
                      </span>
                      {plan.estimatedLeavePeriods.length > 0 && (
                        <div className="text-[10px] font-mono text-slate-500 mt-1 leading-tight tabular-nums">
                          {plan.estimatedLeavePeriods.map(p => p.mesaiDaysCount).join(' + ')}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 align-top">
                      {plan.estimatedLeavePeriods.length === 0 ? (
                        <span className="text-slate-400 italic">
                          En az 2 günlük kesintisiz Ankara mesai boşluğu tespit edilmedi.
                        </span>
                      ) : (
                        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2">
                          {plan.estimatedLeavePeriods.map(period => (
                            <div
                              key={period.weekKey}
                              className={`px-2.5 py-1.5 rounded-lg border text-[11px] leading-snug ${
                                period.amirlikSafe
                                  ? 'bg-emerald-50/70 border-emerald-200 text-slate-800'
                                  : 'bg-amber-50/80 border-amber-200 text-slate-800'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-bold text-slate-900">
                                  {period.periodNo}. Periyot
                                </span>
                                <span className="text-[10px] font-medium text-slate-600">
                                  {period.mesaiDaysCount}G İzin ({period.mesaiDateRangeText})
                                </span>
                              </div>
                              <div className="text-indigo-900 font-semibold mt-0.5">
                                {period.dotRangeText} tarihleri arası izin kullanabilir
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="text-[11px] text-slate-500">
            Yeşil kutular amirlik normuyla çakışmayan aralıkları, sarı kutular aynı amirlikte diğer
            üyelerle koordineli kullanılması gereken aralıkları gösterir. Bu liste indirilen Excel
            raporunda <strong className="text-slate-700">"Yıllık İzin Kullanım"</strong> sayfasına
            eklenir.
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            {onExportExcel && (
              <button
                type="button"
                onClick={onExportExcel}
                disabled={isExportingExcel}
                className="px-4 py-2 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-300 rounded-lg hover:bg-emerald-100 disabled:opacity-50 transition-colors flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                {isExportingExcel ? 'Excel Hazırlanıyor...' : 'Excel Raporunu İndir'}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="px-5 py-2 text-xs font-bold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 transition-colors"
            >
              Çizelgeyi Görüntüle
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default AnnualLeaveModal;
