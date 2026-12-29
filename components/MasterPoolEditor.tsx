import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpDown,
  CalendarX,
  Plus,
  Search,
  Shield,
  Trash2,
  X,
} from 'lucide-react';
import {
  AmirlikType,
  DepartmentType,
  FleetDepartment,
  Location,
  Personnel,
  PersonnelType,
  PilotExcuse,
  PlanningConditions,
} from '../types';
import {
  AMIRLIK_COLORS,
  AMIRLIK_LIST,
  DEFAULT_SEASON_DATES,
  MASTER_UNIT_SORT_ORDER,
  ROLE_COLORS,
  getPersonExcuses,
  getRoleDefinitions,
  getTasraStandbyTargetDays,
  isDaireBaskanYardimcisi,
  isPersonnelTasra,
  resolvePersonnelUnit,
  sortPersonnelMasterPool,
} from '../constants/planningConfig';
import { formatTrDateShort } from '../utils/rosterAnalytics';
import { estimateApproxMasterPoolBreakdown } from '../utils/approxTargetEstimator';

interface MasterPoolEditorProps {
  personnel: Personnel[];
  setPersonnel: React.Dispatch<React.SetStateAction<Personnel[]>>;
  personnelType: PersonnelType;
  activeDept: DepartmentType;
  locations?: Location[];
  conditions?: PlanningConditions;
  onUpdateSeasonDates?: (startDate: string, endDate: string) => void;
  onUpdatePersonField: (id: string, field: keyof Personnel, value: unknown) => void;
  onRemovePerson: (id: string) => void;
  newPersonName: string;
  setNewPersonName: (val: string) => void;
  onAddManualPerson: () => void;
  uploadedFileName?: string | null;
}

const MasterPoolEditor: React.FC<MasterPoolEditorProps> = ({
  personnel,
  setPersonnel,
  personnelType,
  activeDept,
  locations = [],
  conditions,
  onUpdateSeasonDates,
  onUpdatePersonField,
  onRemovePerson,
  newPersonName,
  setNewPersonName,
  onAddManualPerson,
  uploadedFileName,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [unitFilter, setUnitFilter] = useState<string>('ALL');
  const [amirlikFilter, setAmirlikFilter] = useState<string>('ALL');
  const [editingExcusePersonId, setEditingExcusePersonId] = useState<string | null>(null);
  const [tasraInputDrafts, setTasraInputDrafts] = useState<Record<string, string>>({});
  const [tasraInvalidWarning, setTasraInvalidWarning] = useState<Record<string, string>>({});

  const roleDefinitions = useMemo(
    () => getRoleDefinitions(personnelType, activeDept),
    [personnelType, activeDept]
  );

  // Sadece liste üyeliği (ilk açılış, ekleme/silme, birim/dosya değişimi) değiştiğinde veya
  // kullanıcı "Sırala" butonuna bastığında sırala; katsayı/görev/amirlik düzenlerken satır sıçramasın.
  const [orderedIds, setOrderedIds] = useState<string[]>(() =>
    sortPersonnelMasterPool(personnel).map(p => p.id)
  );
  const personnelIdsSignature = useMemo(
    () => personnel.map(p => p.id).sort().join('|'),
    [personnel]
  );
  useEffect(() => {
    setOrderedIds(prev => {
      const currentIds = new Set(personnel.map(p => p.id));
      const kept = prev.filter(id => currentIds.has(id));
      const keptSet = new Set(kept);
      const added = sortPersonnelMasterPool(personnel.filter(p => !keptSet.has(p.id))).map(
        p => p.id
      );
      if (kept.length === prev.length && added.length === 0) return prev;
      if (kept.length === 0 || added.length > 1) {
        return sortPersonnelMasterPool(personnel).map(p => p.id);
      }
      return [...kept, ...added];
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [personnelIdsSignature]);

  const handleManualSort = () => {
    setOrderedIds(sortPersonnelMasterPool(personnel).map(p => p.id));
  };

  const sortedPool = useMemo(() => {
    const byId = new Map<string, Personnel>();
    personnel.forEach(p => byId.set(p.id, p));
    const ordered: Personnel[] = [];
    orderedIds.forEach(id => {
      const p = byId.get(id);
      if (p) {
        ordered.push(p);
        byId.delete(id);
      }
    });
    if (byId.size > 0) {
      ordered.push(...sortPersonnelMasterPool(Array.from(byId.values())));
    }
    return ordered;
  }, [personnel, orderedIds]);

  const filteredPool = useMemo(() => {
    const q = searchQuery.trim().toLocaleLowerCase('tr');
    return sortedPool.filter(p => {
      const unit = resolvePersonnelUnit(p);
      if (unitFilter !== 'ALL' && unit !== unitFilter) return false;
      if (amirlikFilter === 'ONLY_AMIRLIK' && !p.amirlik) return false;
      if (amirlikFilter !== 'ALL' && amirlikFilter !== 'ONLY_AMIRLIK' && p.amirlik !== amirlikFilter) {
        return false;
      }
      if (!q) return true;
      return (
        p.name.toLocaleLowerCase('tr').includes(q) ||
        p.role.toLocaleLowerCase('tr').includes(q) ||
        (p.amirlik || '').toLocaleLowerCase('tr').includes(q) ||
        unit.toLocaleLowerCase('tr').includes(q)
      );
    });
  }, [sortedPool, searchQuery, unitFilter, amirlikFilter]);

  const approxSummary = useMemo(
    () =>
      estimateApproxMasterPoolBreakdown({
        personnel: sortedPool,
        locations,
        department: activeDept,
        personnelType,
        conditions: conditions || {},
      }),
    [sortedPool, locations, activeDept, personnelType, conditions]
  );

  const maxTasraMultipleOf7 = Math.max(0, Math.floor(approxSummary.totalSeasonDays / 7) * 7);

  const commitTasraDays = (personId: string, rawVal: string) => {
    const parsed = parseInt(rawVal, 10);
    if (isNaN(parsed) || parsed < 0) {
      setTasraInputDrafts(prev => {
        const next = { ...prev };
        delete next[personId];
        return next;
      });
      setTasraInvalidWarning(prev => {
        const next = { ...prev };
        delete next[personId];
        return next;
      });
      onUpdatePersonField(personId, 'tasraStandbyDays', 0);
      return;
    }
    const clamped = Math.max(0, Math.min(maxTasraMultipleOf7, parsed));
    const snapped = Math.min(maxTasraMultipleOf7, Math.round(clamped / 7) * 7);
    if (parsed !== snapped) {
      setTasraInvalidWarning(prev => ({
        ...prev,
        [personId]: `Yalnızca 7'nin katları girilebilir! ${parsed}G değeri en yakın geçerli değere (${snapped}G · ${snapped / 7} periyot) uyarlandı.`,
      }));
    } else {
      setTasraInvalidWarning(prev => {
        const next = { ...prev };
        delete next[personId];
        return next;
      });
    }
    setTasraInputDrafts(prev => {
      const next = { ...prev };
      delete next[personId];
      return next;
    });
    onUpdatePersonField(personId, 'tasraStandbyDays', snapped);
  };

  const filteredApproxAverages = useMemo(() => {
    const count = filteredPool.length;
    if (count === 0) {
      return {
        count: 0,
        dutyDays: 0,
        ankaraMesaiDays: 0,
        plannedLeaveDays: 0,
        standbyDays: 0,
        fmiDays: 0,
      };
    }
    let duty = 0;
    let mesai = 0;
    let plannedLeave = 0;
    let standby = 0;
    let fmi = 0;
    filteredPool.forEach(p => {
      const item = approxSummary.byPersonId[p.id];
      if (!item) return;
      duty += item.dutyDays;
      mesai += item.ankaraMesaiDays;
      plannedLeave += item.plannedLeaveDays;
      standby += item.standbyDays;
      fmi += item.fmiDays;
    });
    return {
      count,
      dutyDays: Math.round(duty / count),
      ankaraMesaiDays: Math.round(mesai / count),
      plannedLeaveDays: Math.round(plannedLeave / count),
      standbyDays: Math.round(standby / count),
      fmiDays: Math.round(fmi / count),
    };
  }, [filteredPool, approxSummary]);

  const stats = useMemo(() => {
    const unitCounts: Record<string, number> = { 'Bell-429': 0, 'T-70': 0, 'AT-802': 0 };
    let merkezCount = 0;
    let tasraCount = 0;
    let amirlikCount = 0;
    let excuseCount = 0;
    sortedPool.forEach(p => {
      const u = resolvePersonnelUnit(p);
      if (u in unitCounts) unitCounts[u]++;
      if (isPersonnelTasra(p)) tasraCount++;
      else merkezCount++;
      if (p.amirlik) amirlikCount++;
      excuseCount += getPersonExcuses(p).length;
    });
    return { unitCounts, merkezCount, tasraCount, amirlikCount, excuseCount };
  }, [sortedPool]);

  const editingPerson = useMemo(
    () => (editingExcusePersonId ? personnel.find(p => p.id === editingExcusePersonId) || null : null),
    [editingExcusePersonId, personnel]
  );

  const handleUpdateExcuseSlot = (personId: string, slotIndex: number, patch: Partial<PilotExcuse>) => {
    setPersonnel(prev =>
      prev.map(item => {
        if (item.id !== personId) return item;
        const slots: PilotExcuse[] = [
          item.excuses?.[0] ? { ...item.excuses[0] } : { date: '', reason: '' },
          item.excuses?.[1] ? { ...item.excuses[1] } : { date: '', reason: '' },
          item.excuses?.[2] ? { ...item.excuses[2] } : { date: '', reason: '' },
        ];
        slots[slotIndex] = { ...slots[slotIndex], ...patch };
        return { ...item, excuses: slots };
      })
    );
  };

  const handleClearExcuseSlot = (personId: string, slotIndex: number) => {
    handleUpdateExcuseSlot(personId, slotIndex, { date: '', reason: '' });
  };

  const activeStartDate = conditions?.startDate || DEFAULT_SEASON_DATES.startDate;
  const activeEndDate = conditions?.endDate || DEFAULT_SEASON_DATES.endDate;

  return (
    <div className="border border-slate-200 rounded-xl overflow-hidden bg-white">
      {/* Üst Özet Çubuğu */}
      <div className="bg-slate-50 px-4 py-3 border-b border-slate-200 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <div className="text-xs font-bold text-slate-900 flex items-center gap-2 flex-wrap">
              <span>Tek Ana Havuz Listesi ({personnel.length} Kişi)</span>
              <span className="text-[11px] font-medium text-indigo-700 bg-indigo-50 border border-indigo-200 px-2 py-0.5 rounded-full">
                Sıralama: Önce Görev Unvanlılar → Bell-429 → T-70 → AT-802
              </span>
              {uploadedFileName && (
                <span className="font-normal text-slate-500">· {uploadedFileName}</span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-3 mt-1.5 text-[11px] text-slate-600">
              <span>Bell-429: <strong>{stats.unitCounts['Bell-429']}</strong></span>
              <span>T-70: <strong>{stats.unitCounts['T-70']}</strong></span>
              <span>AT-802: <strong>{stats.unitCounts['AT-802']}</strong></span>
              <span className="text-slate-300">|</span>
              <span>Birim Amiri: <strong>{stats.amirlikCount}</strong></span>
              <span>Merkez: <strong>{stats.merkezCount}</strong></span>
              <span>Taşra: <strong>{stats.tasraCount}</strong></span>
              <span>Mazeret: <strong>{stats.excuseCount}</strong></span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <input
              type="text"
              value={newPersonName}
              onChange={e => setNewPersonName(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && onAddManualPerson()}
              placeholder="Manuel personel adı..."
              className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white outline-none focus:border-indigo-500 w-44"
            />
            <button
              type="button"
              onClick={onAddManualPerson}
              disabled={!newPersonName.trim()}
              className="px-3 py-1.5 bg-slate-900 text-white rounded-lg text-xs font-medium hover:bg-slate-800 disabled:opacity-40 flex items-center gap-1 whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" /> Ekle
            </button>
          </div>
        </div>

        {/* Arama, Filtreler ve Sezon / Takribi Dağılım Özeti */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[180px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="İsim, görev, birim veya amirlik ara..."
              className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-200 rounded-lg bg-white outline-none focus:border-indigo-500"
            />
          </div>
          <select
            value={unitFilter}
            onChange={e => setUnitFilter(e.target.value)}
            className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white outline-none focus:border-indigo-500"
          >
            <option value="ALL">Tüm Birimler</option>
            {MASTER_UNIT_SORT_ORDER.map(u => (
              <option key={u} value={u}>{u}</option>
            ))}
          </select>
          <select
            value={amirlikFilter}
            onChange={e => setAmirlikFilter(e.target.value)}
            className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white outline-none focus:border-indigo-500"
          >
            <option value="ALL">Tüm Amirlikler</option>
            <option value="ONLY_AMIRLIK">Sadece Amirlik Üyeleri</option>
            {AMIRLIK_LIST.map(a => (
              <option key={a} value={a}>{a}</option>
            ))}
          </select>
          <button
            type="button"
            onClick={handleManualSort}
            title="Listeyi görev unvanı ve birim sırasına göre yeniden sırala"
            className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 hover:border-indigo-300 transition-colors flex items-center gap-1"
          >
            <ArrowUpDown className="w-3.5 h-3.5 text-slate-500" />
            Sırala
          </button>
          {onUpdateSeasonDates && (
            <div className="flex items-center gap-1.5 bg-white border border-slate-200 rounded-lg px-2 py-1 text-[11px] text-slate-600">
              <span className="font-semibold text-slate-700">Sezon:</span>
              <input
                type="date"
                value={activeStartDate}
                onChange={e => onUpdateSeasonDates(e.target.value, activeEndDate)}
                className="text-[11px] font-mono text-slate-700 bg-transparent outline-none cursor-pointer"
                title="Sezon Başlangıç Tarihi"
              />
              <span className="text-slate-400">–</span>
              <input
                type="date"
                value={activeEndDate}
                onChange={e => onUpdateSeasonDates(activeStartDate, e.target.value)}
                className="text-[11px] font-mono text-slate-700 bg-transparent outline-none cursor-pointer"
                title="Sezon Bitiş Tarihi"
              />
              <span className="ml-1 px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 font-mono font-bold">
                {approxSummary.totalSeasonDays}G
              </span>
            </div>
          )}
        </div>

        {/* Filtrelenen Liste İçin Takribi Ortalama Dağılım Şeridi */}
        {filteredPool.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-white border border-slate-200 text-[11px]">
            <div className="font-semibold text-slate-700">
              Filtrelenen Liste ({filteredApproxAverages.count} Kişi) · Görev Katsayısına Göre Takribi Ort. ({approxSummary.totalSeasonDays}G · Kesin Değildir):
            </div>
            <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums">
              <span className="text-indigo-700">
                Görev: <strong>≈{filteredApproxAverages.dutyDays}G</strong>
              </span>
              <span className="text-sky-700">
                Ankara Mesai: <strong>≈{filteredApproxAverages.ankaraMesaiDays}G</strong>
              </span>
              <span className="text-emerald-700" title="FMİ sonrası oluşan 2–3 günlük tahmini yıllık izin boşlukları">
                Planlı İzin: <strong>≈{filteredApproxAverages.plannedLeaveDays}G</strong>
              </span>
              <span className="text-amber-700">
                Bekleme: <strong>≈{filteredApproxAverages.standbyDays}G</strong>
              </span>
              <span className="text-slate-600">
                FMI: <strong>≈{filteredApproxAverages.fmiDays}G</strong>
              </span>
            </div>
          </div>
        )}

        {filteredPool.some(isPersonnelTasra) && (
          <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-amber-50 border border-amber-300 text-[11px] text-amber-900">
            <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
            <span>
              <strong>Uyarı:</strong> Taşra personeli için <strong>Ankara Bekleme</strong> günü her zaman{' '}
              <strong>7&apos;nin katları</strong> olmalıdır (1 periyot = 7 gün · örn. 7, 14, 21,{' '}
              <strong>28 = 4 periyot</strong>, 35, 42).
            </span>
          </div>
        )}
      </div>

      {/* Tablo */}
      {filteredPool.length === 0 ? (
        <div className="p-8 text-center text-xs text-slate-500">
          Gösterilecek personel bulunamadı.
        </div>
      ) : (
        <div className="max-h-[420px] overflow-auto">
          <table className="w-full text-left text-xs border-collapse min-w-[1160px]">
            <thead className="bg-slate-50 text-slate-600 sticky top-0 z-10 border-b border-slate-200">
              <tr>
                <th className="py-2.5 px-3 font-semibold w-12">#</th>
                <th className="py-2.5 px-3 font-semibold w-28">Birim</th>
                <th className="py-2.5 px-3 font-semibold min-w-[175px]">Personel Adı</th>
                <th className="py-2.5 px-3 font-semibold w-40">Görevi</th>
                <th className="py-2.5 px-3 font-semibold w-44">Birim Amirliği</th>
                <th className="py-2 px-3 font-semibold min-w-[205px] text-center">
                  <div>Katsayılar (Düzenlenebilir)</div>
                  <div className="text-[10px] font-normal text-slate-400">
                    Görev Katsayısı / Ankara Mesai Katsayısı
                  </div>
                </th>
                <th className="py-2 px-3 font-semibold min-w-[260px] text-center">
                  <div>Hedef Gün (Takribi · {approxSummary.totalSeasonDays}G)</div>
                  <div className="text-[10px] font-normal text-slate-400">
                    Görev katsayısına göre yaklaşık dağılım
                  </div>
                </th>
                <th className="py-2 px-3 font-semibold min-w-[200px] text-center">
                  <div>Özellik</div>
                  <div className="text-[10px] font-normal text-amber-700">
                    Taşra: Ankara Bekleme (7&apos;nin katları)
                  </div>
                </th>
                <th className="py-2.5 px-3 font-semibold w-36 text-center">Mazeret (1–3)</th>
                <th className="py-2.5 px-3 font-semibold text-right w-12">Sil</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredPool.map((p, idx) => {
                const unit = resolvePersonnelUnit(p);
                const isDby = isDaireBaskanYardimcisi(p);
                const isTasra = isPersonnelTasra(p);
                const excuses = getPersonExcuses(p);
                const approx = approxSummary.byPersonId[p.id] || {
                  totalSeasonDays: approxSummary.totalSeasonDays,
                  dutyDays: 0,
                  ankaraMesaiDays: approxSummary.totalSeasonDays,
                  plannedLeaveDays: 0,
                  standbyDays: 0,
                  fmiDays: 0,
                  hasStandby: false,
                  isKosul2Tasra: false,
                };
                return (
                  <tr key={p.id} className="hover:bg-slate-50/70">
                    <td className="py-2 px-3 font-mono tabular-nums text-slate-500">
                      {idx + 1}
                    </td>
                    <td className="py-2 px-3">
                      <select
                        value={unit === 'Diğer' ? 'Bell-429' : unit}
                        onChange={e =>
                          onUpdatePersonField(p.id, 'fleetUnit', e.target.value as FleetDepartment)
                        }
                        className={`w-full px-2 py-1 border rounded-md text-[11px] font-semibold outline-none focus:border-indigo-500 ${
                          unit === 'Bell-429'
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                            : unit === 'T-70'
                            ? 'bg-amber-50 text-amber-800 border-amber-200'
                            : unit === 'AT-802'
                            ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                            : 'bg-white text-slate-700 border-slate-200'
                        }`}
                      >
                        {MASTER_UNIT_SORT_ORDER.map(u => (
                          <option key={u} value={u}>{u}</option>
                        ))}
                      </select>
                    </td>
                    <td className="py-2 px-3">
                      <input
                        type="text"
                        value={p.name}
                        onChange={e => onUpdatePersonField(p.id, 'name', e.target.value)}
                        className="w-full px-2 py-1 border border-transparent hover:border-slate-200 focus:border-indigo-500 rounded font-medium text-slate-800 bg-transparent focus:bg-white outline-none"
                      />
                    </td>
                    <td className="py-2 px-3">
                      <select
                        value={p.role}
                        onChange={e => onUpdatePersonField(p.id, 'role', e.target.value)}
                        className={`w-full px-2 py-1 border border-slate-200 rounded-md text-[11px] font-medium bg-white outline-none focus:border-indigo-500 ${
                          ROLE_COLORS[p.role]
                            ? ROLE_COLORS[p.role].split(' ').find(c => c.startsWith('text-')) ||
                              'text-slate-700'
                            : 'text-slate-700'
                        }`}
                      >
                        {Object.keys(roleDefinitions)
                          .filter(
                            role =>
                              role !== 'Öğrenci Pilot' ||
                              activeDept === 'AT-802' ||
                              activeDept === 'TÜMÜ' ||
                              p.role === 'Öğrenci Pilot'
                          )
                          .map(role => (
                            <option key={role} value={role}>{role}</option>
                          ))}
                      </select>
                    </td>
                    <td className="py-2 px-3">
                      <select
                        value={p.amirlik || ''}
                        onChange={e =>
                          onUpdatePersonField(p.id, 'amirlik', e.target.value as AmirlikType | '')
                        }
                        className={`w-full px-2 py-1 border rounded-md text-[11px] font-medium outline-none focus:border-indigo-500 ${
                          p.amirlik && AMIRLIK_COLORS[p.amirlik]
                            ? AMIRLIK_COLORS[p.amirlik]
                            : 'bg-white border-slate-200 text-slate-500'
                        }`}
                      >
                        <option value="">— Yok —</option>
                        {AMIRLIK_LIST.map(a => (
                          <option key={a} value={a}>{a}</option>
                        ))}
                      </select>
                    </td>
                    <td className="py-1.5 px-3">
                      <div className="flex flex-col gap-1 text-[10.5px]">
                        <label
                          className="flex items-center justify-between gap-1.5 cursor-pointer"
                          title="Görev Katsayısını düzenlemek için tıklayın"
                        >
                          <span className="text-slate-600 font-medium whitespace-nowrap">
                            Görev Katsayısı:
                          </span>
                          <input
                            type="number"
                            step="0.1"
                            min="0"
                            max="2"
                            value={p.workloadFactor}
                            onChange={e =>
                              onUpdatePersonField(
                                p.id,
                                'workloadFactor',
                                e.target.value === '' ? 0 : Math.max(0, Number(e.target.value) || 0)
                              )
                            }
                            aria-label={`${p.name} Görev Katsayısı`}
                            className={`w-14 px-1.5 py-0.5 text-center font-mono font-semibold border rounded outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500 ${
                              isDby
                                ? 'bg-rose-50/70 text-rose-700 border-rose-200'
                                : 'bg-white text-slate-800 border-slate-200 hover:border-indigo-300'
                            }`}
                          />
                        </label>
                        <label
                          className="flex items-center justify-between gap-1.5 cursor-pointer"
                          title="Ankara Mesai Katsayısını düzenlemek için tıklayın"
                        >
                          <span className="text-slate-600 font-medium whitespace-nowrap">
                            Ankara Mesai Katsayısı:
                          </span>
                          <input
                            type="number"
                            step="0.1"
                            min="0"
                            max="2"
                            value={p.ankaraFactor}
                            onChange={e =>
                              onUpdatePersonField(
                                p.id,
                                'ankaraFactor',
                                e.target.value === '' ? 0 : Math.max(0, Number(e.target.value) || 0)
                              )
                            }
                            aria-label={`${p.name} Ankara Mesai Katsayısı`}
                            className={`w-14 px-1.5 py-0.5 text-center font-mono font-semibold border rounded outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-500 ${
                              isDby
                                ? 'bg-rose-50/40 text-rose-700 border-rose-200'
                                : 'bg-white text-slate-700 border-slate-200 hover:border-sky-300'
                            }`}
                          />
                        </label>
                      </div>
                    </td>
                    <td
                      className="py-1.5 px-3"
                      title={
                        approx.isKosul2Tasra
                          ? `Koşul 2 Taşra takribi ${approx.totalSeasonDays} gün dağılımı (kesin değildir): 28G Ankara Bekleme + Maks. 14G Ankara Mesai/Planlı İzin; kalan tüm süre kendi taşra görevinde ve FMİ dönüşlerinde (≈${approx.dutyDays}G Görev + ≈${approx.ankaraMesaiDays}G Ankara Mesai + ≈${approx.plannedLeaveDays}G Planlı İzin + ≈${approx.standbyDays}G Bekleme + ≈${approx.fmiDays}G FMI)`
                          : `Görev katsayısına göre takribi ${approx.totalSeasonDays} gün dağılımı (kesin değildir): ≈${approx.dutyDays}G Görev + ≈${approx.ankaraMesaiDays}G Ankara Mesai + ≈${approx.plannedLeaveDays}G Planlı İzin (FMİ sonrası 2–3G boşluklar) + ≈${approx.standbyDays}G Bekleme + ≈${approx.fmiDays}G FMI`
                      }
                    >
                      <div
                        className={`grid grid-cols-2 gap-x-3 gap-y-0.5 text-[10.5px] font-mono tabular-nums border rounded-md px-2.5 py-1 ${
                          approx.isKosul2Tasra
                            ? 'bg-amber-50/60 border-amber-200/90'
                            : 'bg-slate-50/80 border-slate-200/80'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="text-slate-500 font-sans">Görev</span>
                          <strong className="text-indigo-700">≈{approx.dutyDays}G</strong>
                        </div>
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="text-slate-500 font-sans whitespace-nowrap">Ankara Mesai</span>
                          <strong className="text-sky-700">≈{approx.ankaraMesaiDays}G</strong>
                        </div>
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="text-slate-500 font-sans">Bekleme</span>
                          <strong className={approx.standbyDays > 0 ? 'text-amber-700' : 'text-slate-400'}>
                            ≈{approx.standbyDays}G
                          </strong>
                        </div>
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="text-slate-500 font-sans">FMI</span>
                          <strong className="text-slate-600">≈{approx.fmiDays}G</strong>
                        </div>
                        <div
                          className="col-span-2 flex items-center justify-between gap-1.5 border-t border-emerald-200/70 pt-0.5 mt-0.5 text-emerald-800"
                          title="FMİ sonrası oluşan 2–3 günlük tahmini yıllık izin günleri"
                        >
                          <span className="font-sans font-medium whitespace-nowrap">Planlı İzin (FMİ Sonrası)</span>
                          <strong className="text-emerald-700">≈{approx.plannedLeaveDays}G</strong>
                        </div>
                        {approx.isKosul2Tasra && (
                          <div className="col-span-2 text-[9.5px] font-sans font-semibold text-amber-800 border-t border-amber-200/70 pt-0.5 mt-0.5 text-center">
                            Koşul 2 · {getTasraStandbyTargetDays(p)}G Bekleme + Maks. 14G Mesai/İzin
                          </div>
                        )}
                      </div>
                    </td>
                    <td className="py-2 px-3 text-center">
                      <div className="flex flex-col items-center gap-1.5">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => onUpdatePersonField(p.id, 'isTasra', false)}
                            title="Merkez (Ankara) personeli"
                            className={`px-2 py-0.5 rounded text-[10px] font-semibold border transition-colors ${
                              !isTasra
                                ? 'bg-sky-600 text-white border-sky-600'
                                : 'bg-white text-slate-500 border-slate-200 hover:border-sky-300'
                            }`}
                          >
                            Merkez
                          </button>
                          <button
                            type="button"
                            onClick={() => onUpdatePersonField(p.id, 'isTasra', true)}
                            title="Taşra Ekibi (Ankara Bekleme hedef günü düzenlenebilir, varsayılan 28G)"
                            className={`px-2 py-0.5 rounded text-[10px] font-semibold border transition-colors ${
                              isTasra
                                ? 'bg-amber-500 text-white border-amber-500'
                                : 'bg-white text-slate-500 border-slate-200 hover:border-amber-300'
                            }`}
                          >
                            Taşra
                          </button>
                        </div>
                        {isTasra && (() => {
                          const savedDays = getTasraStandbyTargetDays(p);
                          const draftValue = tasraInputDrafts[p.id];
                          const shownValue = draftValue !== undefined ? draftValue : String(savedDays);
                          const draftNum = parseInt(shownValue, 10);
                          const isLiveInvalid =
                            draftValue !== undefined &&
                            draftValue.trim() !== '' &&
                            (isNaN(draftNum) || draftNum < 0 || draftNum % 7 !== 0);
                          const committedWarn = tasraInvalidWarning[p.id];
                          const periods = Math.round(savedDays / 7);
                          return (
                            <div className="flex flex-col items-center gap-1">
                              <div
                                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 ${
                                  isLiveInvalid
                                    ? 'border-red-300 bg-red-50'
                                    : 'border-amber-200 bg-amber-50/90'
                                }`}
                                title="Taşra personeli için Ankara Bekleme hedef günü (her zaman 7'nin katları: 0, 7, 14, 21, 28, 35...)"
                              >
                                <span
                                  className={`text-[10px] font-medium whitespace-nowrap ${
                                    isLiveInvalid ? 'text-red-700' : 'text-amber-800'
                                  }`}
                                >
                                  Ankara Bekleme:
                                </span>
                                <input
                                  type="number"
                                  min={0}
                                  max={maxTasraMultipleOf7}
                                  step={7}
                                  value={shownValue}
                                  onChange={e => {
                                    const raw = e.target.value;
                                    if (raw === '') {
                                      setTasraInputDrafts(prev => ({ ...prev, [p.id]: '' }));
                                      return;
                                    }
                                    const parsed = parseInt(raw, 10);
                                    if (!isNaN(parsed) && parsed >= 0 && parsed <= maxTasraMultipleOf7 && parsed % 7 === 0) {
                                      setTasraInputDrafts(prev => {
                                        const next = { ...prev };
                                        delete next[p.id];
                                        return next;
                                      });
                                      setTasraInvalidWarning(prev => {
                                        const next = { ...prev };
                                        delete next[p.id];
                                        return next;
                                      });
                                      onUpdatePersonField(p.id, 'tasraStandbyDays', parsed);
                                    } else {
                                      setTasraInputDrafts(prev => ({ ...prev, [p.id]: raw }));
                                    }
                                  }}
                                  onBlur={e => commitTasraDays(p.id, e.target.value)}
                                  onKeyDown={e => {
                                    if (e.key === 'Enter') {
                                      commitTasraDays(p.id, (e.target as HTMLInputElement).value);
                                    }
                                  }}
                                  className={`w-12 text-center px-1 py-0.5 border rounded bg-white text-[11px] font-mono font-semibold tabular-nums outline-none ${
                                    isLiveInvalid
                                      ? 'border-red-400 text-red-700 focus:border-red-500'
                                      : 'border-amber-300 text-amber-900 focus:border-amber-500'
                                  }`}
                                />
                                <span
                                  className={`text-[10px] font-medium ${
                                    isLiveInvalid ? 'text-red-700' : 'text-amber-700'
                                  }`}
                                >
                                  G
                                </span>
                              </div>
                              <div className="text-[9.5px] font-medium text-amber-800/90">
                                {periods} Periyot · 7&apos;nin katı
                              </div>
                              {isLiveInvalid && (
                                <div
                                  role="alert"
                                  className="inline-flex items-center gap-1 rounded bg-red-50 border border-red-200 px-1.5 py-0.5 text-[9.5px] font-semibold text-red-700 max-w-[195px] leading-tight"
                                >
                                  <AlertTriangle className="w-3 h-3 shrink-0" />
                                  <span>7&apos;nin katı olmalı (7, 14, 21, 28, 35…)</span>
                                </div>
                              )}
                              {!isLiveInvalid && committedWarn && (
                                <div
                                  role="alert"
                                  className="inline-flex items-center gap-1 rounded bg-amber-100 border border-amber-300 px-1.5 py-0.5 text-[9.5px] font-medium text-amber-900 max-w-[195px] leading-tight"
                                >
                                  <AlertTriangle className="w-3 h-3 shrink-0 text-amber-700" />
                                  <span>{committedWarn}</span>
                                </div>
                              )}
                            </div>
                          );
                        })()}
                      </div>
                    </td>
                    <td className="py-2 px-3 text-center">
                      <button
                        type="button"
                        onClick={() => setEditingExcusePersonId(p.id)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors ${
                          excuses.length > 0
                            ? 'bg-red-50 text-red-700 border-red-200 hover:bg-red-100'
                            : 'bg-white text-slate-600 border-slate-200 hover:border-indigo-300 hover:text-indigo-700'
                        }`}
                      >
                        <CalendarX className="w-3.5 h-3.5" />
                        <span>{excuses.length > 0 ? `${excuses.length}/3 Mazeret` : 'Mazeret Ekle'}</span>
                      </button>
                    </td>
                    <td className="py-2 px-3 text-right">
                      <button
                        type="button"
                        onClick={() => onRemovePerson(p.id)}
                        className="text-slate-400 hover:text-red-600 p-1 transition-colors"
                        title="Listeden çıkar"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Mazeret Düzenleme Modalı (Pilot başına en fazla 3 mazeret) */}
      {editingPerson && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-lg overflow-hidden">
            <div className="px-5 py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <CalendarX className="w-4 h-4 text-red-600" />
                  Mazeret Tarihleri — {editingPerson.name}
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  En fazla 3 mazeret tanımlanabilir. Seçilen tarihlerde kesinlikle görev yazılmaz; personel Ankara’da tutulur.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingExcusePersonId(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3">
              {[0, 1, 2].map(slotIdx => {
                const slot = editingPerson.excuses?.[slotIdx] || { date: '', reason: '' };
                return (
                  <div
                    key={slotIdx}
                    className="p-3 rounded-xl border border-slate-200 bg-slate-50/50 space-y-2"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-slate-700">
                        Mazeret {slotIdx + 1}
                        {slot.date && (
                          <span className="ml-2 text-red-600 font-normal">
                            ({formatTrDateShort(slot.date)})
                          </span>
                        )}
                      </span>
                      {(slot.date || slot.reason) && (
                        <button
                          type="button"
                          onClick={() => handleClearExcuseSlot(editingPerson.id, slotIdx)}
                          className="text-[11px] text-slate-500 hover:text-red-600 font-medium"
                        >
                          Temizle
                        </button>
                      )}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <input
                        type="date"
                        value={slot.date || ''}
                        onChange={e =>
                          handleUpdateExcuseSlot(editingPerson.id, slotIdx, { date: e.target.value })
                        }
                        className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white outline-none focus:border-indigo-500"
                      />
                      <input
                        type="text"
                        value={slot.reason || ''}
                        onChange={e =>
                          handleUpdateExcuseSlot(editingPerson.id, slotIdx, { reason: e.target.value })
                        }
                        placeholder="Örn: Kızımın düğünü var"
                        className="sm:col-span-2 px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white outline-none focus:border-indigo-500"
                      />
                    </div>
                  </div>
                );
              })}

              <div className="flex items-start gap-2 text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2.5">
                <Shield className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                <span>
                  Değişiklikler anında havuza kaydedilir. Takvimde ve Excel raporunda mazeret günleri açıklayıcı etiketle işaretlenir.
                </span>
              </div>
            </div>

            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex justify-end">
              <button
                type="button"
                onClick={() => setEditingExcusePersonId(null)}
                className="px-4 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-semibold"
              >
                Tamam
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default MasterPoolEditor;
