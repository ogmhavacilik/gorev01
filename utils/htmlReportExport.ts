import { FleetDepartment, Location } from '../types';
import {
  getPersonExcuses,
  getRegionsForDepartment,
  getShortLocationCode,
  isBell429StandbyRegion,
  resolveLocationFleetUnit,
  resolvePersonnelUnit,
} from '../constants/planningConfig';
import { ExcelPersonStat, ExportStatisticsParams } from './excelStatisticsExport';
import { detectPostFmiLeaveDates } from './rosterAnalytics';
import { buildWeeklyPlanRows } from './weeklyPlanBuilder';

type UnitLabel = FleetDepartment | 'Diğer';
const UNIT_DISPLAY_ORDER: UnitLabel[] = ['AT-802', 'T-70', 'Bell-429', 'Diğer'];
const getUnitRank = (unit: UnitLabel): number => {
  const idx = UNIT_DISPLAY_ORDER.indexOf(unit);
  return idx >= 0 ? idx : 99;
};
const UNIT_HTML_CLASS: Record<UnitLabel, string> = {
  'AT-802': 'unit-at802',
  'T-70': 'unit-t70',
  'Bell-429': 'unit-bell429',
  Diğer: 'unit-diger',
};

interface EnrichedStat extends ExcelPersonStat {
  resolvedUnit: UnitLabel;
  plannedLeaveDaysVal: number;
  netAnkaraDaysVal: number;
  postFmiDateSet: Set<string>;
  excuseDateSet: Set<string>;
}

const escapeHtml = (str: string): string =>
  str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

export const downloadStatisticsReportHtml = ({
  department,
  personnelType,
  locations,
  fieldLocations,
  hasStandbyLocations,
  hasSupportDuties,
  ankaraLabel,
  standbyBarLabel,
  supportBarLabel = 'Bell-429 Dış Görev Destekleme',
  seasonStartDate,
  seasonEndDate,
  seasonRangeLabel,
  totalSeasonDays,
  dutyStartDayOfWeek = 4,
  personnelStats,
  getDaysDiff,
  formatDateRange,
  rawPersonnel,
}: ExportStatisticsParams): void => {
  const isAllUnits = department === 'TÜMÜ';
  const deptDisplayLabel = isAllUnits ? 'Tüm Birimler' : department;

  // Date sequence across season (built early so post-FMI leave gaps can be derived when needed)
  const allDates: string[] = [];
  {
    let minD = seasonStartDate ? new Date(seasonStartDate + 'T00:00:00Z') : null;
    let maxD = seasonEndDate ? new Date(seasonEndDate + 'T00:00:00Z') : null;
    if (minD && isNaN(minD.getTime())) minD = null;
    if (maxD && isNaN(maxD.getTime())) maxD = null;
    personnelStats.forEach(p => {
      p.assignments.forEach(a => {
        const s = new Date(a.startDate + 'T00:00:00Z');
        const e = new Date(a.endDate + 'T00:00:00Z');
        if (!isNaN(s.getTime()) && (!minD || s < minD)) minD = s;
        if (!isNaN(e.getTime()) && (!maxD || e > maxD)) maxD = e;
      });
    });
    if (minD && maxD) {
      const cur = new Date(minD);
      while (cur <= maxD && allDates.length < 400) {
        allDates.push(cur.toISOString().split('T')[0]);
        cur.setUTCDate(cur.getUTCDate() + 1);
      }
    }
  }

  const excuseDatesByPerson = new Map<string, Set<string>>();
  (rawPersonnel || []).forEach(rp => {
    const set = new Set<string>();
    getPersonExcuses(rp).forEach(exc => set.add(exc.date));
    excuseDatesByPerson.set(rp.id, set);
  });

  const enriched: EnrichedStat[] = personnelStats.map(p => {
    const excuseDateSet = excuseDatesByPerson.get(p.id) || new Set<string>();
    const resolvedUnit = p.unit || resolvePersonnelUnit({ id: p.id, fullName: p.fullName });
    const isAt802 = resolvedUnit === 'AT-802';
    const postFmiDateSet = isAt802
      ? new Set<string>()
      : p.plannedLeaveDates
      ? new Set(p.plannedLeaveDates)
      : detectPostFmiLeaveDates(
          p.id,
          p.assignments,
          locations,
          allDates,
          excuseDateSet,
          resolvedUnit
        ).dateSet;
    const hasPreSplit = typeof p.plannedLeaveDays === 'number';
    const grossAnk = Math.max(
      0,
      totalSeasonDays -
        p.dutyDays -
        p.supportDutyDays -
        p.fmiDays -
        (hasStandbyLocations ? p.ankaraStandbyDays : 0)
    );
    const plannedLeaveDaysVal = isAt802
      ? grossAnk
      : hasPreSplit
      ? p.plannedLeaveDays!
      : Math.min(p.ankaraDays, postFmiDateSet.size);
    const netAnkaraDaysVal = isAt802
      ? grossAnk
      : hasPreSplit
      ? p.ankaraDays
      : Math.max(0, p.ankaraDays - plannedLeaveDaysVal);
    const totalDaysVal = isAt802
      ? p.dutyDays + p.supportDutyDays + p.ankaraStandbyDays + p.fmiDays + netAnkaraDaysVal
      : p.totalDays;
    return {
      ...p,
      resolvedUnit,
      totalDays: totalDaysVal,
      plannedLeaveDaysVal,
      netAnkaraDaysVal,
      postFmiDateSet,
      excuseDateSet,
    };
  });

  const ordered = [...enriched].sort((a, b) => {
    if (isAllUnits) {
      const ur = getUnitRank(a.resolvedUnit) - getUnitRank(b.resolvedUnit);
      if (ur !== 0) return ur;
    }
    return a.orderNo - b.orderNo;
  });

  const byDuty = [...enriched].sort((a, b) => {
    if (isAllUnits) {
      const ur = getUnitRank(a.resolvedUnit) - getUnitRank(b.resolvedUnit);
      if (ur !== 0) return ur;
    }
    return b.dutyDays - a.dutyDays || a.orderNo - b.orderNo;
  });

  // Compute unit spans for Sheet 1 vertical merge
  const unitSpanByIdx = new Map<number, number>();
  const unitDividerIdxSet = new Set<number>();
  if (isAllUnits && ordered.length > 0) {
    let runStart = 0;
    for (let i = 1; i <= ordered.length; i++) {
      if (i === ordered.length || ordered[i].resolvedUnit !== ordered[runStart].resolvedUnit) {
        unitSpanByIdx.set(runStart, i - runStart);
        if (runStart > 0) unitDividerIdxSet.add(runStart);
        runStart = i;
      }
    }
  }

  // Totals for Sheet 1
  const locTotals = fieldLocations.map(loc => {
    let periods = 0;
    let days = 0;
    ordered.forEach(p => {
      const items = p.assignments.filter(
        a => a.type === 'GOREV' && !a.isSupportDuty && a.locationId === loc.id
      );
      periods += items.length;
      days += items.reduce((s, a) => s + getDaysDiff(a.startDate, a.endDate), 0);
    });
    return { id: loc.id, periods, days };
  });

  const sumDutyP = ordered.reduce((s, p) => s + p.dutyPeriods, 0);
  const sumDutyD = ordered.reduce((s, p) => s + p.dutyDays, 0);
  const sumSupP = ordered.reduce((s, p) => s + p.supportDutyPeriods, 0);
  const sumSupD = ordered.reduce((s, p) => s + p.supportDutyDays, 0);
  const sumSbP = ordered.reduce((s, p) => s + p.ankaraStandbyPeriods, 0);
  const sumSbD = ordered.reduce((s, p) => s + p.ankaraStandbyDays, 0);
  const sumFmiP = ordered.reduce((s, p) => s + p.fmiPeriods, 0);
  const sumFmiD = ordered.reduce((s, p) => s + p.fmiDays, 0);
  const sumPlanD = ordered.reduce((s, p) => s + p.plannedLeaveDaysVal, 0);
  const sumAnkD = ordered.reduce((s, p) => s + p.netAnkaraDaysVal, 0);
  const sumTotD = ordered.reduce((s, p) => s + p.totalDays, 0);

  // Build SVG Stacked Bar Chart for Sheet 3
  const svgW = Math.max(920, byDuty.length * 56 + 130);
  const svgH = 440;
  const padL = 56;
  const padR = 24;
  const padT = isAllUnits ? 42 : 32;
  const padB = 130;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;
  const maxY = Math.max(totalSeasonDays, 1);

  const gridLines: string[] = [];
  const step = maxY > 160 ? 50 : 25;
  for (let yv = 0; yv <= maxY; yv += step) {
    const y = padT + plotH - (yv / maxY) * plotH;
    gridLines.push(
      `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${svgW - padR}" y2="${y.toFixed(1)}" stroke="#e2e8f0" stroke-dasharray="3 3"/>` +
        `<text x="${padL - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="#64748b" font-family="monospace">${yv}</text>`
    );
  }
  gridLines.push(
    `<line x1="${padL}" y1="${padT}" x2="${svgW - padR}" y2="${padT}" stroke="#cbd5e1"/>` +
      `<text x="${padL - 8}" y="${padT + 4}" text-anchor="end" font-size="11" font-weight="700" fill="#0f172a" font-family="monospace">${maxY}</text>`
  );

  const slotW = plotW / Math.max(byDuty.length, 1);
  const barW = Math.min(38, Math.max(16, slotW * 0.65));

  const unitGroupOverlaysSvg: string[] = [];
  if (isAllUnits && byDuty.length > 0) {
    let uStart = 0;
    for (let i = 1; i <= byDuty.length; i++) {
      if (i === byDuty.length || byDuty[i].resolvedUnit !== byDuty[uStart].resolvedUnit) {
        const unitName = byDuty[uStart].resolvedUnit;
        const x1 = padL + uStart * slotW;
        const x2 = padL + i * slotW;
        const midX = (x1 + x2) / 2;
        if (uStart > 0) {
          unitGroupOverlaysSvg.push(
            `<line x1="${x1.toFixed(1)}" y1="${padT - 18}" x2="${x1.toFixed(1)}" y2="${(padT + plotH).toFixed(1)}" stroke="#64748b" stroke-width="1.5" stroke-dasharray="5 4"/>`
          );
        }
        unitGroupOverlaysSvg.push(
          `<text x="${midX.toFixed(1)}" y="${(padT - 10).toFixed(1)}" text-anchor="middle" font-size="12" font-weight="700" fill="#1e293b" font-family="sans-serif">${escapeHtml(unitName)} (${i - uStart})</text>`
        );
        uStart = i;
      }
    }
  }

  const barsSvg = byDuty
    .map((p, idx) => {
      const x = padL + idx * slotW + (slotW - barW) / 2;
      let curY = padT + plotH;
      const segs: Array<{ val: number; color: string; label: string }> = [
        { val: p.dutyDays, color: '#4f46e5', label: 'Dış Görev Günü' },
        ...(hasSupportDuties
          ? [{ val: p.supportDutyDays, color: '#0891b2', label: supportBarLabel }]
          : []),
        ...(hasStandbyLocations
          ? [{ val: p.ankaraStandbyDays, color: '#d97706', label: standbyBarLabel }]
          : []),
        { val: p.fmiDays, color: '#9333ea', label: 'FMI Dinlenme' },
        { val: p.plannedLeaveDaysVal, color: '#10b981', label: 'Tahmini Yıllık İzin (FMİ Sonrası)' },
        { val: p.netAnkaraDaysVal, color: '#0ea5e9', label: ankaraLabel },
      ];
      const titlePrefix = isAllUnits ? `${p.resolvedUnit} · ` : '';
      const rects = segs
        .filter(s => s.val > 0)
        .map(s => {
          const h = (s.val / maxY) * plotH;
          curY -= h;
          return `<rect x="${x.toFixed(1)}" y="${curY.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" fill="${s.color}"><title>${escapeHtml(titlePrefix + p.fullName)} · ${escapeHtml(s.label)}: ${s.val} Gün</title></rect>`;
        })
        .join('');

      const shortName = p.fullName.split(' ').slice(-1)[0];
      const lx = x + barW / 2;
      const ly = padT + plotH + 12;
      const textLbl = `<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" transform="rotate(-40 ${lx.toFixed(1)} ${ly.toFixed(1)})" text-anchor="end" font-size="10.5" fill="#334155" font-family="sans-serif">${escapeHtml(shortName)}</text>`;
      return rects + textLbl;
    })
    .join('');

  const sheet1RowsHtml = ordered
    .map((p, idx) => {
      const locCells = fieldLocations
        .map(loc => {
          const items = p.assignments.filter(
            a => a.type === 'GOREV' && !a.isSupportDuty && a.locationId === loc.id
          );
          const days = items.reduce((s, a) => s + getDaysDiff(a.startDate, a.endDate), 0);
          return `<td class="num ${items.length ? '' : 'muted'}">${items.length}</td><td class="num bold ${days ? '' : 'muted'}">${days}</td>`;
        })
        .join('');
      const supportCells = hasSupportDuties
        ? `<td class="num ${p.supportDutyPeriods ? 'cyan' : 'muted'}">${p.supportDutyPeriods}</td><td class="num bold ${p.supportDutyDays ? 'cyan' : 'muted'}">${p.supportDutyDays}</td>`
        : '';
      const standbyCells = hasStandbyLocations
        ? `<td class="num amber">${p.ankaraStandbyPeriods}</td><td class="num bold amber">${p.ankaraStandbyDays}</td>`
        : '';

      const unitSpan = unitSpanByIdx.get(idx);
      const unitCellHtml = isAllUnits && unitSpan
        ? `<td rowspan="${unitSpan}" class="unit-col ${UNIT_HTML_CLASS[p.resolvedUnit]}">${escapeHtml(p.resolvedUnit)}</td>`
        : '';
      const rowClasses = [
        idx % 2 === 1 ? 'zebra' : '',
        unitDividerIdxSet.has(idx) ? 'unit-divider' : '',
      ]
        .filter(Boolean)
        .join(' ');

      return `
        <tr class="${rowClasses}">
          <td class="center muted">${p.orderNo}</td>
          ${unitCellHtml}
          <td class="bold nowrap">${escapeHtml(p.fullName)}</td>
          <td class="nowrap role">${escapeHtml(p.role)}</td>
          ${locCells}
          <td class="num bold indigo">${p.dutyPeriods}</td>
          <td class="num bold indigo">${p.dutyDays}</td>
          ${supportCells}
          ${standbyCells}
          <td class="num purple">${p.fmiPeriods}</td>
          <td class="num bold purple">${p.fmiDays}</td>
          <td class="num bold emerald">${p.plannedLeaveDaysVal}</td>
          <td class="num bold sky">${p.netAnkaraDaysVal}</td>
          <td class="num bold total-col">${p.totalDays}</td>
        </tr>`;
    })
    .join('');

  const sheet3SummaryRowsHtml = isAllUnits
    ? byDuty
        .map((p, idx) => `
          <tr class="${idx % 2 === 1 ? 'zebra' : ''}">
            <td class="center bold ${UNIT_HTML_CLASS[p.resolvedUnit]}">${escapeHtml(p.resolvedUnit)}</td>
            <td class="bold nowrap">${escapeHtml(p.fullName)}</td>
            <td class="num bold indigo">${p.dutyDays}</td>
            ${hasSupportDuties ? `<td class="num bold cyan">${p.supportDutyDays}</td>` : ''}
            ${hasStandbyLocations ? `<td class="num bold amber">${p.ankaraStandbyDays}</td>` : ''}
            <td class="num bold purple">${p.fmiDays}</td>
            <td class="num bold emerald">${p.plannedLeaveDaysVal}</td>
            <td class="num bold sky">${p.netAnkaraDaysVal}</td>
            <td class="num bold total-col">${p.totalDays}</td>
          </tr>`)
        .join('')
    : '';

  const sheet2RowsHtml = ordered
    .flatMap(p =>
      [...p.assignments]
        .sort((a, b) => a.startDate.localeCompare(b.startDate))
        .map(a => {
          const loc = locations.find(l => l.id === a.locationId);
          const days = getDaysDiff(a.startDate, a.endDate);
          const isStandby =
            (department === 'Bell-429' || department === 'TÜMÜ') &&
            a.locationId &&
            isBell429StandbyRegion({ id: a.locationId });
          const isSupport = Boolean(a.isSupportDuty);
          const typeClass =
            a.type === 'FMI' ? 'purple' : isStandby ? 'amber' : isSupport ? 'cyan' : 'indigo';
          const typeText =
            a.type === 'FMI'
              ? 'FMI Dinlenme'
              : isStandby
              ? standbyBarLabel
              : isSupport
              ? supportBarLabel
              : 'Dış Görev';
          const unitCellHtml = isAllUnits
            ? `<td class="center bold ${UNIT_HTML_CLASS[p.resolvedUnit]}">${escapeHtml(p.resolvedUnit)}</td>`
            : '';
          return `
            <tr>
              <td class="center muted">${p.orderNo}</td>
              ${unitCellHtml}
              <td class="bold nowrap">${escapeHtml(p.fullName)}</td>
              <td class="nowrap role">${escapeHtml(p.role)}</td>
              <td class="bold ${typeClass}">${escapeHtml(typeText)}</td>
              <td class="nowrap">${escapeHtml(loc ? loc.name : a.type === 'FMI' ? 'FMI' : ankaraLabel)}</td>
              <td class="mono nowrap">${escapeHtml(formatDateRange(a.startDate, a.endDate))}</td>
              <td class="mono center">${a.startDate}</td>
              <td class="mono center">${a.endDate}</td>
              <td class="num bold">${days}</td>
            </tr>`;
        })
    )
    .join('');

  // Month grouping for Sayfa 4 grid

  const monthSpans: Array<{ label: string; count: number }> = [];
  allDates.forEach(dt => {
    const d = new Date(dt + 'T00:00:00Z');
    const lbl = d.toLocaleDateString('tr-TR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    const prev = monthSpans[monthSpans.length - 1];
    if (prev && prev.label === lbl) prev.count += 1;
    else monthSpans.push({ label: lbl, count: 1 });
  });

  const locNameMap = new Map<string, string>();
  const locColorIdxMap = new Map<string, number>();
  locations.forEach((l, i) => {
    locNameMap.set(l.id, l.name);
    locColorIdxMap.set(l.id, i % 6);
  });

  interface HtmlUnitSlice {
    unitLabel: string;
    rows: EnrichedStat[];
    sliceLocations: Location[];
    sliceFieldLocations: Location[];
    sliceHasStandby: boolean;
  }

  const unitSlices: HtmlUnitSlice[] = isAllUnits
    ? UNIT_DISPLAY_ORDER.map((unitName): HtmlUnitSlice | null => {
        const rows = ordered.filter(r => r.resolvedUnit === unitName);
        if (rows.length === 0) return null;
        const nativeIds =
          unitName === 'Diğer'
            ? new Set<string>()
            : new Set(getRegionsForDepartment(unitName, personnelType).map(l => l.id));
        const sliceFieldLocs = fieldLocations.filter(l => {
          if (unitName === 'Diğer') return false;
          if (l.fleetUnit) return l.fleetUnit === unitName;
          return resolveLocationFleetUnit(l, department) === unitName || nativeIds.has(l.id);
        });
        const sliceStandbyLocs = locations.filter(
          l => isBell429StandbyRegion(l) && unitName === 'Bell-429'
        );
        const finalFieldLocs = sliceFieldLocs;
        return {
          unitLabel: unitName,
          rows,
          sliceLocations: [...finalFieldLocs, ...sliceStandbyLocs],
          sliceFieldLocations: finalFieldLocs,
          sliceHasStandby: unitName === 'Bell-429' && sliceStandbyLocs.length > 0,
        };
      }).filter((s): s is HtmlUnitSlice => s !== null)
    : [
        {
          unitLabel: department,
          rows: ordered,
          sliceLocations: locations,
          sliceFieldLocations: fieldLocations,
          sliceHasStandby: hasStandbyLocations,
        },
      ];

  const gridCardsHtml =
    allDates.length > 0
      ? unitSlices
          .map(slice => {
            const dailyFieldCounts = new Array<number>(allDates.length).fill(0);
            const sliceGridRowsHtml = slice.rows
              .map((p, rIdx) => {
                const cells = allDates
                  .map((dt, dIdx) => {
                    const a = p.assignments.find(item => dt >= item.startDate && dt <= item.endDate);
                    const d = new Date(dt + 'T00:00:00Z');
                    const isWk = d.getUTCDay() === 0 || d.getUTCDay() === 6;
                    if (!a) {
                      if (p.excuseDateSet.has(dt)) {
                        return `<td class="gcell gmaz" title="Mazeret / İzinli (${dt})">MAZ</td>`;
                      }
                      if (p.postFmiDateSet.has(dt)) {
                        return `<td class="gcell gizin" title="Tahmini Yıllık İzin (FMİ Sonrası) (${dt})">İZİN</td>`;
                      }
                      return `<td class="gcell ${isWk ? 'gwk' : 'gank'}">·</td>`;
                    }
                    if (a.type === 'FMI') {
                      return `<td class="gcell gfmi" title="FMI (${dt})">FMI</td>`;
                    }
                    dailyFieldCounts[dIdx] += 1;
                    const locName = (a.locationId && locNameMap.get(a.locationId)) || 'GÖR';
                    const low = locName.toLocaleLowerCase('tr');
                    if (a.isSupportDuty) {
                      const code = `${getShortLocationCode(locName)}*`;
                      return `<td class="gcell gsup" title="${escapeHtml(locName)} (${escapeHtml(supportBarLabel)}) (${dt})">${escapeHtml(code)}</td>`;
                    }
                    if (a.locationId && isBell429StandbyRegion({ id: a.locationId, name: locName })) {
                      const code = low.includes('1') ? 'AB1' : low.includes('2') ? 'AB2' : 'AB';
                      return `<td class="gcell gsb" title="${escapeHtml(locName)} (${dt})">${code}</td>`;
                    }
                    const code = getShortLocationCode(locName);
                    const cIdx = (a.locationId && locColorIdxMap.get(a.locationId)) ?? 0;
                    return `<td class="gcell gloc-${cIdx}" title="${escapeHtml(locName)} (${dt})">${escapeHtml(code)}</td>`;
                  })
                  .join('');
                return `<tr class="${rIdx % 2 === 1 ? 'zebra' : ''}">
                  <td class="center muted sticky-col1">${p.orderNo}</td>
                  <td class="bold nowrap sticky-col2">${escapeHtml(p.fullName)}</td>
                  <td class="nowrap role">${escapeHtml(p.role)}</td>
                  ${cells}
                </tr>`;
              })
              .join('');

            const isAt802Slice =
              slice.unitLabel === 'AT-802' || (!isAllUnits && department === 'AT-802');
            const at802NoteText =
              'AT802 personellerinin Ankara mesaideki alanları tahmini izne dönüştürülebilir sayı olarak değerlendirilebilir.';
            const gridCardTitle = isAllUnits
              ? `Sayfa 4 · ${escapeHtml(slice.unitLabel)} · Program Takvimi (Günlük Grid · ${slice.rows.length} Personel) — ${
                  isAt802Slice
                    ? 'Tahmini İzin: Ankara Mesaide kalan toplam gün sayısı'
                    : 'İZİN: Tahmini Yıllık İzin (FMİ Sonrası)'
                } · ·: ${escapeHtml(ankaraLabel)}`
              : `Sayfa 4 · Program Takvimi (Günlük Grid) — ${
                  isAt802Slice
                    ? 'Tahmini İzin: Ankara Mesaide kalan toplam gün sayısı'
                    : 'İZİN: Tahmini Yıllık İzin (FMİ Sonrası)'
                } · ·: ${escapeHtml(ankaraLabel)}`;

            return `
  <div class="card" style="position:relative;">
    <div class="card-head">${gridCardTitle}</div>
    <div class="scroll" style="position:relative;">
      ${
        isAt802Slice
          ? `<div style="position:absolute;inset:0;pointer-events:none;z-index:5;display:flex;align-items:center;justify-content:center;overflow:hidden;"><span style="transform:rotate(-12deg);color:rgba(6,95,70,0.14);font-size:16px;font-weight:700;text-align:center;max-width:640px;">${escapeHtml(at802NoteText)}</span></div>`
          : ''
      }
      <table>
        <thead>
          <tr>
            <th rowspan="3" class="sticky-col1">Sıra</th>
            <th rowspan="3" class="sticky-col2">Personel Adı</th>
            <th rowspan="3">Görevi</th>
            ${monthSpans.map(m => `<th colspan="${m.count}" class="grp-indigo">${escapeHtml(m.label.toLocaleUpperCase('tr'))}</th>`).join('')}
          </tr>
          <tr>
            ${allDates.map(dt => {
              const d = new Date(dt + 'T00:00:00Z');
              const isWk = d.getUTCDay() === 0 || d.getUTCDay() === 6;
              return `<th style="font-size:10px;padding:3px;${isWk ? 'color:#dc2626;background:#fef2f2' : ''}">${d.getUTCDate()}</th>`;
            }).join('')}
          </tr>
          <tr>
            ${allDates.map(dt => {
              const d = new Date(dt + 'T00:00:00Z');
              const isWk = d.getUTCDay() === 0 || d.getUTCDay() === 6;
              const wd = d.toLocaleDateString('tr-TR', { weekday: 'short', timeZone: 'UTC' }).slice(0, 3);
              return `<th style="font-size:9px;padding:2px;${isWk ? 'color:#ef4444;background:#fef2f2' : 'color:#64748b'}">${escapeHtml(wd)}</th>`;
            }).join('')}
          </tr>
        </thead>
        <tbody>${sliceGridRowsHtml}</tbody>
        <tfoot>
          <tr>
            <td class="center sticky-col1">Σ</td>
            <td class="sticky-col2">GÜNLÜK SAHADAKİ PERSONEL</td>
            <td>${slice.rows.length} Kadro</td>
            ${dailyFieldCounts.map(cnt => `<td class="center">${cnt}</td>`).join('')}
          </tr>
        </tfoot>
      </table>
    </div>
    ${
      isAt802Slice
        ? `<div style="padding:10px 16px;background:#ecfdf5;border-top:1px solid #a7f3d0;color:#065f46;font-size:12px;font-style:italic;"><strong>Not:</strong> ${escapeHtml(at802NoteText)}</div>`
        : ''
    }
  </div>`;
          })
          .join('')
      : '';

  const weeklyCardsHtml =
    allDates.length > 0
      ? unitSlices
          .map(slice => {
            const sliceWeeklyRows = buildWeeklyPlanRows({
              allDates,
              personnel: slice.rows.map(r => ({ ...r, unitLabel: r.resolvedUnit })),
              locations,
              fieldLocations: slice.sliceFieldLocations,
              dutyStartDayOfWeek,
              secondaryRolePersonnelPool: isAllUnits
                ? ordered.map(r => ({ ...r, unitLabel: r.resolvedUnit }))
                : undefined,
              currentUnit: isAllUnits ? slice.unitLabel : undefined,
            });
            if (sliceWeeklyRows.length === 0) return '';
            const sliceSecondaryRoles =
              sliceWeeklyRows[0].secondaryRoleAnkaraGroups.map(g => g.role);

            const sliceWeeklyRowsHtml = sliceWeeklyRows
              .map((wk, wIdx) => {
                const regionCells = slice.sliceFieldLocations
                  .map(loc => {
                    const entries = wk.byLocation[loc.id] || [];
                    if (entries.length === 0) return '<td class="center muted">—</td>';
                    return `<td style="vertical-align:top;line-height:1.45">${entries
                      .map(e => `<div><strong>${escapeHtml(e.fullName)}</strong>${e.suffix ? ` <span style="color:${e.isSupportDuty ? '#0e7490' : '#64748b'};font-size:11px">${escapeHtml(e.suffix)}</span>` : ''}</div>`)
                      .join('')}</td>`;
                  })
                  .join('');

                const standbyCell = slice.sliceHasStandby
                  ? `<td style="vertical-align:top;background:#fffbeb;line-height:1.45">${
                      wk.standbyEntries.length === 0
                        ? '<div class="center muted">—</div>'
                        : wk.standbyEntries
                            .map(
                              sb =>
                                `<div><span style="display:inline-block;padding:1px 4px;margin-right:4px;font-size:10px;font-weight:700;background:#fde68a;color:#78350f;border-radius:3px">${escapeHtml(sb.abTag)}</span><strong>${escapeHtml(sb.fullName)}</strong>${sb.dateNote ? ` <span style="color:#92400e;font-size:11px">${escapeHtml(sb.dateNote)}</span>` : ''}</div>`
                            )
                            .join('')
                    }</td>`
                  : '';

                const leaveCell = `<td style="vertical-align:top;background:#faf5ff;line-height:1.45">${
                  wk.onLeaveEntries.length === 0
                    ? '<div class="center muted">—</div>'
                    : `<div style="font-size:10px;font-weight:700;color:#6b21a8;margin-bottom:3px">${wk.onLeaveCount} kişi izinde</div>` +
                      wk.onLeaveEntries
                        .map(
                          lv =>
                            `<div><strong>${escapeHtml(lv.fullName)}</strong>${lv.secondaryRole ? ` <span style="color:#7e22ce;font-size:10px">(${escapeHtml(lv.secondaryRole)})</span>` : ''} <span style="color:#6b21a8;font-size:10px">[${escapeHtml(lv.rangeText)} · ${lv.daysCount}G]</span></div>`
                        )
                        .join('')
                }</td>`;

                const availParts: string[] = [
                  `<div style="font-size:10px;font-weight:700;color:#047857;margin-bottom:3px">${wk.atOfficeCount} kişi mesaide</div>`,
                ];
                if (wk.fullWeekAvailable.length > 0) {
                  availParts.push(
                    wk.fullWeekAvailable
                      .map(
                        av =>
                          `<div><strong>${escapeHtml(av.fullName)}</strong>${av.secondaryRole ? ` <span style="color:#047857;font-size:11px;font-weight:600">(${escapeHtml(av.secondaryRole)})</span>` : ''}</div>`
                      )
                      .join('')
                  );
                }
                if (wk.partialWeekAvailable.length > 0) {
                  const divider =
                    wk.fullWeekAvailable.length > 0
                      ? '<div style="margin-top:6px;padding-top:5px;border-top:1px solid #a7f3d0;font-size:10px;font-weight:700;color:#047857;text-transform:uppercase">Kısmi Gün Müsait</div>'
                      : '';
                  availParts.push(
                    divider +
                      wk.partialWeekAvailable
                        .map(
                          av =>
                            `<div style="font-size:11px;color:#065f46">• ${escapeHtml(av.fullName)}${av.secondaryRole ? ` <span style="color:#047857;font-weight:600">(${escapeHtml(av.secondaryRole)})</span>` : ''}${av.rangeText ? ` <span style="color:#475569">[${escapeHtml(av.rangeText)}${av.hasFmiInWeek ? ' · FMI dışı' : ''}]</span>` : ''}</div>`
                        )
                        .join('')
                  );
                }
                const availCell = `<td style="vertical-align:top;background:#ecfdf5;line-height:1.45">${
                  wk.fullWeekAvailable.length > 0 || wk.partialWeekAvailable.length > 0
                    ? availParts.join('')
                    : '<span class="muted">Müsait personel yok</span>'
                }</td>`;

                const roleCells = sliceSecondaryRoles
                  .map(roleName => {
                    const grp = wk.secondaryRoleAnkaraGroups.find(g => g.role === roleName);
                    if (!grp || grp.members.length === 0) {
                      return `<td class="center" style="vertical-align:top;background:#fef2f2;color:#b91c1c;font-weight:700;font-size:11px">Ankara'da Yok!</td>`;
                    }
                    const bg = grp.missingDaysCount > 0 ? '#fffbeb' : '#f0fdfa';
                    const hdrColor = grp.missingDaysCount > 0 ? '#92400e' : '#0f766e';
                    return `<td style="vertical-align:top;background:${bg};line-height:1.45">
                      <div style="font-size:10px;font-weight:700;color:${hdrColor};margin-bottom:3px">${grp.presentCount}/${grp.totalInRole} kişi${grp.missingDaysCount > 0 ? ` · <span style="color:#dc2626">${grp.missingDaysCount}G eksik</span>` : ''}</div>
                      ${grp.members
                        .map(
                          m =>
                            `<div${
                              m.isB60Support
                                ? ' style="background:#fef08a;color:#78350f;padding:1px 4px;border-radius:3px;margin-top:2px;border:1px solid #eab308"'
                                : ''
                            }><strong>${escapeHtml(m.displayName || m.fullName)}</strong>${!m.isFullWeek ? ` <span style="color:#475569;font-size:10px">[${escapeHtml(m.rangeText)}]</span>` : ''}${m.hasStandby ? ` <span style="color:#b45309;font-size:10px">(AB)</span>` : ''}</div>`
                        )
                        .join('')}
                    </td>`;
                  })
                  .join('');

                return `<tr class="${wk.isOpening || wIdx % 2 === 1 ? 'zebra' : ''}">
                  <td class="center sticky-col1" style="background:${wk.isOpening ? '#e2e8f0' : '#f1f5f9'};font-weight:700;min-width:175px">
                    <div>${escapeHtml(wk.title)}</div>
                    <div class="mono" style="font-size:11px;font-weight:500;color:#334155">${escapeHtml(wk.dotRangeText)}</div>
                    <div style="font-size:10px;font-weight:400;color:#64748b">${escapeHtml(wk.weekdaySpanText)}</div>
                    <div class="mono" style="font-size:10px;margin-top:3px"><span style="color:#3730a3">G:${wk.onDutyCount}</span> · <span style="color:#6b21a8">İ:${wk.onLeaveCount}</span> · <span style="color:#047857">M:${wk.atOfficeCount}</span></div>
                  </td>
                  ${regionCells}
                  ${standbyCell}
                  ${leaveCell}
                  ${availCell}
                  ${roleCells}
                </tr>`;
              })
              .join('');

            const weeklyCardTitle = isAllUnits
              ? `Sayfa 5 · ${escapeHtml(slice.unitLabel)} · Yangın Sezonu Haftalık Planlar (Perşembe Başlangıçlı · ${slice.rows.length} Personel)`
              : 'Sayfa 5 · Yangın Sezonu Haftalık Planlar (Görevdekiler · İzindekiler · Mesaidekiler)';

            const roleTotalsFooter = sliceSecondaryRoles
              .map(roleName => {
                const missingTotal = sliceWeeklyRows.reduce((sum, wk) => {
                  const g = wk.secondaryRoleAnkaraGroups.find(item => item.role === roleName);
                  return sum + (g ? g.missingDaysCount : wk.daysCount);
                }, 0);
                return `<td class="center" style="background:${missingTotal === 0 ? '#f0fdfa' : '#fef2f2'};color:${missingTotal === 0 ? '#115e59' : '#b91c1c'};font-weight:700">${missingTotal === 0 ? 'Tamamı Uygun' : `${missingTotal}G Eksik`}</td>`;
              })
              .join('');

            const weeklyFooterHtml = `<tfoot>
          <tr>
            <td class="center sticky-col1" style="background:#e2e8f0;font-weight:700">Σ ${sliceWeeklyRows.length} Hafta</td>
            ${slice.sliceFieldLocations
              .map(l => {
                const covered = sliceWeeklyRows.filter(wk => (wk.byLocation[l.id] || []).length > 0).length;
                return `<td class="center" style="background:#f1f5f9;font-weight:700;color:#334155">${covered}/${sliceWeeklyRows.length} hafta dolu</td>`;
              })
              .join('')}
            ${
              slice.sliceHasStandby
                ? `<td class="center" style="background:#fffbeb;font-weight:700;color:#92400e">${sliceWeeklyRows.filter(wk => wk.standbyEntries.length > 0).length}/${sliceWeeklyRows.length} hafta dolu</td>`
                : ''
            }
            <td class="center" style="background:#faf5ff;font-weight:700;color:#6b21a8">${sliceWeeklyRows.filter(wk => wk.onLeaveEntries.length > 0).length} haftada FMI</td>
            <td class="center" style="background:#ecfdf5;font-weight:700;color:#065f46">Ort. ${(
              sliceWeeklyRows.reduce((s, wk) => s + wk.atOfficeCount, 0) /
              Math.max(1, sliceWeeklyRows.length)
            ).toFixed(1)} kişi/hafta</td>
            ${roleTotalsFooter}
          </tr>
        </tfoot>`;

            return `
  <div class="card">
    <div class="card-head">${weeklyCardTitle}</div>
    <div class="scroll">
      <table>
        <thead>
          <tr>
            <th class="sticky-col1">Yangın Sezonu Haftaları</th>
            ${slice.sliceFieldLocations.map((l, i) => `<th class="gloc-${i % 6}">${escapeHtml(l.name)}</th>`).join('')}
            ${slice.sliceHasStandby ? `<th class="grp-amber">Ankara Bekleme (AB1 / AB2)</th>` : ''}
            <th style="background:#f3e8ff;color:#581c87">İzindekiler (FMI)</th>
            <th class="grp-emerald">Ankara'da Mesaide Müsait Olanlar</th>
            ${sliceSecondaryRoles.map(r => `<th style="background:#ccfbf1;color:#115e59">${escapeHtml(r)}<br/><span style="font-size:10px;font-weight:600">(Ankara'da Olanlar)</span></th>`).join('')}
          </tr>
        </thead>
        <tbody>${sliceWeeklyRowsHtml}</tbody>
        ${weeklyFooterHtml}
      </table>
    </div>
  </div>`;
          })
          .join('')
      : '';

  const html = `<!DOCTYPE html>
<html lang="tr">
<head>
<meta charset="UTF-8" />
<title>${escapeHtml(deptDisplayLabel)} · ${escapeHtml(personnelType)} İstatistik Raporu</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; padding: 24px; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #f1f5f9; color: #0f172a; }
  .wrap { max-width: 1440px; margin: 0 auto; display: flex; flex-direction: column; gap: 20px; }
  .banner { background: #1e1b4b; color: #fff; padding: 18px 22px; border-radius: 12px; display: flex; justify-content: space-between; align-items: center; gap: 16px; flex-wrap: wrap; }
  .banner h1 { margin: 0; font-size: 18px; }
  .banner p { margin: 4px 0 0; font-size: 12px; color: #c7d2fe; }
  .btn-print { background: #10b981; color: #fff; border: none; padding: 9px 16px; border-radius: 8px; font-weight: 600; font-size: 12px; cursor: pointer; }
  .card { background: #fff; border: 1px solid #cbd5e1; border-radius: 12px; overflow: hidden; box-shadow: 0 1px 3px rgba(0,0,0,.05); }
  .card-head { padding: 12px 18px; background: #eef2ff; border-bottom: 1px solid #cbd5e1; font-weight: 700; font-size: 14px; color: #1e1b4b; }
  .scroll { overflow-x: auto; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; }
  th, td { border: 1px solid #cbd5e1; padding: 6px 9px; }
  thead th { background: #f1f5f9; font-weight: 700; text-align: center; white-space: nowrap; }
  .grp-indigo { background: #e0e7ff !important; color: #1e1b4b; }
  .grp-indigo-dark { background: #c7d2fe !important; color: #1e1b4b; }
  .grp-cyan { background: #cffafe !important; color: #155e75; }
  .grp-amber { background: #fef3c7 !important; color: #78350f; }
  .grp-purple { background: #f3e8ff !important; color: #581c87; }
  .grp-emerald { background: #d1fae5 !important; color: #065f46; }
  .grp-sky { background: #e0f2fe !important; color: #0369a1; }
  .grp-slate { background: #cbd5e1 !important; color: #0f172a; }
  tr.zebra td { background: #f8fafc; }
  tr.unit-divider td { border-top: 2px solid #475569 !important; }
  .unit-col { writing-mode: vertical-rl; transform: rotate(180deg); text-align: center; font-weight: 800; letter-spacing: 0.08em; padding: 10px 6px !important; white-space: nowrap; vertical-align: middle; }
  .unit-at802 { background: #e0e7ff !important; color: #1e1b4b; }
  .unit-t70 { background: #fef3c7 !important; color: #78350f; }
  .unit-bell429 { background: #d1fae5 !important; color: #065f46; }
  .unit-diger { background: #e2e8f0 !important; color: #334155; }
  tfoot td { background: #e2e8f0 !important; font-weight: 700; border-top: 2px solid #64748b; }
  .num { text-align: right; font-family: ui-monospace, SFMono-Regular, monospace; }
  .mono { font-family: ui-monospace, SFMono-Regular, monospace; }
  .center { text-align: center; }
  .bold { font-weight: 700; }
  .nowrap { white-space: nowrap; }
  .muted { color: #cbd5e1; }
  .role { color: #475569; }
  .indigo { background: #eef2ff !important; color: #312e81; }
  .cyan { background: #ecfeff !important; color: #155e75; }
  .amber { background: #fffbeb !important; color: #92400e; }
  .purple { background: #faf5ff !important; color: #6b21a8; }
  .emerald { background: #ecfdf5 !important; color: #065f46; }
  .sky { background: #f0f9ff !important; color: #0369a1; }
  .total-col { background: #f1f5f9 !important; color: #0f172a; }
  .legend { display: flex; gap: 18px; flex-wrap: wrap; padding: 12px 18px 18px; font-size: 12px; font-weight: 600; }
  .legend-item { display: inline-flex; align-items: center; gap: 7px; }
  .dot { width: 13px; height: 13px; border-radius: 3px; display: inline-block; }
  .gcell { font-family: ui-monospace, SFMono-Regular, monospace; font-size: 10px; font-weight: 700; text-align: center; padding: 4px 3px; min-width: 34px; }
  .gwk { background: #f1f5f9 !important; color: #cbd5e1; font-weight: 400; }
  .gank { background: #ffffff; color: #cbd5e1; font-weight: 400; }
  .gizin { background: #d1fae5 !important; color: #065f46; }
  .gmaz { background: #fee2e2 !important; color: #991b1b; }
  .gfmi { background: #f3e8ff !important; color: #6b21a8; }
  .gsup { background: #cffafe !important; color: #155e75; }
  .gsb { background: #fef3c7 !important; color: #92400e; }
  .gloc-0 { background: #ffedd5 !important; color: #9a3412; }
  .gloc-1 { background: #ecfccb !important; color: #3f6212; }
  .gloc-2 { background: #e0e7ff !important; color: #312e81; }
  .gloc-3 { background: #fae8ff !important; color: #86198f; }
  .gloc-4 { background: #ffe4e6 !important; color: #9f1239; }
  .gloc-5 { background: #ccfbf1 !important; color: #115e59; }
  .sticky-col1 { position: sticky; left: 0; background: #fff; z-index: 2; }
  .sticky-col2 { position: sticky; left: 42px; background: #fff; z-index: 2; }
  @media print { body { background: #fff; padding: 0; } .btn-print { display: none; } .card { break-inside: avoid; } }
</style>
</head>
<body>
<div class="wrap">
  <div class="banner">
    <div>
      <h1>${escapeHtml(deptDisplayLabel)} · ${escapeHtml(personnelType)} — İstatistik ve Görev Dağılım Raporu</h1>
      <p>Sezon: ${escapeHtml(seasonRangeLabel)} (${totalSeasonDays} Gün) · Toplam Kadro: ${ordered.length} Personel</p>
    </div>
    <button class="btn-print" onclick="window.print()">Yazdır / PDF Kaydet</button>
  </div>

  <div class="card">
    <div class="card-head">Sayfa 1 · Özet İstatistikler${isAllUnits ? ' (Birimlere Göre Ayrılmış Tek Tablo)' : ''}</div>
    <div class="scroll">
      <table>
        <thead>
          <tr>
            <th rowspan="2">Sıra</th>
            ${isAllUnits ? '<th rowspan="2">Birim</th>' : ''}
            <th rowspan="2">Personel Adı</th>
            <th rowspan="2">Görevi</th>
            ${fieldLocations.map(l => `<th colspan="2" class="grp-indigo">${escapeHtml(l.name)}</th>`).join('')}
            <th colspan="2" class="grp-indigo-dark">Toplam Dış Görev</th>
            ${hasSupportDuties ? `<th colspan="2" class="grp-cyan">${escapeHtml(supportBarLabel)}</th>` : ''}
            ${hasStandbyLocations ? `<th colspan="2" class="grp-amber">${escapeHtml(standbyBarLabel)}</th>` : ''}
            <th colspan="2" class="grp-purple">FMI Dinlenme</th>
            <th rowspan="2" class="grp-emerald">Tahmini Yıllık İzin (Gün)</th>
            <th rowspan="2" class="grp-sky">${escapeHtml(ankaraLabel)} (Gün)</th>
            <th rowspan="2" class="grp-slate">Toplam Gün Sayısı</th>
          </tr>
          <tr>
            ${fieldLocations.map(() => `<th class="grp-indigo">Periyot</th><th class="grp-indigo">Gün</th>`).join('')}
            <th class="grp-indigo-dark">Periyot</th><th class="grp-indigo-dark">Gün</th>
            ${hasSupportDuties ? `<th class="grp-cyan">Periyot</th><th class="grp-cyan">Gün</th>` : ''}
            ${hasStandbyLocations ? `<th class="grp-amber">Periyot</th><th class="grp-amber">Gün</th>` : ''}
            <th class="grp-purple">Periyot</th><th class="grp-purple">Gün</th>
          </tr>
        </thead>
        <tbody>${sheet1RowsHtml}</tbody>
        <tfoot>
          <tr>
            <td class="center">Σ</td>
            ${isAllUnits ? '<td class="center">TÜMÜ</td>' : ''}
            <td>TOPLAM (${ordered.length} Personel)</td>
            <td>Genel Toplam</td>
            ${locTotals.map(t => `<td class="num">${t.periods}</td><td class="num">${t.days}</td>`).join('')}
            <td class="num">${sumDutyP}</td>
            <td class="num">${sumDutyD}</td>
            ${hasSupportDuties ? `<td class="num">${sumSupP}</td><td class="num">${sumSupD}</td>` : ''}
            ${hasStandbyLocations ? `<td class="num">${sumSbP}</td><td class="num">${sumSbD}</td>` : ''}
            <td class="num">${sumFmiP}</td>
            <td class="num">${sumFmiD}</td>
            <td class="num">${sumPlanD}</td>
            <td class="num">${sumAnkD}</td>
            <td class="num">${sumTotD}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  </div>

  <div class="card">
    <div class="card-head">Sayfa 3 · Personel Gün Dengesi Çubuk Grafiği (Sayfa 1 Verilerine Köprülü)</div>
    <div class="scroll" style="padding: 12px 16px 0;">
      <svg width="${svgW}" height="${svgH}" viewBox="0 0 ${svgW} ${svgH}">
        ${gridLines.join('')}
        ${unitGroupOverlaysSvg.join('')}
        <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT + plotH}" stroke="#94a3b8" stroke-width="1.5"/>
        <line x1="${padL}" y1="${padT + plotH}" x2="${svgW - padR}" y2="${padT + plotH}" stroke="#94a3b8" stroke-width="1.5"/>
        ${barsSvg}
      </svg>
    </div>
    <div class="legend">
      <span class="legend-item"><span class="dot" style="background:#4f46e5"></span>Dış Görev Günü</span>
      ${hasSupportDuties ? `<span class="legend-item"><span class="dot" style="background:#0891b2"></span>${escapeHtml(supportBarLabel)}</span>` : ''}
      ${hasStandbyLocations ? `<span class="legend-item"><span class="dot" style="background:#d97706"></span>${escapeHtml(standbyBarLabel)}</span>` : ''}
      <span class="legend-item"><span class="dot" style="background:#9333ea"></span>FMI Dinlenme</span>
      <span class="legend-item"><span class="dot" style="background:#10b981"></span>Tahmini Yıllık İzin (FMİ Sonrası)</span>
      <span class="legend-item"><span class="dot" style="background:#0ea5e9"></span>${escapeHtml(ankaraLabel)}</span>
    </div>
    ${isAllUnits ? `
    <div class="scroll" style="border-top: 1px solid #cbd5e1;">
      <table>
        <thead>
          <tr>
            <th>Birim</th>
            <th>Personel Adı</th>
            <th class="grp-indigo">Dış Görev (Gün)</th>
            ${hasSupportDuties ? `<th class="grp-cyan">${escapeHtml(supportBarLabel)} (Gün)</th>` : ''}
            ${hasStandbyLocations ? `<th class="grp-amber">${escapeHtml(standbyBarLabel)} (Gün)</th>` : ''}
            <th class="grp-purple">FMI Dinlenme (Gün)</th>
            <th class="grp-emerald">Tahmini Yıllık İzin (Gün)</th>
            <th class="grp-sky">${escapeHtml(ankaraLabel)} (Gün)</th>
            <th class="grp-slate">Toplam Gün</th>
          </tr>
        </thead>
        <tbody>${sheet3SummaryRowsHtml}</tbody>
      </table>
    </div>` : ''}
  </div>

  <div class="card">
    <div class="card-head">Sayfa 2 · Personel Görev ve FMI Periyotları</div>
    <div class="scroll">
      <table>
        <thead>
          <tr>
            <th>Sıra No</th>
            ${isAllUnits ? '<th>Birim</th>' : ''}
            <th>Personel Adı</th>
            <th>Görevi</th>
            <th>Tür</th>
            <th>Bölge</th>
            <th>Tarih Aralığı</th>
            <th>Başlangıç</th>
            <th>Bitiş</th>
            <th>Gün Sayısı</th>
          </tr>
        </thead>
        <tbody>${sheet2RowsHtml}</tbody>
      </table>
    </div>
  </div>

  ${gridCardsHtml}

  ${weeklyCardsHtml}
</div>
</body>
</html>`;

  const blob = new Blob(['\uFEFF' + html], { type: 'text/html;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  const safeDept = department === 'TÜMÜ' ? 'Tum_Birimler' : department;
  link.download = `Istatistik_Raporu_${safeDept}_${personnelType}.html`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
};
