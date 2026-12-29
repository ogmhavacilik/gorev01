import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import {
  DepartmentType,
  FleetDepartment,
  Location,
  Personnel,
  PersonnelType,
  PlanningConditions,
  RosterAssignment,
} from '../types';
import {
  WEEKDAY_OPTIONS,
  getBell429TasraCityRank,
  getPersonExcuses,
  getRegionsForDepartment,
  getShortLocationCode,
  isBell429StandbyRegion,
  isBell429TasraPerson,
  isBirimAmiriOrSecondary,
  isDaireBaskanYardimcisi,
  isPersonnelTasra,
  resolveLocationFleetUnit,
  resolvePersonnelUnit,
  sortPersonnelMasterPool,
  DEFAULT_SEASON_DATES,
} from '../constants/planningConfig';
import { buildWeeklyPlanRows } from './weeklyPlanBuilder';
import { buildAnnualLeavePlans } from './annualLeavePlanner';
import {
  buildDateList,
  buildPersonDayStatusMap,
  computeB60AmirlikCoverage,
  detectAnkaraMesaiLeavePeriods,
  detectPostFmiLeaveDates,
  evaluateAmirlikCompliance,
  formatTrDateShort,
} from './rosterAnalytics';

export interface ExcelPersonStat {
  id: string;
  orderNo: number;
  fullName: string;
  role: string;
  unit?: FleetDepartment | 'Diğer';
  dutyDays: number;
  dutyPeriods: number;
  supportDutyDays: number;
  supportDutyPeriods: number;
  ankaraStandbyDays: number;
  ankaraStandbyPeriods: number;
  fmiDays: number;
  fmiPeriods: number;
  plannedLeaveDays?: number;
  plannedLeaveDates?: string[];
  ankaraDays: number;
  totalDays: number;
  assignments: RosterAssignment[];
}

export interface ExportStatisticsParams {
  department: DepartmentType;
  personnelType: PersonnelType;
  locations: Location[];
  fieldLocations: Location[];
  hasStandbyLocations: boolean;
  hasSupportDuties: boolean;
  ankaraLabel: string;
  standbyBarLabel: string;
  supportBarLabel?: string;
  seasonStartDate?: string;
  seasonEndDate?: string;
  seasonRangeLabel: string;
  totalSeasonDays: number;
  rotationDays?: number;
  fmiDays?: number;
  dutyStartDayOfWeek?: number;
  personnelStats: ExcelPersonStat[];
  getDaysDiff: (start: string, end: string) => number;
  formatDateRange: (start: string, end: string) => string;
  rawPersonnel?: Personnel[];
  rawAssignments?: RosterAssignment[];
  conditions?: PlanningConditions;
}

const colIndexToLetter = (idx: number): string => {
  let n = idx + 1;
  let result = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    result = String.fromCharCode(65 + rem) + result;
    n = Math.floor((n - 1) / 26);
  }
  return result;
};

const escapeXml = (str: unknown): string =>
  String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

interface ChartSeriesSpec {
  title: string;
  colLetter: string;
  hexColor: string;
  values: number[];
}

const buildChartXml = (
  chartTitle: string,
  sheetNameForRef: string,
  categoryColLetter: string,
  categories: string[],
  headerRow: number,
  firstDataRow: number,
  lastDataRow: number,
  seriesList: ChartSeriesSpec[]
): string => {
  const safeSheet = `'${escapeXml(sheetNameForRef)}'`;
  const catRef = `${safeSheet}!$${categoryColLetter}$${firstDataRow}:$${categoryColLetter}$${lastDataRow}`;
  const catCachePts = categories
    .map((c, i) => `<c:pt idx="${i}"><c:v>${escapeXml(c)}</c:v></c:pt>`)
    .join('');

  const serXml = seriesList
    .map((ser, idx) => {
      const titleRef = `${safeSheet}!$${ser.colLetter}$${headerRow}`;
      const valRef = `${safeSheet}!$${ser.colLetter}$${firstDataRow}:$${ser.colLetter}$${lastDataRow}`;
      const valCachePts = ser.values
        .map((v, i) => `<c:pt idx="${i}"><c:v>${v}</c:v></c:pt>`)
        .join('');
      return `
        <c:ser>
          <c:idx val="${idx}"/>
          <c:order val="${idx}"/>
          <c:tx>
            <c:strRef>
              <c:f>${titleRef}</c:f>
              <c:strCache>
                <c:ptCount val="1"/>
                <c:pt idx="0"><c:v>${escapeXml(ser.title)}</c:v></c:pt>
              </c:strCache>
            </c:strRef>
          </c:tx>
          <c:spPr>
            <a:solidFill>
              <a:srgbClr val="${ser.hexColor}"/>
            </a:solidFill>
            <a:ln>
              <a:noFill/>
            </a:ln>
          </c:spPr>
          <c:invertIfNegative val="0"/>
          <c:cat>
            <c:strRef>
              <c:f>${catRef}</c:f>
              <c:strCache>
                <c:ptCount val="${categories.length}"/>
                ${catCachePts}
              </c:strCache>
            </c:strRef>
          </c:cat>
          <c:val>
            <c:numRef>
              <c:f>${valRef}</c:f>
              <c:numCache>
                <c:formatCode>0</c:formatCode>
                <c:ptCount val="${ser.values.length}"/>
                ${valCachePts}
              </c:numCache>
            </c:numRef>
          </c:val>
        </c:ser>`;
    })
    .join('');

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <c:date1904 val="0"/>
  <c:lang val="tr-TR"/>
  <c:roundedCorners val="0"/>
  <c:style val="2"/>
  <c:chart>
    <c:title>
      <c:tx>
        <c:rich>
          <a:bodyPr/>
          <a:lstStyle/>
          <a:p>
            <a:pPr>
              <a:defRPr sz="1300" b="1">
                <a:solidFill>
                  <a:srgbClr val="1E293B"/>
                </a:solidFill>
              </a:defRPr>
            </a:pPr>
            <a:r>
              <a:rPr lang="tr-TR" sz="1300" b="1"/>
              <a:t>${escapeXml(chartTitle)}</a:t>
            </a:r>
          </a:p>
        </c:rich>
      </c:tx>
      <c:overlay val="0"/>
    </c:title>
    <c:autoTitleDeleted val="0"/>
    <c:plotArea>
      <c:layout/>
      <c:barChart>
        <c:barDir val="col"/>
        <c:grouping val="stacked"/>
        <c:varyColors val="0"/>
        ${serXml}
        <c:dLbls>
          <c:showLegendKey val="0"/>
          <c:showVal val="0"/>
          <c:showCatName val="0"/>
          <c:showSerName val="0"/>
          <c:showPercent val="0"/>
          <c:showBubbleSize val="0"/>
        </c:dLbls>
        <c:gapWidth val="75"/>
        <c:overlap val="100"/>
        <c:axId val="1001"/>
        <c:axId val="1002"/>
      </c:barChart>
      <c:catAx>
        <c:axId val="1001"/>
        <c:scaling>
          <c:orientation val="minMax"/>
        </c:scaling>
        <c:delete val="0"/>
        <c:axPos val="b"/>
        <c:majorTickMark val="none"/>
        <c:minorTickMark val="none"/>
        <c:tickLblPos val="nextTo"/>
        <c:txPr>
          <a:bodyPr rot="-2700000" vert="horz"/>
          <a:lstStyle/>
          <a:p>
            <a:pPr>
              <a:defRPr sz="850"/>
            </a:pPr>
            <a:endParaRPr lang="tr-TR"/>
          </a:p>
        </c:txPr>
        <c:crossAx val="1002"/>
        <c:crosses val="autoZero"/>
        <c:auto val="1"/>
        <c:lblAlgn val="ctr"/>
        <c:lblOffset val="100"/>
      </c:catAx>
      <c:valAx>
        <c:axId val="1002"/>
        <c:scaling>
          <c:orientation val="minMax"/>
        </c:scaling>
        <c:delete val="0"/>
        <c:axPos val="l"/>
        <c:majorGridlines>
          <c:spPr>
            <a:ln w="6350">
              <a:solidFill>
                <a:srgbClr val="E2E8F0"/>
              </a:solidFill>
            </a:ln>
          </c:spPr>
        </c:majorGridlines>
        <c:numFmt formatCode="0" sourceLinked="0"/>
        <c:majorTickMark val="none"/>
        <c:minorTickMark val="none"/>
        <c:tickLblPos val="nextTo"/>
        <c:crossAx val="1001"/>
        <c:crosses val="autoZero"/>
        <c:crossBetween val="between"/>
      </c:valAx>
    </c:plotArea>
    <c:legend>
      <c:legendPos val="b"/>
      <c:overlay val="0"/>
    </c:legend>
    <c:plotVisOnly val="1"/>
    <c:dispBlanksAs val="gap"/>
  </c:chart>
  <c:spPr>
    <a:solidFill>
      <a:srgbClr val="FFFFFF"/>
    </a:solidFill>
    <a:ln w="9525">
      <a:solidFill>
        <a:srgbClr val="CBD5E1"/>
      </a:solidFill>
    </a:ln>
  </c:spPr>
</c:chartSpace>`;
};

const buildChartAnchorXml = (
  relId: string,
  shapeId: number,
  fromCol: number,
  fromRow: number,
  toCol: number,
  toRow: number
): string => `
  <xdr:twoCellAnchor>
    <xdr:from>
      <xdr:col>${fromCol}</xdr:col>
      <xdr:colOff>0</xdr:colOff>
      <xdr:row>${fromRow}</xdr:row>
      <xdr:rowOff>0</xdr:rowOff>
    </xdr:from>
    <xdr:to>
      <xdr:col>${toCol}</xdr:col>
      <xdr:colOff>0</xdr:colOff>
      <xdr:row>${toRow}</xdr:row>
      <xdr:rowOff>0</xdr:rowOff>
    </xdr:to>
    <xdr:graphicFrame macro="">
      <xdr:nvGraphicFramePr>
        <xdr:cNvPr id="${shapeId}" name="Personel Gün Dengesi Grafiği"/>
        <xdr:cNvGraphicFramePr/>
      </xdr:nvGraphicFramePr>
      <xdr:xfrm>
        <a:off x="0" y="0"/>
        <a:ext cx="0" cy="0"/>
      </xdr:xfrm>
      <a:graphic>
        <a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart">
          <c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="${relId}"/>
        </a:graphicData>
      </a:graphic>
    </xdr:graphicFrame>
    <xdr:clientData/>
  </xdr:twoCellAnchor>`;

const renderStackedBarChartPngBase64 = (
  title: string,
  subtitle: string,
  personnelStats: Array<ExcelPersonStat & { resolvedUnit: UnitLabel }>,
  hasSupportDuties: boolean,
  supportBarLabel: string,
  hasStandbyLocations: boolean,
  standbyBarLabel: string,
  ankaraLabel: string,
  totalSeasonDays: number,
  isAllUnits = false
): string | null => {
  if (typeof document === 'undefined' || personnelStats.length === 0) return null;
  try {
    const canvas = document.createElement('canvas');
    const width = Math.max(1400, personnelStats.length * 32 + 160);
    const height = 640;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    // Background & outer card border
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, width - 2, height - 2);

    // Header
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 20px sans-serif';
    ctx.fillText(title, 36, 40);
    ctx.fillStyle = '#64748b';
    ctx.font = '13px sans-serif';
    ctx.fillText(subtitle, 36, 62);

    const padLeft = 72;
    const padRight = 36;
    const padTop = isAllUnits ? 104 : 86;
    const padBottom = 175;
    const plotW = width - padLeft - padRight;
    const plotH = height - padTop - padBottom;
    const maxY = Math.max(totalSeasonDays, 1);

    // Horizontal gridlines & Y axis ticks
    const step = maxY > 160 ? 50 : 25;
    ctx.font = '12px monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let yVal = 0; yVal <= maxY; yVal += step) {
      const y = padTop + plotH - (yVal / maxY) * plotH;
      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padLeft, y);
      ctx.lineTo(padLeft + plotW, y);
      ctx.stroke();

      ctx.fillStyle = '#475569';
      ctx.fillText(String(yVal), padLeft - 10, y);
    }
    // Top line for exact totalSeasonDays
    const yTop = padTop;
    ctx.strokeStyle = '#cbd5e1';
    ctx.beginPath();
    ctx.moveTo(padLeft, yTop);
    ctx.lineTo(padLeft + plotW, yTop);
    ctx.stroke();
    ctx.fillStyle = '#0f172a';
    ctx.fillText(String(maxY), padLeft - 10, yTop);

    // Axes
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(padLeft, padTop);
    ctx.lineTo(padLeft, padTop + plotH);
    ctx.lineTo(padLeft + plotW, padTop + plotH);
    ctx.stroke();

    // Stacked Bars (grouped by unit when isAllUnits, otherwise sorted descending by dutyDays)
    const sorted = isAllUnits
      ? [...personnelStats]
      : [...personnelStats].sort((a, b) => b.dutyDays - a.dutyDays);
    const slotW = plotW / sorted.length;
    const barW = sorted.length <= 6
      ? Math.min(110, Math.max(48, slotW * 0.42))
      : Math.min(44, Math.max(10, slotW * 0.66));

    if (isAllUnits && sorted.length > 6) {
      let grpStart = 0;
      while (grpStart < sorted.length) {
        const u = sorted[grpStart].resolvedUnit;
        let grpEnd = grpStart;
        while (grpEnd + 1 < sorted.length && sorted[grpEnd + 1].resolvedUnit === u) {
          grpEnd += 1;
        }
        const gx1 = padLeft + grpStart * slotW;
        const gx2 = padLeft + (grpEnd + 1) * slotW;
        if (grpStart > 0) {
          ctx.strokeStyle = '#94a3b8';
          ctx.lineWidth = 1.5;
          ctx.setLineDash([4, 4]);
          ctx.beginPath();
          ctx.moveTo(gx1, padTop - 16);
          ctx.lineTo(gx1, padTop + plotH);
          ctx.stroke();
          ctx.setLineDash([]);
        }
        ctx.fillStyle = '#1e293b';
        ctx.font = 'bold 12px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(u, (gx1 + gx2) / 2, padTop - 14);
        grpStart = grpEnd + 1;
      }
    }

    sorted.forEach((p, idx) => {
      const x = padLeft + idx * slotW + (slotW - barW) / 2;
      let curY = padTop + plotH;

      const segments: Array<{ val: number; color: string }> = [
        { val: p.dutyDays, color: '#4f46e5' },
        ...(hasSupportDuties ? [{ val: p.supportDutyDays, color: '#0891b2' }] : []),
        ...(hasStandbyLocations ? [{ val: p.ankaraStandbyDays, color: '#d97706' }] : []),
        { val: p.fmiDays, color: '#9333ea' },
        { val: p.plannedLeaveDays || 0, color: '#10b981' },
        { val: p.ankaraDays, color: '#0ea5e9' },
      ];

      segments.forEach(seg => {
        if (seg.val <= 0) return;
        const segH = (seg.val / maxY) * plotH;
        curY -= segH;
        ctx.fillStyle = seg.color;
        ctx.fillRect(x, curY, barW, segH);
        if (isAllUnits && segH >= 18) {
          ctx.fillStyle = '#ffffff';
          ctx.font = 'bold 12px sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(seg.val.toFixed(1), x + barW / 2, curY + segH / 2);
        }
      });

      if (isAllUnits) {
        ctx.save();
        ctx.fillStyle = '#0f172a';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const parenIdx = p.fullName.indexOf('(');
        if (parenIdx > 0) {
          ctx.font = 'bold 12.5px sans-serif';
          ctx.fillText(p.fullName.slice(0, parenIdx).trim(), x + barW / 2, padTop + plotH + 18);
          ctx.font = '11px sans-serif';
          ctx.fillStyle = '#475569';
          ctx.fillText(p.fullName.slice(parenIdx).trim(), x + barW / 2, padTop + plotH + 34);
        } else {
          ctx.font = 'bold 13px sans-serif';
          ctx.fillText(p.fullName, x + barW / 2, padTop + plotH + 22);
        }
        ctx.restore();
      } else {
        const shortName = p.fullName.split(' ').slice(-1)[0];
        ctx.save();
        ctx.translate(x + barW / 2, padTop + plotH + 10);
        ctx.rotate(-Math.PI / 4);
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#334155';
        ctx.font = '10.5px sans-serif';
        ctx.fillText(shortName, 0, 0);
        ctx.restore();
      }
    });

    // Legend
    const legendItems = [
      { label: 'Dış Görev Günü', color: '#4f46e5' },
      ...(hasSupportDuties ? [{ label: supportBarLabel, color: '#0891b2' }] : []),
      ...(hasStandbyLocations ? [{ label: standbyBarLabel, color: '#d97706' }] : []),
      { label: 'FMI Dinlenme', color: '#9333ea' },
      { label: 'Tahmini Yıllık İzin', color: '#10b981' },
      { label: ankaraLabel, color: '#0ea5e9' },
    ];
    let lx = padLeft;
    const ly = height - 28;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 13px sans-serif';
    legendItems.forEach(item => {
      ctx.fillStyle = item.color;
      ctx.fillRect(lx, ly - 7, 14, 14);
      ctx.fillStyle = '#1e293b';
      ctx.fillText(item.label, lx + 20, ly);
      lx += 20 + ctx.measureText(item.label).width + 28;
    });

    const dataUrl = canvas.toDataURL('image/png');
    return dataUrl.split(',')[1] || null;
  } catch {
    return null;
  }
};

const thinBorder: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
};

const headerBorder: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: 'FF94A3B8' } },
  left: { style: 'thin', color: { argb: 'FF94A3B8' } },
  bottom: { style: 'medium', color: { argb: 'FF64748B' } },
  right: { style: 'thin', color: { argb: 'FF94A3B8' } },
};

const computeAllSeasonDates = (
  stats: ExcelPersonStat[],
  seasonStartDate?: string,
  seasonEndDate?: string
): string[] => {
  let min = seasonStartDate ? new Date(seasonStartDate + 'T00:00:00Z') : null;
  let max = seasonEndDate ? new Date(seasonEndDate + 'T00:00:00Z') : null;
  if (min && isNaN(min.getTime())) min = null;
  if (max && isNaN(max.getTime())) max = null;

  stats.forEach(p => {
    p.assignments.forEach(a => {
      const s = new Date(a.startDate + 'T00:00:00Z');
      const e = new Date(a.endDate + 'T00:00:00Z');
      if (!isNaN(s.getTime()) && (!min || s < min)) min = s;
      if (!isNaN(e.getTime()) && (!max || e > max)) max = e;
    });
  });

  if (!min || !max) return [];
  const dates: string[] = [];
  const cur = new Date(min);
  while (cur <= max && dates.length < 400) {
    dates.push(cur.toISOString().split('T')[0]);
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return dates;
};

const EXCEL_LOC_FILLS = [
  { bg: 'FFFFEDD5', fg: 'FF9A3412' }, // orange
  { bg: 'FFECFCCB', fg: 'FF3F6212' }, // lime
  { bg: 'FFE0E7FF', fg: 'FF312E81' }, // indigo
  { bg: 'FFFAE8FF', fg: 'FF86198F' }, // fuchsia
  { bg: 'FFFFE4E6', fg: 'FF9F1239' }, // rose
  { bg: 'FFCCFBF1', fg: 'FF115E59' }, // teal
  { bg: 'FFEDE9FE', fg: 'FF5B21B6' }, // violet
  { bg: 'FFDBEAFE', fg: 'FF1E40AF' }, // blue
];

type UnitLabel = FleetDepartment | 'Diğer';
const UNIT_DISPLAY_ORDER: UnitLabel[] = ['Bell-429', 'AT-802', 'T-70', 'Diğer'];
const getUnitRank = (u: UnitLabel): number => {
  const idx = UNIT_DISPLAY_ORDER.indexOf(u);
  return idx >= 0 ? idx : 99;
};
const UNIT_EXCEL_STYLES: Record<UnitLabel, { bg: string; fg: string; subBg: string }> = {
  'AT-802': { bg: 'FFE0E7FF', fg: 'FF312E81', subBg: 'FFEEF2FF' },
  'T-70': { bg: 'FFFEF3C7', fg: 'FF92400E', subBg: 'FFFFFBEB' },
  'Bell-429': { bg: 'FFD1FAE5', fg: 'FF065F46', subBg: 'FFECFDF5' },
  Diğer: { bg: 'FFE2E8F0', fg: 'FF334155', subBg: 'FFF8FAFC' },
};

export const buildStatisticsWorkbookBuffer = async ({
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
  rotationDays = 14,
  fmiDays = 5,
  dutyStartDayOfWeek = 4,
  personnelStats,
  getDaysDiff,
  formatDateRange,
  rawPersonnel,
  rawAssignments,
  conditions,
}: ExportStatisticsParams): Promise<Uint8Array> => {
  const isAllUnits = department === 'TÜMÜ';
  const allDates = computeAllSeasonDates(personnelStats, seasonStartDate, seasonEndDate);
  const rawPersonById = new Map<string, Personnel>();
  (rawPersonnel || []).forEach(rp => rawPersonById.set(rp.id, rp));

  const AT802_MESAI_LEAVE_NOTE =
    'AT802 personellerinin Ankara mesaideki alanları tahmini izne dönüştürülebilir sayı olarak değerlendirilebilir.';

  const withUnit = personnelStats.map(p => {
    const resolvedUnit = (p.unit ||
      resolvePersonnelUnit({ id: p.id, fullName: p.fullName })) as UnitLabel;
    const rp = rawPersonById.get(p.id);
    const isDby = isDaireBaskanYardimcisi(rp || { role: p.role });
    const isTasra =
      (department === 'Bell-429' || resolvedUnit === 'Bell-429') &&
      (rp ? isPersonnelTasra(rp) : isBell429TasraPerson({ fullName: p.fullName }));
    const isAt802 = resolvedUnit === 'AT-802';
    const excuseSet = new Set(rp ? getPersonExcuses(rp).map(e => e.date) : []);
    const postFmiDateSet = isAt802
      ? new Set<string>()
      : p.plannedLeaveDates
      ? new Set(p.plannedLeaveDates)
      : detectPostFmiLeaveDates(
          p.id,
          p.assignments,
          locations,
          allDates,
          excuseSet,
          resolvedUnit
        ).dateSet;
    const hasExplicitSplit = typeof p.plannedLeaveDays === 'number';
    const grossAnkaraFromFields = Math.max(
      0,
      totalSeasonDays -
        p.dutyDays -
        p.supportDutyDays -
        p.fmiDays -
        (hasStandbyLocations ? p.ankaraStandbyDays : 0)
    );
    const plannedLeaveDays = isAt802
      ? grossAnkaraFromFields
      : hasExplicitSplit
      ? p.plannedLeaveDays!
      : postFmiDateSet.size;
    const netAnkaraDays = isAt802
      ? grossAnkaraFromFields
      : hasExplicitSplit
      ? p.ankaraDays
      : Math.max(0, p.ankaraDays - plannedLeaveDays);
    const effectiveTotalDays = isAt802
      ? p.dutyDays + p.supportDutyDays + p.ankaraStandbyDays + p.fmiDays + netAnkaraDays
      : p.totalDays;
    return {
      ...p,
      ankaraDays: netAnkaraDays,
      plannedLeaveDays,
      totalDays: effectiveTotalDays,
      postFmiDateSet,
      excuseSet,
      resolvedUnit,
      isTasra,
      isDby,
    };
  });
  const tasraSortKey = (p: (typeof withUnit)[number]) =>
    p.dutyDays + p.supportDutyDays + p.ankaraStandbyDays;
  const sortedForExcel = isAllUnits
    ? [...withUnit].sort(
        (a, b) =>
          Number(b.isTasra) - Number(a.isTasra) ||
          (a.isTasra && b.isTasra
            ? getBell429TasraCityRank({ fullName: a.fullName }) -
                getBell429TasraCityRank({ fullName: b.fullName }) ||
              tasraSortKey(a) - tasraSortKey(b) ||
              a.orderNo - b.orderNo
            : 0) ||
          getUnitRank(a.resolvedUnit) - getUnitRank(b.resolvedUnit) ||
          a.orderNo - b.orderNo
      )
    : [...withUnit].sort(
        (a, b) =>
          Number(b.isTasra) - Number(a.isTasra) ||
          (a.isTasra && b.isTasra
            ? getBell429TasraCityRank({ fullName: a.fullName }) -
                getBell429TasraCityRank({ fullName: b.fullName }) ||
              tasraSortKey(a) - tasraSortKey(b)
            : 0) ||
          a.orderNo - b.orderNo
      );
  const tasraCount = sortedForExcel.filter(p => p.isTasra).length;
  const otherCount = sortedForExcel.length - tasraCount;

  const unitGroups: Array<{
    unit: UnitLabel;
    startIdx: number;
    endIdx: number;
    items: typeof sortedForExcel;
  }> = [];
  if (isAllUnits) {
    sortedForExcel.forEach((p, idx) => {
      const prev = unitGroups[unitGroups.length - 1];
      if (prev && prev.unit === p.resolvedUnit) {
        prev.endIdx = idx;
        prev.items.push(p);
      } else {
        unitGroups.push({ unit: p.resolvedUnit, startIdx: idx, endIdx: idx, items: [p] });
      }
    });
  }

  interface UnitAggregateRow {
    unit: UnitLabel;
    label: string;
    count: number;
    locAvgs: Array<{ locId: string; periodsAvg: number; daysAvg: number }>;
    dutyPeriodsAvg: number;
    dutyDaysAvg: number;
    supportDutyPeriodsAvg: number;
    supportDutyDaysAvg: number;
    ankaraStandbyPeriodsAvg: number;
    ankaraStandbyDaysAvg: number;
    fmiPeriodsAvg: number;
    fmiDaysAvg: number;
    plannedLeaveDaysAvg: number;
    ankaraDaysAvg: number;
    totalDaysAvg: number;
    items: typeof sortedForExcel;
  }

  const buildAggregateRow = (
    unit: UnitLabel,
    label: string,
    items: typeof sortedForExcel
  ): UnitAggregateRow => {
    const n = Math.max(1, items.length);
    const round1 = (v: number) => Number(v.toFixed(1));
    const avgOf = (fn: (p: (typeof sortedForExcel)[number]) => number) =>
      items.length === 0 ? 0 : round1(items.reduce((s, p) => s + fn(p), 0) / n);

    const locAvgs = fieldLocations.map(loc => {
      let totalPeriods = 0;
      let totalDays = 0;
      items.forEach(p => {
        const matched = p.assignments.filter(
          a => a.type === 'GOREV' && !a.isSupportDuty && a.locationId === loc.id
        );
        totalPeriods += matched.length;
        totalDays += matched.reduce((s, a) => s + getDaysDiff(a.startDate, a.endDate), 0);
      });
      return {
        locId: loc.id,
        periodsAvg: items.length === 0 ? 0 : round1(totalPeriods / n),
        daysAvg: items.length === 0 ? 0 : round1(totalDays / n),
      };
    });

    const dutyPeriodsAvg = avgOf(p => p.dutyPeriods);
    const dutyDaysAvg = avgOf(p => p.dutyDays);
    const supportDutyPeriodsAvg = avgOf(p => p.supportDutyPeriods);
    const supportDutyDaysAvg = avgOf(p => p.supportDutyDays);
    const ankaraStandbyPeriodsAvg = avgOf(p => p.ankaraStandbyPeriods);
    const ankaraStandbyDaysAvg = avgOf(p => p.ankaraStandbyDays);
    const fmiPeriodsAvg = avgOf(p => p.fmiPeriods);
    const fmiDaysAvg = avgOf(p => p.fmiDays);
    const plannedLeaveDaysAvg = avgOf(p => p.plannedLeaveDays || 0);
    const ankaraDaysAvg = avgOf(p => p.ankaraDays);
    const totalDaysAvg = avgOf(p => p.totalDays);

    return {
      unit,
      label,
      count: items.length,
      locAvgs,
      dutyPeriodsAvg,
      dutyDaysAvg,
      supportDutyPeriodsAvg,
      supportDutyDaysAvg,
      ankaraStandbyPeriodsAvg,
      ankaraStandbyDaysAvg,
      fmiPeriodsAvg,
      fmiDaysAvg,
      plannedLeaveDaysAvg,
      ankaraDaysAvg,
      totalDaysAvg,
      items,
    };
  };

  const dbyExcludedList = sortedForExcel.filter(p => p.isDby);
  const dbyExcludedNames = dbyExcludedList.map(p => p.fullName);
  const dbyExclusionNote =
    dbyExcludedNames.length > 0
      ? `Birim ortalamalarına Daire Başkan Yardımcıları (${dbyExcludedNames.join(', ')}) dahil edilmemiştir.`
      : '';
  const nonDbyForAvg = sortedForExcel.filter(p => !p.isDby);

  const unitSummaryRows: UnitAggregateRow[] = [];
  if (isAllUnits) {
    UNIT_DISPLAY_ORDER.forEach(unit => {
      const items = nonDbyForAvg.filter(p => p.resolvedUnit === unit);
      if (items.length === 0) return;
      if (unit === 'Bell-429') {
        const bellTasra = items.filter(p => p.isTasra);
        const bellNonTasra = items.filter(p => !p.isTasra);
        unitSummaryRows.push(
          buildAggregateRow('Bell-429', 'Bell-429 (Taşra Dahil)', items)
        );
        if (bellTasra.length > 0) {
          unitSummaryRows.push(
            buildAggregateRow('Bell-429', 'Bell-429 (Taşra)', bellTasra)
          );
        }
        if (bellNonTasra.length > 0) {
          unitSummaryRows.push(
            buildAggregateRow('Bell-429', 'Bell-429 (Taşra Hariç)', bellNonTasra)
          );
        }
      } else {
        unitSummaryRows.push(buildAggregateRow(unit, unit, items));
      }
    });
  }

  const overallSummaryRow = isAllUnits
    ? buildAggregateRow('Diğer', 'TOPLAM (Genel Ortalama)', nonDbyForAvg)
    : null;

  const sheet1Name = 'Özet İstatistikler';
  const sheet2Name = isAllUnits ? 'Birim Bazlı Dağılım' : 'Görev ve FMI Periyotları';
  const sheet3Name = 'Grafik Analizi';
  const sheet4Name = 'Program Takvimi (Grid)';
  const sheet5Name = 'Yangın Sezonu Haftalık Planlar';
  const deptDisplayLabel = isAllUnits ? 'Tüm Birimler' : department;

  const wb = new ExcelJS.Workbook();
  wb.creator = 'Hava Filo Planlama Sistemi';
  wb.created = new Date();

  // =========================================================================
  // SHEET 1: ÖZET İSTATİSTİKLER (Fully Styled, Merged Headers, Live Formulas)
  // =========================================================================
  const fixedCols1 = 3;
  const orderColIdx1 = 0;
  const unitColIdx1 = isAllUnits ? 1 : -1;
  const nameColIdx1 = isAllUnits ? -1 : 1;
  const roleColIdx1 = 2; // In isAllUnits mode, holds Personel Sayısı

  const ws1 = wb.addWorksheet(sheet1Name, {
    views: [{ state: 'frozen', xSplit: fixedCols1, ySplit: 4 }],
  });

  const totalCols1 =
    fixedCols1 +
    fieldLocations.length * 2 +
    2 +
    (hasSupportDuties ? 2 : 0) +
    (hasStandbyLocations ? 2 : 0) +
    2 +
    3;
  const lastColLetter1 = colIndexToLetter(totalCols1 - 1);

  // Row 1: Title Banner
  ws1.mergeCells(`A1:${lastColLetter1}1`);
  const r1Title = ws1.getCell('A1');
  r1Title.value = isAllUnits
    ? `${deptDisplayLabel} · ${personnelType} — BİRİM ORTALAMALARI VE GÖREV DAĞILIM RAPORU`
    : `${deptDisplayLabel} · ${personnelType} — SEZON İSTATİSTİK VE GÖREV DAĞILIM RAPORU`;
  r1Title.font = { name: 'Calibri', size: 13, bold: true, color: { argb: 'FFFFFFFF' } };
  r1Title.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E1B4B' } };
  r1Title.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws1.getRow(1).height = 28;

  // Row 2: Subtitle / Season KPI
  ws1.mergeCells(`A2:${lastColLetter1}2`);
  const r2Sub = ws1.getCell('A2');
  r2Sub.value = isAllUnits
    ? `Sezon: ${seasonRangeLabel} (${totalSeasonDays} Gün)  |  Toplam ${unitSummaryRows.length} Birim (${sortedForExcel.length} Personel) — Kişi Başı Ortalamalar  |  Aktif Dış Görev Bölgesi: ${fieldLocations.map(l => l.name).join(', ')}`
    : `Sezon: ${seasonRangeLabel} (${totalSeasonDays} Gün)  |  Toplam Kadro: ${sortedForExcel.length} Personel  |  Aktif Dış Görev Bölgesi: ${fieldLocations.map(l => l.name).join(', ')}`;
  r2Sub.font = { name: 'Calibri', size: 10, italic: true, color: { argb: 'FF312E81' } };
  r2Sub.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEEF2FF' } };
  r2Sub.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws1.getRow(2).height = 20;

  // Row 3 & Row 4: Grouped Multi-level Headers
  ws1.getRow(3).height = 22;
  ws1.getRow(4).height = 20;

  const setMergedVerticalHeader = (colIdx: number, title: string, bgHex: string, fgHex = 'FF0F172A') => {
    const colL = colIndexToLetter(colIdx);
    ws1.mergeCells(`${colL}3:${colL}4`);
    const cell = ws1.getCell(`${colL}3`);
    cell.value = title;
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: fgHex } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bgHex } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    ws1.getCell(`${colL}3`).border = headerBorder;
    ws1.getCell(`${colL}4`).border = headerBorder;
  };

  setMergedVerticalHeader(orderColIdx1, 'Sıra No', 'FFE2E8F0');
  if (isAllUnits) {
    setMergedVerticalHeader(unitColIdx1, 'Birim', 'FFCBD5E1');
    setMergedVerticalHeader(roleColIdx1, 'Personel Sayısı', 'FFE2E8F0');
  } else {
    setMergedVerticalHeader(nameColIdx1, 'Personel Adı', 'FFE2E8F0');
    setMergedVerticalHeader(roleColIdx1, 'Görevi', 'FFE2E8F0');
  }

  let cPtr = fixedCols1;
  const setGroupedRegionHeader = (title: string, groupBg: string, subBg: string, textHex = 'FF1E1B4B') => {
    const c1 = colIndexToLetter(cPtr);
    const c2 = colIndexToLetter(cPtr + 1);
    ws1.mergeCells(`${c1}3:${c2}3`);
    const topCell = ws1.getCell(`${c1}3`);
    topCell.value = title;
    topCell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: textHex } };
    topCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: groupBg } };
    topCell.alignment = { vertical: 'middle', horizontal: 'center' };
    ws1.getCell(`${c1}3`).border = thinBorder;
    ws1.getCell(`${c2}3`).border = thinBorder;

    const subLabels = isAllUnits ? ['Ort. Periyot', 'Ort. Gün'] : ['Periyot', 'Gün'];
    subLabels.forEach((sub, offset) => {
      const subCell = ws1.getCell(`${colIndexToLetter(cPtr + offset)}4`);
      subCell.value = sub;
      subCell.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: 'FF334155' } };
      subCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: subBg } };
      subCell.alignment = { vertical: 'middle', horizontal: 'center' };
      subCell.border = headerBorder;
    });

    cPtr += 2;
  };

  fieldLocations.forEach(loc => {
    setGroupedRegionHeader(loc.name, 'FFE0E7FF', 'FFEEF2FF', 'FF1E1B4B');
  });

  const dutyPeriodsColIdx = cPtr;
  const dutyDaysColIdx = cPtr + 1;
  setGroupedRegionHeader('Toplam Dış Görev', 'FFC7D2FE', 'FFE0E7FF', 'FF1E1B4B');

  let supportDaysColIdx = -1;
  if (hasSupportDuties) {
    supportDaysColIdx = cPtr + 1;
    setGroupedRegionHeader(supportBarLabel, 'FFCFFAFE', 'FFECFEFF', 'FF155E75');
  }

  let standbyDaysColIdx = -1;
  if (hasStandbyLocations) {
    standbyDaysColIdx = cPtr + 1;
    setGroupedRegionHeader(standbyBarLabel, 'FFFEF3C7', 'FFFFFBEB', 'FF78350F');
  }

  const fmiDaysColIdx = cPtr + 1;
  setGroupedRegionHeader('FMI Dinlenme', 'FFF3E8FF', 'FFFAF5FF', 'FF581C87');

  const plannedLeaveDaysColIdx = cPtr;
  setMergedVerticalHeader(
    plannedLeaveDaysColIdx,
    isAllUnits ? 'Tahmini Yıllık İzin (Ort. Gün)' : 'Tahmini Yıllık İzin (Gün)',
    'FFD1FAE5',
    'FF065F46'
  );
  cPtr += 1;

  const ankaraDaysColIdx = cPtr;
  setMergedVerticalHeader(
    ankaraDaysColIdx,
    isAllUnits ? `${ankaraLabel} (Ort. Gün)` : `${ankaraLabel} (Gün)`,
    'FFE0F2FE',
    'FF0369A1'
  );
  cPtr += 1;

  const totalDaysColIdx = cPtr;
  setMergedVerticalHeader(
    totalDaysColIdx,
    isAllUnits ? 'Toplam Gün Ortalaması' : 'Toplam Gün Sayısı',
    'FFCBD5E1',
    'FF0F172A'
  );

  // Column widths
  ws1.getColumn(orderColIdx1 + 1).width = 9;
  if (isAllUnits) {
    ws1.getColumn(unitColIdx1 + 1).width = 28;
    ws1.getColumn(roleColIdx1 + 1).width = 16;
  } else {
    ws1.getColumn(nameColIdx1 + 1).width = 30;
    ws1.getColumn(roleColIdx1 + 1).width = 24;
  }
  for (let i = fixedCols1; i < totalCols1; i++) {
    ws1.getColumn(i + 1).width = i >= plannedLeaveDaysColIdx ? 22 : isAllUnits ? 13 : 12;
  }

  // Data rows start at Row 5
  const s1FirstDataRow = 5;
  let s1OverallRowNum = -1;

  if (isAllUnits) {
    const writeUnitAggregateRow = (
      rNum: number,
      orderLabel: string | number,
      agg: UnitAggregateRow,
      customBg?: string,
      customFg?: string,
      isSummary = false
    ) => {
      const row = ws1.getRow(rNum);
      row.height = isSummary ? 22 : 21;
      const uSt = UNIT_EXCEL_STYLES[agg.unit];
      const vals: Array<number | string | { formula: string; result: number }> = [
        orderLabel,
        agg.label,
        agg.count,
      ];
      agg.locAvgs.forEach(la => {
        vals.push(la.periodsAvg, la.daysAvg);
      });
      vals.push(agg.dutyPeriodsAvg, agg.dutyDaysAvg);
      if (hasSupportDuties) {
        vals.push(agg.supportDutyPeriodsAvg, agg.supportDutyDaysAvg);
      }
      if (hasStandbyLocations) {
        vals.push(agg.ankaraStandbyPeriodsAvg, agg.ankaraStandbyDaysAvg);
      }
      vals.push(agg.fmiPeriodsAvg, agg.fmiDaysAvg, agg.plannedLeaveDaysAvg, agg.ankaraDaysAvg);

      const totColLet = colIndexToLetter(totalDaysColIdx);
      const cntColLet = colIndexToLetter(roleColIdx1);
      const dayFormulaParts = [
        `${colIndexToLetter(dutyDaysColIdx)}${rNum}`,
        ...(hasSupportDuties && supportDaysColIdx >= 0
          ? [`${colIndexToLetter(supportDaysColIdx)}${rNum}`]
          : []),
        ...(hasStandbyLocations && standbyDaysColIdx >= 0
          ? [`${colIndexToLetter(standbyDaysColIdx)}${rNum}`]
          : []),
        `${colIndexToLetter(fmiDaysColIdx)}${rNum}`,
        ...(agg.unit === 'AT-802' ? [] : [`${colIndexToLetter(plannedLeaveDaysColIdx)}${rNum}`]),
        `${colIndexToLetter(ankaraDaysColIdx)}${rNum}`,
      ];
      if (isSummary) {
        const topLevelRows = unitSummaryRows
          .map((u, uIdx) => ({ u, rowNum: s1FirstDataRow + uIdx }))
          .filter(
            x =>
              x.u.label === 'Bell-429 (Taşra Dahil)' ||
              x.u.unit !== 'Bell-429'
          );
        const wNum = topLevelRows
          .map(x => `${cntColLet}${x.rowNum}*${totColLet}${x.rowNum}`)
          .join('+');
        const wDen = topLevelRows.map(x => `${cntColLet}${x.rowNum}`).join('+');
        vals.push({
          formula: topLevelRows.length > 0 ? `(${wNum})/(${wDen})` : dayFormulaParts.join('+'),
          result: agg.totalDaysAvg,
        });
      } else {
        vals.push({ formula: dayFormulaParts.join('+'), result: agg.totalDaysAvg });
      }

      vals.forEach((val, colIdx) => {
        const cell = row.getCell(colIdx + 1);
        cell.value = val;
        cell.border = isSummary
          ? {
              top: { style: 'medium', color: { argb: 'FF64748B' } },
              bottom: { style: 'thin', color: { argb: 'FF94A3B8' } },
              left: { style: 'thin', color: { argb: 'FF94A3B8' } },
              right: { style: 'thin', color: { argb: 'FF94A3B8' } },
            }
          : thinBorder;

        let bg = customBg || (rNum % 2 === 0 ? 'FFF8FAFC' : 'FFFFFFFF');
        let fg = customFg || 'FF0F172A';
        let bold = isSummary;

        if (colIdx === orderColIdx1) {
          if (!isSummary) fg = 'FF64748B';
          cell.alignment = { vertical: 'middle', horizontal: 'center' };
        } else if (colIdx === unitColIdx1) {
          if (!isSummary) {
            bg = uSt.bg;
            fg = uSt.fg;
          }
          bold = true;
          cell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
        } else if (colIdx === roleColIdx1) {
          cell.alignment = { vertical: 'middle', horizontal: 'center' };
          cell.numFmt = '#,##0';
          bold = true;
        } else {
          const isBellOnlyCol =
            (hasSupportDuties &&
              supportDaysColIdx >= 0 &&
              (colIdx === supportDaysColIdx - 1 || colIdx === supportDaysColIdx)) ||
            (hasStandbyLocations &&
              standbyDaysColIdx >= 0 &&
              (colIdx === standbyDaysColIdx - 1 || colIdx === standbyDaysColIdx));
          const isNotApplicable = !isSummary && agg.unit !== 'Bell-429' && isBellOnlyCol;
          cell.alignment = {
            vertical: 'middle',
            horizontal: isNotApplicable ? 'center' : 'right',
          };
          cell.numFmt = isNotApplicable ? '0.0;0.0;"—"' : '#,##0.0';
          if ((val === 0 && !isSummary) || isNotApplicable) fg = 'FFCBD5E1';
        }

        if (!isSummary) {
          if (colIdx === dutyPeriodsColIdx || colIdx === dutyDaysColIdx) {
            bg = 'FFEEF2FF';
            fg = 'FF312E81';
            bold = true;
          } else if (
            hasSupportDuties &&
            (colIdx === supportDaysColIdx - 1 || colIdx === supportDaysColIdx) &&
            typeof val === 'number' &&
            val > 0
          ) {
            bg = 'FFECFEFF';
            fg = 'FF0E7490';
            bold = true;
          } else if (
            hasStandbyLocations &&
            (colIdx === standbyDaysColIdx - 1 || colIdx === standbyDaysColIdx) &&
            typeof val === 'number' &&
            val > 0
          ) {
            bg = 'FFFFFBEB';
            fg = 'FF92400E';
            bold = true;
          } else if (colIdx === fmiDaysColIdx - 1 || colIdx === fmiDaysColIdx) {
            bg = 'FFFAF5FF';
            fg = 'FF6B21A8';
            bold = colIdx === fmiDaysColIdx;
          } else if (colIdx === plannedLeaveDaysColIdx) {
            bg = 'FFECFDF5';
            fg = 'FF065F46';
            bold = true;
          } else if (colIdx === ankaraDaysColIdx) {
            bg = 'FFF0F9FF';
            fg = 'FF0369A1';
            bold = true;
          } else if (colIdx === totalDaysColIdx) {
            bg = 'FFF1F5F9';
            fg = 'FF0F172A';
            bold = true;
          }
        }

        cell.font = { name: 'Calibri', size: 10, bold, color: { argb: fg } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } };
      });
    };

    unitSummaryRows.forEach((agg, idx) => {
      writeUnitAggregateRow(s1FirstDataRow + idx, idx + 1, agg);
    });

    let nextSummaryRow = s1FirstDataRow + unitSummaryRows.length;
    if (overallSummaryRow && nonDbyForAvg.length > 0) {
      s1OverallRowNum = nextSummaryRow++;
      writeUnitAggregateRow(s1OverallRowNum, 'Σ', overallSummaryRow, 'FFE2E8F0', 'FF0F172A', true);
    }

    if (dbyExclusionNote) {
      const noteRowNum = nextSummaryRow++;
      const lastColLet1 = colIndexToLetter(totalCols1 - 1);
      ws1.mergeCells(`A${noteRowNum}:${lastColLet1}${noteRowNum}`);
      const nc = ws1.getCell(`A${noteRowNum}`);
      nc.value = `Not: ${dbyExclusionNote}`;
      nc.font = { name: 'Calibri', size: 9.5, italic: true, bold: true, color: { argb: 'FF92400E' } };
      nc.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } };
      nc.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
      nc.border = thinBorder;
      ws1.getRow(noteRowNum).height = 20;
    }

    if (unitSummaryRows.some(u => u.unit === 'AT-802')) {
      const atNoteRowNum = nextSummaryRow++;
      const lastColLet1 = colIndexToLetter(totalCols1 - 1);
      ws1.mergeCells(`A${atNoteRowNum}:${lastColLet1}${atNoteRowNum}`);
      const ac = ws1.getCell(`A${atNoteRowNum}`);
      ac.value = `Not (AT-802): ${AT802_MESAI_LEAVE_NOTE} Tahmini Yıllık İzin sütununda Ankara Mesaide kalan toplam gün sayısı gösterilir (Toplam Gün hesabında çift sayılmaz).`;
      ac.font = { name: 'Calibri', size: 9.5, italic: true, color: { argb: 'FF065F46' } };
      ac.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFECFDF5' } };
      ac.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
      ac.border = thinBorder;
      ws1.getRow(atNoteRowNum).height = 20;
    }

    // Ankara 1 + Ankara 2 Kişi Bazlı Bekleme ve Ortalama Doğrulama Tablosu (TÜMÜ Sayfa 1)
    if (hasStandbyLocations && standbyDaysColIdx >= 0) {
      const standbyLocs = locations.filter(isBell429StandbyRegion);
      const sb1Loc =
        standbyLocs.find(l => l.id === 'reg-ankara-1-bekleme' || /ankara\s*1/i.test(l.name || '')) ||
        standbyLocs[0];
      const sb2Loc =
        standbyLocs.find(
          l => l !== sb1Loc && (l.id === 'reg-ankara-2-bekleme' || /ankara\s*2/i.test(l.name || ''))
        ) || standbyLocs.find(l => l !== sb1Loc);

      const b429All = sortedForExcel.filter(p => p.resolvedUnit === 'Bell-429');
      const b429Tasra = b429All.filter(p => p.isTasra && !p.isDby);
      const b429NonTasraNonDby = b429All.filter(p => !p.isTasra && !p.isDby);
      const b429Dby = b429All.filter(p => p.isDby);
      const b429ForAvg = [...b429Tasra, ...b429NonTasraNonDby];
      const orderedB429 = [...b429Tasra, ...b429NonTasraNonDby, ...b429Dby];

      if (orderedB429.length > 0) {
        let curRow = nextSummaryRow + 1;
        ws1.mergeCells(`A${curRow}:G${curRow}`);
        const secTitle = ws1.getCell(`A${curRow}`);
        secTitle.value = 'ANKARA 1/2 BEKLEME — KİŞİ BAZLI TOPLAM VE ORTALAMA DOĞRULAMASI (BELL-429)';
        secTitle.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FF78350F' } };
        secTitle.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } };
        secTitle.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
        secTitle.border = headerBorder;
        ws1.getRow(curRow).height = 22;
        curRow += 1;

        const subHeaders = [
          'Sıra',
          'Personel Adı',
          'Grup',
          sb1Loc?.name || 'Ankara 1 Bekleme',
          sb2Loc?.name || 'Ankara 2 Bekleme',
          'Toplam (Ankara 1+2)',
          'Periyot',
        ];
        const hdrRow = ws1.getRow(curRow);
        hdrRow.height = 21;
        subHeaders.forEach((h, ci) => {
          const c = hdrRow.getCell(ci + 1);
          c.value = h;
          c.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: 'FF334155' } };
          c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFDE68A' } };
          c.alignment = { vertical: 'middle', horizontal: ci <= 2 ? 'left' : 'center', wrapText: true };
          c.border = headerBorder;
        });
        curRow += 1;

        const b429StartRow = curRow;
        const b429AvgEndRow = curRow + b429ForAvg.length - 1;
        const tasraStartRow = curRow;
        let tasraEndRow = curRow - 1;
        let nonTasraStartRow = curRow;
        let nonTasraEndRow = curRow - 1;

        const getLocDays = (p: (typeof sortedForExcel)[number], locObj?: Location) =>
          locObj
            ? p.assignments
                .filter(a => a.type === 'GOREV' && a.locationId === locObj.id)
                .reduce((acc, a) => acc + getDaysDiff(a.startDate, a.endDate), 0)
            : 0;

        orderedB429.forEach((p, idx) => {
          const rNum = curRow++;
          if (!p.isDby) {
            if (idx < b429Tasra.length) {
              tasraEndRow = rNum;
              nonTasraStartRow = rNum + 1;
            } else {
              nonTasraEndRow = rNum;
            }
          }
          const d1 = getLocDays(p, sb1Loc);
          const d2 = getLocDays(p, sb2Loc);
          const row = ws1.getRow(rNum);
          row.height = 19;
          const rowBg = p.isDby
            ? 'FFF1F5F9'
            : p.isTasra
            ? 'FFFFFBEB'
            : idx % 2 === 1
            ? 'FFF8FAFC'
            : 'FFFFFFFF';
          const groupLabel = p.isDby
            ? 'DBY (Ort. Dışı)'
            : p.isTasra
            ? 'Taşra'
            : 'Taşra Hariç';
          const vals: Array<number | string | { formula: string; result: number }> = [
            idx + 1,
            p.fullName,
            groupLabel,
            d1,
            d2,
            { formula: `D${rNum}+E${rNum}`, result: d1 + d2 },
            p.ankaraStandbyPeriods,
          ];
          vals.forEach((v, ci) => {
            const c = row.getCell(ci + 1);
            c.value = v;
            c.font = {
              name: 'Calibri',
              size: 10,
              bold: ci === 5 && !p.isDby,
              italic: p.isDby,
              color: { argb: p.isDby ? 'FF64748B' : ci === 5 ? 'FF92400E' : 'FF0F172A' },
            };
            c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: rowBg } };
            c.border = thinBorder;
            c.alignment = {
              vertical: 'middle',
              horizontal: ci === 0 || ci === 2 || ci === 6 ? 'center' : ci === 1 ? 'left' : 'right',
            };
            if (ci >= 3) c.numFmt = '#,##0';
          });
        });

        const avgRowSpecs: Array<{
          label: string;
          start: number;
          end: number;
          subset: typeof b429ForAvg;
          bg: string;
          fg: string;
          summaryIdx: number;
        }> = [
          {
            label: 'Bell-429 (Taşra Dahil, DBY Hariç) Ort.',
            start: b429StartRow,
            end: b429AvgEndRow,
            subset: b429ForAvg,
            bg: 'FFE2E8F0',
            fg: 'FF0F172A',
            summaryIdx: unitSummaryRows.findIndex(u => u.label === 'Bell-429 (Taşra Dahil)'),
          },
          ...(b429Tasra.length > 0
            ? [
                {
                  label: 'Bell-429 (Taşra) Ort.',
                  start: tasraStartRow,
                  end: tasraEndRow,
                  subset: b429Tasra,
                  bg: 'FFFEF3C7',
                  fg: 'FF92400E',
                  summaryIdx: unitSummaryRows.findIndex(u => u.label === 'Bell-429 (Taşra)'),
                },
              ]
            : []),
          ...(b429NonTasraNonDby.length > 0
            ? [
                {
                  label: 'Bell-429 (Taşra & DBY Hariç) Ort.',
                  start: nonTasraStartRow,
                  end: nonTasraEndRow,
                  subset: b429NonTasraNonDby,
                  bg: 'FFECFDF5',
                  fg: 'FF065F46',
                  summaryIdx: unitSummaryRows.findIndex(u => u.label === 'Bell-429 (Taşra Hariç)'),
                },
              ]
            : []),
        ];

        const sbDaysLetter = colIndexToLetter(standbyDaysColIdx);
        const sbPerLetter = colIndexToLetter(standbyDaysColIdx - 1);

        avgRowSpecs.forEach(spec => {
          const rNum = curRow++;
          const row = ws1.getRow(rNum);
          row.height = 20;
          const nSub = Math.max(1, spec.subset.length);
          const avgD1 = Number(
            (spec.subset.reduce((s, p) => s + getLocDays(p, sb1Loc), 0) / nSub).toFixed(1)
          );
          const avgD2 = Number(
            (spec.subset.reduce((s, p) => s + getLocDays(p, sb2Loc), 0) / nSub).toFixed(1)
          );
          const avgTot = Number(
            (spec.subset.reduce((s, p) => s + p.ankaraStandbyDays, 0) / nSub).toFixed(1)
          );
          const avgPer = Number(
            (spec.subset.reduce((s, p) => s + p.ankaraStandbyPeriods, 0) / nSub).toFixed(1)
          );
          const cells: Array<number | string | { formula: string; result: number }> = [
            'Ø',
            spec.label,
            `${spec.subset.length} Kişi`,
            { formula: `AVERAGE(D${spec.start}:D${spec.end})`, result: avgD1 },
            { formula: `AVERAGE(E${spec.start}:E${spec.end})`, result: avgD2 },
            { formula: `AVERAGE(F${spec.start}:F${spec.end})`, result: avgTot },
            { formula: `AVERAGE(G${spec.start}:G${spec.end})`, result: avgPer },
          ];
          cells.forEach((v, ci) => {
            const c = row.getCell(ci + 1);
            c.value = v;
            c.font = { name: 'Calibri', size: 10, bold: true, color: { argb: spec.fg } };
            c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: spec.bg } };
            c.border = thinBorder;
            c.alignment = {
              vertical: 'middle',
              horizontal: ci === 0 || ci === 2 ? 'center' : ci === 1 ? 'left' : 'right',
            };
            if (ci >= 3) c.numFmt = '#,##0.0';
          });

          if (spec.summaryIdx >= 0) {
            const s1Row = s1FirstDataRow + spec.summaryIdx;
            ws1.getCell(`${sbDaysLetter}${s1Row}`).value = {
              formula: `ROUND(F${rNum},1)`,
              result: avgTot,
            };
            ws1.getCell(`${sbPerLetter}${s1Row}`).value = {
              formula: `ROUND(G${rNum},1)`,
              result: avgPer,
            };
          }
        });

        // Ensure column widths fit the verification table comfortably without shrinking main columns
        if ((ws1.getColumn(4).width || 0) < 18) ws1.getColumn(4).width = 18;
        if ((ws1.getColumn(5).width || 0) < 18) ws1.getColumn(5).width = 18;
        if ((ws1.getColumn(6).width || 0) < 19) ws1.getColumn(6).width = 19;
        if (b429Dby.length > 0) {
          const dbySbRow = curRow++;
          ws1.mergeCells(`A${dbySbRow}:G${dbySbRow}`);
          const dc = ws1.getCell(`A${dbySbRow}`);
          dc.value = `Not: Birim ortalamalarına Daire Başkan Yardımcıları (${b429Dby.map(x => x.fullName).join(', ')}) dahil edilmemiştir.`;
          dc.font = { name: 'Calibri', size: 9, italic: true, color: { argb: 'FF92400E' } };
          dc.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } };
          dc.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
          dc.border = thinBorder;
          ws1.getRow(dbySbRow).height = 19;
        }
      }
    }
  } else {
    sortedForExcel.forEach((d, idx) => {
      const rNum = s1FirstDataRow + idx;
      const row = ws1.getRow(rNum);
      row.height = 19;
      const zebraFill = idx % 2 === 1 ? 'FFF8FAFC' : 'FFFFFFFF';

      const vals: Array<number | string | { formula: string; result: number }> = [
        d.orderNo,
        d.fullName,
        d.role,
      ];
      fieldLocations.forEach(loc => {
        const items = d.assignments.filter(
          a => a.type === 'GOREV' && !a.isSupportDuty && a.locationId === loc.id
        );
        const days = items.reduce((s, a) => s + getDaysDiff(a.startDate, a.endDate), 0);
        vals.push(items.length, days);
      });
      vals.push(d.dutyPeriods, d.dutyDays);
      if (hasSupportDuties) {
        vals.push(d.supportDutyPeriods, d.supportDutyDays);
      }
      if (hasStandbyLocations) {
        vals.push(d.ankaraStandbyPeriods, d.ankaraStandbyDays);
      }
      vals.push(d.fmiPeriods, d.fmiDays, d.plannedLeaveDays, d.ankaraDays);

      const dayFormulaParts = [
        `${colIndexToLetter(dutyDaysColIdx)}${rNum}`,
        ...(hasSupportDuties && supportDaysColIdx >= 0
          ? [`${colIndexToLetter(supportDaysColIdx)}${rNum}`]
          : []),
        ...(hasStandbyLocations && standbyDaysColIdx >= 0
          ? [`${colIndexToLetter(standbyDaysColIdx)}${rNum}`]
          : []),
        `${colIndexToLetter(fmiDaysColIdx)}${rNum}`,
        ...(department === 'AT-802' ? [] : [`${colIndexToLetter(plannedLeaveDaysColIdx)}${rNum}`]),
        `${colIndexToLetter(ankaraDaysColIdx)}${rNum}`,
      ];
      vals.push({ formula: dayFormulaParts.join('+'), result: d.totalDays });

      vals.forEach((val, colIdx) => {
        const cell = row.getCell(colIdx + 1);
        cell.value = val;
        cell.border = thinBorder;

        let bg = zebraFill;
        let fg = 'FF0F172A';
        let bold = false;

        if (colIdx === orderColIdx1) {
          fg = 'FF64748B';
          cell.alignment = { vertical: 'middle', horizontal: 'center' };
        } else if (colIdx === nameColIdx1) {
          bold = true;
          cell.alignment = { vertical: 'middle', horizontal: 'left' };
        } else if (colIdx === roleColIdx1) {
          fg = 'FF475569';
          cell.alignment = { vertical: 'middle', horizontal: 'left' };
        } else {
          cell.alignment = { vertical: 'middle', horizontal: 'right' };
          cell.numFmt = '#,##0';
          if (val === 0) fg = 'FFCBD5E1';
        }

        if (colIdx === dutyPeriodsColIdx || colIdx === dutyDaysColIdx) {
          bg = 'FFEEF2FF';
          fg = 'FF312E81';
          bold = true;
        } else if (hasSupportDuties && (colIdx === supportDaysColIdx - 1 || colIdx === supportDaysColIdx)) {
          if (typeof val === 'number' && val > 0) {
            bg = 'FFECFEFF';
            fg = 'FF0E7490';
            bold = true;
          }
        } else if (hasStandbyLocations && (colIdx === standbyDaysColIdx - 1 || colIdx === standbyDaysColIdx)) {
          if (typeof val === 'number' && val > 0) {
            bg = 'FFFFFBEB';
            fg = 'FF92400E';
            bold = true;
          }
        } else if (colIdx === fmiDaysColIdx - 1 || colIdx === fmiDaysColIdx) {
          bg = 'FFFAF5FF';
          fg = 'FF6B21A8';
          bold = colIdx === fmiDaysColIdx;
        } else if (colIdx === plannedLeaveDaysColIdx) {
          bg = 'FFECFDF5';
          fg = 'FF065F46';
          bold = true;
        } else if (colIdx === ankaraDaysColIdx) {
          bg = 'FFF0F9FF';
          fg = 'FF0369A1';
          bold = true;
        } else if (colIdx === totalDaysColIdx) {
          bg = 'FFF1F5F9';
          fg = 'FF0F172A';
          bold = true;
        }

        cell.font = { name: 'Calibri', size: 10, bold, color: { argb: fg } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } };
      });
    });

    // Totals row for single-unit reports
    const s1LastDataRow = s1FirstDataRow + sortedForExcel.length - 1;
    if (sortedForExcel.length > 0) {
      const totRowNum = s1LastDataRow + 1;
      const totRow = ws1.getRow(totRowNum);
      totRow.height = 22;
      totRow.getCell(orderColIdx1 + 1).value = 'Σ';
      totRow.getCell(nameColIdx1 + 1).value = `TOPLAM (${sortedForExcel.length} Personel)`;
      totRow.getCell(roleColIdx1 + 1).value = 'Genel Toplam';

      for (let c = 0; c < totalCols1; c++) {
        const cell = totRow.getCell(c + 1);
        if (c >= fixedCols1) {
          const cLet = colIndexToLetter(c);
          const colSum = sortedForExcel.reduce((acc, _d, idx) => {
            const v = ws1.getRow(s1FirstDataRow + idx).getCell(c + 1).value;
            const n =
              typeof v === 'number'
                ? v
                : typeof v === 'object' && v !== null && 'result' in v && typeof v.result === 'number'
                ? v.result
                : 0;
            return acc + n;
          }, 0);
          cell.value = { formula: `SUM(${cLet}${s1FirstDataRow}:${cLet}${s1LastDataRow})`, result: colSum };
          cell.alignment = { vertical: 'middle', horizontal: 'right' };
          cell.numFmt = '#,##0';
        } else {
          cell.alignment = {
            vertical: 'middle',
            horizontal: c === orderColIdx1 ? 'center' : 'left',
          };
        }
        cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
        cell.border = {
          top: { style: 'medium', color: { argb: 'FF64748B' } },
          bottom: { style: 'double', color: { argb: 'FF475569' } },
          left: { style: 'thin', color: { argb: 'FF94A3B8' } },
          right: { style: 'thin', color: { argb: 'FF94A3B8' } },
        };
      }
    }
  }

  // =========================================================================
  // SHEET 2: BİRİM BAZLI DAĞILIM (TÜMÜ) veya GÖREV VE FMI PERİYOTLARI (Tek Birim)
  // =========================================================================
  const ws2 = wb.addWorksheet(sheet2Name, {
    views: [{ state: 'frozen', ySplit: 3 }],
  });

  if (isAllUnits) {
    const s2Headers = [
      'Birim',
      'Kadro',
      'Kategori',
      'Toplam Gün',
      'Kişi Başı Ort.',
      'Min Gün',
      'Max Gün',
    ];
    const lastColLetter2 = colIndexToLetter(s2Headers.length - 1);

    ws2.mergeCells(`A1:${lastColLetter2}1`);
    const ws2Title = ws2.getCell('A1');
    ws2Title.value = `${deptDisplayLabel} · ${personnelType} — BİRİM BAZLI DAĞILIM KARŞILAŞTIRMA`;
    ws2Title.font = { name: 'Calibri', size: 13, bold: true, color: { argb: 'FFFFFFFF' } };
    ws2Title.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF312E81' } };
    ws2Title.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    ws2.getRow(1).height = 28;

    ws2.mergeCells(`A2:${lastColLetter2}2`);
    const ws2Sub = ws2.getCell('A2');
    ws2Sub.value = `Sezon: ${seasonRangeLabel} (${totalSeasonDays} Gün) · Kişi bazlı satır içermez; her birim için toplam, kişi başı ortalama, minimum ve maksimum gün dağılımı${
      dbyExclusionNote ? ` · ${dbyExclusionNote}` : ''
    }`;
    ws2Sub.font = { name: 'Calibri', size: 10, italic: true, color: { argb: 'FF312E81' } };
    ws2Sub.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEEF2FF' } };
    ws2Sub.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    ws2.getRow(2).height = 20;

    const ws2HeaderRow = ws2.getRow(3);
    ws2HeaderRow.height = 22;
    s2Headers.forEach((h, idx) => {
      const cell = ws2HeaderRow.getCell(idx + 1);
      cell.value = h;
      cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF4338CA' } };
      cell.alignment = {
        vertical: 'middle',
        horizontal: idx === 0 || idx === 1 ? 'center' : idx === 2 ? 'left' : 'right',
      };
      cell.border = headerBorder;
    });

    [28, 11, 28, 15, 16, 13, 13].forEach((w, idx) => {
      ws2.getColumn(idx + 1).width = w;
    });

    const catSpecs: Array<{
      label: string;
      bg: string;
      fg: string;
      pick: (p: (typeof sortedForExcel)[number]) => number;
    }> = [
      { label: 'Dış Görev', bg: 'FFE0E7FF', fg: 'FF312E81', pick: p => p.dutyDays },
      ...(hasSupportDuties
        ? [{ label: supportBarLabel, bg: 'FFCFFAFE', fg: 'FF155E75', pick: (p: (typeof sortedForExcel)[number]) => p.supportDutyDays }]
        : []),
      ...(hasStandbyLocations
        ? [{ label: standbyBarLabel, bg: 'FFFEF3C7', fg: 'FF92400E', pick: (p: (typeof sortedForExcel)[number]) => p.ankaraStandbyDays }]
        : []),
      { label: 'FMI Dinlenme', bg: 'FFF3E8FF', fg: 'FF6B21A8', pick: p => p.fmiDays },
      { label: 'Tahmini Yıllık İzin (FMİ Sonrası)', bg: 'FFD1FAE5', fg: 'FF065F46', pick: p => p.plannedLeaveDays || 0 },
      { label: ankaraLabel, bg: 'FFE0F2FE', fg: 'FF0369A1', pick: p => p.ankaraDays },
    ];

    let rPtr = 4;
    unitSummaryRows.forEach((u, uIdx) => {
      const uSt = UNIT_EXCEL_STYLES[u.unit];
      const unitCatSpecs = catSpecs.filter(cat => {
        if (
          u.unit !== 'Bell-429' &&
          (cat.label === standbyBarLabel || cat.label === supportBarLabel)
        ) {
          return false;
        }
        return true;
      });
      unitCatSpecs.forEach((cat, cIdx) => {
        const vals = u.items.map(cat.pick);
        const sum = vals.reduce((a, b) => a + b, 0);
        const avg = vals.length > 0 ? Number((sum / vals.length).toFixed(1)) : 0;
        const min = vals.length > 0 ? Math.min(...vals) : 0;
        const max = vals.length > 0 ? Math.max(...vals) : 0;

        const row = ws2.getRow(rPtr++);
        row.height = 20;
        const zebra = cIdx % 2 === 1 ? 'FFF8FAFC' : 'FFFFFFFF';
        const rowData = [u.label, u.count, cat.label, sum, avg, min, max];
        rowData.forEach((val, colIdx) => {
          const cell = row.getCell(colIdx + 1);
          cell.value = val;
          cell.border =
            cIdx === 0 && uIdx > 0
              ? { ...thinBorder, top: { style: 'medium', color: { argb: 'FF475569' } } }
              : thinBorder;

          if (colIdx === 0) {
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: uSt.bg } };
            cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: uSt.fg } };
            cell.alignment = { vertical: 'middle', horizontal: 'center' };
          } else if (colIdx === 1) {
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: zebra } };
            cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF334155' } };
            cell.alignment = { vertical: 'middle', horizontal: 'center' };
            cell.numFmt = '#,##0';
          } else if (colIdx === 2) {
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: cat.bg } };
            cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: cat.fg } };
            cell.alignment = { vertical: 'middle', horizontal: 'left' };
          } else {
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: zebra } };
            cell.font = {
              name: 'Calibri',
              size: 10,
              bold: colIdx === 4,
              color: { argb: colIdx === 4 ? cat.fg : 'FF0F172A' },
            };
            cell.alignment = { vertical: 'middle', horizontal: 'right' };
            cell.numFmt = colIdx === 4 ? '#,##0.0' : '#,##0';
          }
        });
      });
    });
  } else {
    const sheet2Headers = [
      'Sıra No',
      'Personel Adı',
      'Görevi',
      'Tür',
      'Bölge',
      'Tarih Aralığı',
      'Başlangıç',
      'Bitiş',
      'Gün Sayısı',
    ];
    const lastColLetter2 = colIndexToLetter(sheet2Headers.length - 1);

    ws2.mergeCells(`A1:${lastColLetter2}1`);
    const ws2Title = ws2.getCell('A1');
    ws2Title.value = `${deptDisplayLabel} · ${personnelType} — PERSONEL GÖREV VE FMI PERİYOT KRONOLOJİSİ`;
    ws2Title.font = { name: 'Calibri', size: 13, bold: true, color: { argb: 'FFFFFFFF' } };
    ws2Title.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF312E81' } };
    ws2Title.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    ws2.getRow(1).height = 28;

    ws2.mergeCells(`A2:${lastColLetter2}2`);
    const ws2Sub = ws2.getCell('A2');
    ws2Sub.value = `Sezon: ${seasonRangeLabel} (${totalSeasonDays} Gün) · Tüm dış görevler, Ankara bekleme nöbetleri ve FMI dinlenme dönemleri`;
    ws2Sub.font = { name: 'Calibri', size: 10, italic: true, color: { argb: 'FF312E81' } };
    ws2Sub.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEEF2FF' } };
    ws2Sub.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    ws2.getRow(2).height = 20;

    const s2OrderCol = 0;
    const s2NameCol = 1;
    const s2TypeCol = 3;
    const s2StartCol = 6;
    const s2EndCol = 7;
    const s2DaysCol = 8;

    const ws2HeaderRow = ws2.getRow(3);
    ws2HeaderRow.height = 22;
    sheet2Headers.forEach((h, idx) => {
      const cell = ws2HeaderRow.getCell(idx + 1);
      cell.value = h;
      cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF4338CA' } };
      cell.alignment = {
        vertical: 'middle',
        horizontal:
          idx === s2OrderCol || idx === s2StartCol || idx === s2EndCol
            ? 'center'
            : idx === s2DaysCol
            ? 'right'
            : 'left',
      };
      cell.border = headerBorder;
    });

    [10, 28, 23, 20, 22, 24, 13, 13, 12].forEach((w, idx) => {
      ws2.getColumn(idx + 1).width = w;
    });

    let ws2RowIdx = 4;
    sortedForExcel.forEach(d => {
      const sortedAssignments = [...d.assignments].sort((a, b) =>
        a.startDate.localeCompare(b.startDate)
      );
      sortedAssignments.forEach(a => {
        const loc = locations.find(l => l.id === a.locationId);
        const days = getDaysDiff(a.startDate, a.endDate);
        const isStandby =
          department === 'Bell-429' &&
          a.locationId &&
          isBell429StandbyRegion({ id: a.locationId });
        const isSupport = Boolean(a.isSupportDuty);

        const row = ws2.getRow(ws2RowIdx);
        row.height = 19;
        const zebra = ws2RowIdx % 2 === 1 ? 'FFF8FAFC' : 'FFFFFFFF';
        const kindLabel =
          a.type === 'FMI'
            ? 'FMI Dinlenme'
            : isStandby
            ? standbyBarLabel
            : isSupport
            ? supportBarLabel
            : 'Dış Görev';

        const values = [
          d.orderNo,
          d.fullName,
          d.role,
          kindLabel,
          loc ? loc.name : a.type === 'FMI' ? 'FMI' : ankaraLabel,
          formatDateRange(a.startDate, a.endDate),
          a.startDate,
          a.endDate,
          days,
        ];

        values.forEach((val, colIdx) => {
          const cell = row.getCell(colIdx + 1);
          cell.value = val;
          cell.border = thinBorder;

          let bg = zebra;
          let fg = 'FF0F172A';
          let bold = colIdx === s2NameCol || colIdx === s2DaysCol;

          if (colIdx === s2TypeCol) {
            if (a.type === 'FMI') {
              bg = 'FFF3E8FF';
              fg = 'FF6B21A8';
            } else if (isStandby) {
              bg = 'FFFEF3C7';
              fg = 'FF92400E';
            } else if (isSupport) {
              bg = 'FFCFFAFE';
              fg = 'FF155E75';
            } else {
              bg = 'FFE0E7FF';
              fg = 'FF312E81';
            }
            bold = true;
          }

          cell.font = { name: 'Calibri', size: 10, bold, color: { argb: fg } };
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } };
          cell.alignment = {
            vertical: 'middle',
            horizontal:
              colIdx === s2OrderCol || colIdx === s2StartCol || colIdx === s2EndCol
                ? 'center'
                : colIdx === s2DaysCol
                ? 'right'
                : 'left',
          };
          if (colIdx === s2DaysCol) cell.numFmt = '#,##0';
        });
        ws2RowIdx += 1;
      });
    });
  }

  // =========================================================================
  // SHEET 3: GRAFİK ANALİZİ (Formula-Linked Table + Embedded Chart + PNG Chart)
  // =========================================================================
  const ws3 = wb.addWorksheet(sheet3Name, {
    views: [{ state: 'frozen', ySplit: 4 }],
  });

  const sheet3Headers = isAllUnits
    ? ['Birim', 'Kadro', 'Dış Görev Günü']
    : ['Personel Adı', 'Dış Görev Günü'];
  if (hasSupportDuties) sheet3Headers.push(supportBarLabel);
  if (hasStandbyLocations) sheet3Headers.push(standbyBarLabel);
  sheet3Headers.push('FMI Dinlenme', 'Tahmini Yıllık İzin', ankaraLabel);

  const s3UnitCol = isAllUnits ? 0 : -1;
  const s3CountCol = isAllUnits ? 1 : -1;
  const s3NameCol = isAllUnits ? 0 : 0;
  const s3NumericStartCol = isAllUnits ? 2 : 1;

  const lastColLetter3 = colIndexToLetter(sheet3Headers.length - 1);
  ws3.mergeCells(`A1:${lastColLetter3}1`);
  const ws3Title = ws3.getCell('A1');
  ws3Title.value = isAllUnits
    ? `${deptDisplayLabel} · ${personnelType} — BİRİM ORTALAMALARI GRAFİK ANALİZİ`
    : `${deptDisplayLabel} · ${personnelType} — KÖPRÜLÜ GRAFİK VERİLERİ VE DAĞILIM GRAFİĞİ`;
  ws3Title.font = { name: 'Calibri', size: 12, bold: true, color: { argb: 'FFFFFFFF' } };
  ws3Title.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF065F46' } };
  ws3Title.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws3.getRow(1).height = 28;

  ws3.mergeCells(`A2:${lastColLetter3}2`);
  const ws3Sub = ws3.getCell('A2');
  ws3Sub.value = `Bu tablo '${sheet1Name}' sayfasına formüllerle bağlıdır ve sağdaki sütun grafiği doğrudan bu verilere köprülüdür.`;
  ws3Sub.font = { name: 'Calibri', size: 9.5, italic: true, color: { argb: 'FF065F46' } };
  ws3Sub.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFECFDF5' } };
  ws3Sub.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws3.getRow(2).height = 20;

  ws3.getRow(3).height = 8;

  const ws3HeaderRow = ws3.getRow(4);
  ws3HeaderRow.height = 24;
  const s3HeaderColors = [
    ...(isAllUnits
      ? [
          { bg: 'FFCBD5E1', fg: 'FF0F172A' },
          { bg: 'FFE2E8F0', fg: 'FF0F172A' },
        ]
      : [{ bg: 'FFE2E8F0', fg: 'FF0F172A' }]),
    { bg: 'FFC7D2FE', fg: 'FF1E1B4B' },
    ...(hasSupportDuties ? [{ bg: 'FFCFFAFE', fg: 'FF155E75' }] : []),
    ...(hasStandbyLocations ? [{ bg: 'FFFEF3C7', fg: 'FF78350F' }] : []),
    { bg: 'FFF3E8FF', fg: 'FF581C87' },
    { bg: 'FFD1FAE5', fg: 'FF065F46' },
    { bg: 'FFE0F2FE', fg: 'FF0369A1' },
  ];
  sheet3Headers.forEach((h, idx) => {
    const cell = ws3HeaderRow.getCell(idx + 1);
    cell.value = h;
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: s3HeaderColors[idx].fg } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: s3HeaderColors[idx].bg } };
    cell.alignment = {
      vertical: 'middle',
      horizontal: idx === s3CountCol ? 'center' : idx === s3NameCol ? 'left' : 'right',
      wrapText: true,
    };
    cell.border = headerBorder;
    ws3.getColumn(idx + 1).width =
      idx === s3UnitCol ? 28 : idx === s3CountCol ? 11 : idx === s3NameCol ? 29 : 22;
  });

  const s1NameCol = colIndexToLetter(isAllUnits ? unitColIdx1 : nameColIdx1);
  const s1CountCol = colIndexToLetter(roleColIdx1);
  const s1DutyCol = colIndexToLetter(dutyDaysColIdx);
  const s1SupportCol = supportDaysColIdx >= 0 ? colIndexToLetter(supportDaysColIdx) : '';
  const s1StandbyCol = standbyDaysColIdx >= 0 ? colIndexToLetter(standbyDaysColIdx) : '';
  const s1FmiCol = colIndexToLetter(fmiDaysColIdx);
  const s1PlannedLeaveCol = colIndexToLetter(plannedLeaveDaysColIdx);
  const s1AnkaraCol = colIndexToLetter(ankaraDaysColIdx);

  const s3FirstDataRow = 5;
  let s3LastDataRow = s3FirstDataRow - 1;

  const chartDataRows: Array<ExcelPersonStat & { resolvedUnit: UnitLabel }> = isAllUnits
    ? unitSummaryRows.map((u, idx) => ({
        id: `unit-${u.unit}-${idx}`,
        orderNo: idx + 1,
        fullName: u.label,
        role: `${u.count} Personel`,
        unit: u.unit,
        resolvedUnit: u.unit,
        dutyDays: u.dutyDaysAvg,
        dutyPeriods: u.dutyPeriodsAvg,
        supportDutyDays: u.supportDutyDaysAvg,
        supportDutyPeriods: u.supportDutyPeriodsAvg,
        ankaraStandbyDays: u.ankaraStandbyDaysAvg,
        ankaraStandbyPeriods: u.ankaraStandbyPeriodsAvg,
        fmiDays: u.fmiDaysAvg,
        fmiPeriods: u.fmiPeriodsAvg,
        plannedLeaveDays: u.plannedLeaveDaysAvg,
        ankaraDays: u.ankaraDaysAvg,
        totalDays: u.totalDaysAvg,
        assignments: [],
      }))
    : sortedForExcel;

  if (isAllUnits) {
    const writeS3AggRow = (
      s3RowNum: number,
      s1RowNum: number,
      agg: UnitAggregateRow,
      customBg?: string,
      customFg?: string,
      isSummary = false
    ) => {
      const row = ws3.getRow(s3RowNum);
      row.height = isSummary ? 22 : 21;
      const uSt = UNIT_EXCEL_STYLES[agg.unit];
      const formulas: Array<{ formula: string; result: string | number }> = [
        { formula: `'${sheet1Name}'!${s1NameCol}${s1RowNum}`, result: agg.label },
        { formula: `'${sheet1Name}'!${s1CountCol}${s1RowNum}`, result: agg.count },
        { formula: `'${sheet1Name}'!${s1DutyCol}${s1RowNum}`, result: agg.dutyDaysAvg },
      ];
      if (hasSupportDuties && s1SupportCol) {
        formulas.push({ formula: `'${sheet1Name}'!${s1SupportCol}${s1RowNum}`, result: agg.supportDutyDaysAvg });
      }
      if (hasStandbyLocations && s1StandbyCol) {
        formulas.push({ formula: `'${sheet1Name}'!${s1StandbyCol}${s1RowNum}`, result: agg.ankaraStandbyDaysAvg });
      }
      formulas.push(
        { formula: `'${sheet1Name}'!${s1FmiCol}${s1RowNum}`, result: agg.fmiDaysAvg },
        { formula: `'${sheet1Name}'!${s1PlannedLeaveCol}${s1RowNum}`, result: agg.plannedLeaveDaysAvg },
        { formula: `'${sheet1Name}'!${s1AnkaraCol}${s1RowNum}`, result: agg.ankaraDaysAvg }
      );

      formulas.forEach((item, colIdx) => {
        const cell = row.getCell(colIdx + 1);
        cell.value = item;
        cell.border = isSummary ? headerBorder : thinBorder;
        const bg =
          customBg ||
          (colIdx === 0 ? uSt.bg : s3RowNum % 2 === 0 ? 'FFF8FAFC' : 'FFFFFFFF');
        const fg = customFg || (colIdx === 0 ? uSt.fg : 'FF0F172A');
        cell.font = {
          name: 'Calibri',
          size: 10,
          bold: isSummary || colIdx === 0 || colIdx === 1,
          color: { argb: fg },
        };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } };
        cell.alignment = {
          vertical: 'middle',
          horizontal: colIdx === 0 ? 'left' : colIdx === 1 ? 'center' : 'right',
        };
        if (colIdx === 1) cell.numFmt = '#,##0';
        if (colIdx >= s3NumericStartCol) {
          let numCol = s3NumericStartCol + 1; // dutyDays is at s3NumericStartCol
          const supCol = hasSupportDuties && s1SupportCol ? numCol++ : -1;
          const sbCol = hasStandbyLocations && s1StandbyCol ? numCol++ : -1;
          const isBellOnlyS3 =
            !isSummary && agg.unit !== 'Bell-429' && (colIdx === supCol || colIdx === sbCol);
          cell.numFmt = isBellOnlyS3 ? '0.0;0.0;"—"' : '#,##0.0';
          if (isBellOnlyS3) {
            cell.alignment = { vertical: 'middle', horizontal: 'center' };
            cell.font = { ...cell.font, color: { argb: 'FFCBD5E1' } };
          }
        }
      });
    };

    unitSummaryRows.forEach((agg, idx) => {
      writeS3AggRow(s3FirstDataRow + idx, s1FirstDataRow + idx, agg);
    });
    s3LastDataRow = s3FirstDataRow + unitSummaryRows.length - 1;

    let nextS3Row = s3LastDataRow + 1;
    if (overallSummaryRow && s1OverallRowNum > 0) {
      writeS3AggRow(nextS3Row++, s1OverallRowNum, overallSummaryRow, 'FFE2E8F0', 'FF0F172A', true);
    }
  } else {
    sortedForExcel.forEach((d, idx) => {
      const s1Row = s1FirstDataRow + idx;
      const s3Row = s3FirstDataRow + idx;
      const row = ws3.getRow(s3Row);
      row.height = 19;
      const zebra = idx % 2 === 1 ? 'FFF8FAFC' : 'FFFFFFFF';

      const formulas: Array<{ formula: string; result: string | number }> = [
        { formula: `'${sheet1Name}'!${s1NameCol}${s1Row}`, result: d.fullName },
        { formula: `'${sheet1Name}'!${s1DutyCol}${s1Row}`, result: d.dutyDays },
      ];
      if (hasSupportDuties && s1SupportCol) {
        formulas.push({ formula: `'${sheet1Name}'!${s1SupportCol}${s1Row}`, result: d.supportDutyDays });
      }
      if (hasStandbyLocations && s1StandbyCol) {
        formulas.push({ formula: `'${sheet1Name}'!${s1StandbyCol}${s1Row}`, result: d.ankaraStandbyDays });
      }
      formulas.push(
        { formula: `'${sheet1Name}'!${s1FmiCol}${s1Row}`, result: d.fmiDays },
        { formula: `'${sheet1Name}'!${s1PlannedLeaveCol}${s1Row}`, result: d.plannedLeaveDays || 0 },
        { formula: `'${sheet1Name}'!${s1AnkaraCol}${s1Row}`, result: d.ankaraDays }
      );

      formulas.forEach((item, colIdx) => {
        const cell = row.getCell(colIdx + 1);
        cell.value = item;
        cell.border = thinBorder;
        cell.font = {
          name: 'Calibri',
          size: 10,
          bold: colIdx === s3NameCol,
          color: { argb: 'FF0F172A' },
        };
        cell.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: d.isTasra ? 'FFFFFBEB' : zebra },
        };
        cell.alignment = {
          vertical: 'middle',
          horizontal: colIdx === s3NameCol ? 'left' : 'right',
        };
        if (colIdx >= s3NumericStartCol) cell.numFmt = '#,##0';
      });
    });

    s3LastDataRow = s3FirstDataRow + sortedForExcel.length - 1;
    if (sortedForExcel.length > 0) {
      const totRow = ws3.getRow(s3LastDataRow + 1);
      totRow.height = 22;
      const nameTotCell = totRow.getCell(s3NameCol + 1);
      nameTotCell.value = 'TOPLAM';
      nameTotCell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
      nameTotCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
      nameTotCell.alignment = { vertical: 'middle', horizontal: 'left' };
      nameTotCell.border = headerBorder;

      const colValueSelectors: Array<(d: ExcelPersonStat) => number> = [
        d => d.dutyDays,
        ...(hasSupportDuties ? [(d: ExcelPersonStat) => d.supportDutyDays] : []),
        ...(hasStandbyLocations ? [(d: ExcelPersonStat) => d.ankaraStandbyDays] : []),
        d => d.fmiDays,
        d => d.plannedLeaveDays || 0,
        d => d.ankaraDays,
      ];

      for (let c = s3NumericStartCol; c < sheet3Headers.length; c++) {
        const colL = colIndexToLetter(c);
        const selector = colValueSelectors[c - s3NumericStartCol];
        const sumVal = sortedForExcel.reduce((acc, d) => acc + (selector ? selector(d) : 0), 0);
        const cell = totRow.getCell(c + 1);
        cell.value = { formula: `SUM(${colL}${s3FirstDataRow}:${colL}${s3LastDataRow})`, result: sumVal };
        cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
        cell.alignment = { vertical: 'middle', horizontal: 'right' };
        cell.numFmt = '#,##0';
        cell.border = headerBorder;
      }

      const addAverageSummaryRow = (
        rowNum: number,
        label: string,
        sliceStartIdx: number,
        sliceEndIdx: number,
        bgHex: string,
        fgHex: string
      ) => {
        if (sliceEndIdx < sliceStartIdx) return;
        const rStart = s3FirstDataRow + sliceStartIdx;
        const rEnd = s3FirstDataRow + sliceEndIdx;
        const subset = sortedForExcel.slice(sliceStartIdx, sliceEndIdx + 1);
        const avgRow = ws3.getRow(rowNum);
        avgRow.height = 21;

        const lblCell = avgRow.getCell(s3NameCol + 1);
        lblCell.value = label;
        lblCell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: fgHex } };
        lblCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bgHex } };
        lblCell.alignment = { vertical: 'middle', horizontal: 'left' };
        lblCell.border = thinBorder;

        for (let c = s3NumericStartCol; c < sheet3Headers.length; c++) {
          const colL = colIndexToLetter(c);
          const selector = colValueSelectors[c - s3NumericStartCol];
          const avgVal =
            subset.length > 0
              ? subset.reduce((acc, d) => acc + (selector ? selector(d) : 0), 0) / subset.length
              : 0;
          const cell = avgRow.getCell(c + 1);
          cell.value = {
            formula: `AVERAGE(${colL}${rStart}:${colL}${rEnd})`,
            result: Number(avgVal.toFixed(1)),
          };
          cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: fgHex } };
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bgHex } };
          cell.alignment = { vertical: 'middle', horizontal: 'right' };
          cell.numFmt = '#,##0.0';
          cell.border = thinBorder;
        }
      };

      let nextAvgRow = s3LastDataRow + 2;
      if (tasraCount > 0) {
        addAverageSummaryRow(
          nextAvgRow++,
          'Taşra Ortalaması (Muğla, İzmir, Antalya)',
          0,
          tasraCount - 1,
          'FFFEF3C7',
          'FF92400E'
        );
      }
      if (otherCount > 0) {
        addAverageSummaryRow(
          nextAvgRow++,
          'Diğer Ortalaması',
          tasraCount,
          sortedForExcel.length - 1,
          'FFECFDF5',
          'FF065F46'
        );
      }
    }
  }

  // Embed visual high-res PNG chart in Sheet 3 (guarantees visual stacked bar chart across ALL viewers including Google Sheets / LibreOffice / QuickLook)
  const chartStartColIdx = sheet3Headers.length + 1;
  const chartPngBase64 = renderStackedBarChartPngBase64(
    isAllUnits
      ? `${deptDisplayLabel} · ${personnelType} — Birim Ortalamaları Gün Dağılımı`
      : `${deptDisplayLabel} · ${personnelType} — Gün Dengesi ve Dağılım Grafiği`,
    `Sezon: ${seasonRangeLabel} (${totalSeasonDays} Gün)`,
    chartDataRows,
    hasSupportDuties,
    supportBarLabel,
    hasStandbyLocations,
    standbyBarLabel,
    ankaraLabel,
    totalSeasonDays,
    isAllUnits
  );

  let pngImageAdded = false;
  if (chartPngBase64) {
    const imgId = wb.addImage({
      base64: chartPngBase64,
      extension: 'png',
    });
    // Place high-res visual chart right below the native live Excel chart so both native Excel & web viewers see a crisp chart
    ws3.addImage(imgId, {
      tl: { col: chartStartColIdx, row: 25 },
      ext: { width: 920, height: 410 },
    });
    pngImageAdded = true;
  }

  // =========================================================================
  // SHEET 4 HELPER: PROGRAM TAKVİMİ (GRİD) — Added AFTER ws3 so sheet3/drawing1 indices remain fixed
  // =========================================================================
  const addGridWorksheet = (
    tabName: string,
    bannerTitle: string,
    unitPersonnel: typeof sortedForExcel,
    unitFieldLocs: Location[],
    unitHasStandby: boolean,
    unitHasSupport: boolean,
    currentUnit?: string
  ) => {
    if (allDates.length === 0 || unitPersonnel.length === 0) return;
    const isAt802Sheet = currentUnit === 'AT-802' || (!isAllUnits && department === 'AT-802');
    const ws4 = wb.addWorksheet(tabName, {
      views: [{ state: 'frozen', xSplit: 3, ySplit: 5 }],
      ...(isAt802Sheet
        ? {
            headerFooter: {
              oddHeader: `&C&KBBBBBB&12${AT802_MESAI_LEAVE_NOTE}`,
            },
          }
        : {}),
    });

    const baseRotationDays = Math.max(1, rotationDays || 14);
    const baseFmiDays = Math.max(1, fmiDays || 5);
    const firstDateColLetter = colIndexToLetter(3);
    const lastDateColLetter = colIndexToLetter(3 + allDates.length - 1);

    interface GridSummaryGroup {
      title: string;
      bg: string;
      subBg: string;
      fg: string;
      mergedSingle?: boolean;
      columns: Array<{
        subHeader: string;
        width: number;
        isPeriod?: boolean;
        kind:
          | 'FIELD_DAYS'
          | 'FIELD_PERIOD'
          | 'TOTAL_FIELD_DAYS'
          | 'TOTAL_FIELD_PERIOD'
          | 'SUPPORT_DAYS'
          | 'SUPPORT_PERIOD'
          | 'AB1_DAYS'
          | 'AB1_PERIOD'
          | 'AB2_DAYS'
          | 'AB2_PERIOD'
          | 'FMI_DAYS'
          | 'FMI_PERIOD'
          | 'PLANNED_LEAVE_DAYS'
          | 'ANKARA_DAYS'
          | 'GRAND_TOTAL_DAYS';
        code?: string;
        divisor?: number;
        colIdx: number;
        colLetter: string;
      }>;
    }

    const locStyleById = new Map<string, { bg: string; fg: string }>();
    locations.forEach((l, i) => {
      locStyleById.set(l.id, EXCEL_LOC_FILLS[i % EXCEL_LOC_FILLS.length]);
    });

    const summaryStartColIdx = 3 + allDates.length;
    let sumColCursor = summaryStartColIdx;
    const summaryGroups: GridSummaryGroup[] = [];

    const fieldDayColLetters: string[] = [];
    const fieldPeriodColLetters: string[] = [];

    unitFieldLocs.forEach((loc, idx) => {
      const code = getShortLocationCode(loc.name);
      const divisor = Math.max(1, loc.rotationDays || baseRotationDays);
      const st = locStyleById.get(loc.id) || EXCEL_LOC_FILLS[idx % EXCEL_LOC_FILLS.length];
      const dayColIdx = sumColCursor++;
      const perColIdx = sumColCursor++;
      const dayColLetter = colIndexToLetter(dayColIdx);
      const perColLetter = colIndexToLetter(perColIdx);
      fieldDayColLetters.push(dayColLetter);
      fieldPeriodColLetters.push(perColLetter);
      summaryGroups.push({
        title: `${loc.name} (${code})`,
        bg: st.bg,
        subBg: 'FFF8FAFC',
        fg: st.fg,
        columns: [
          {
            subHeader: 'Gün',
            width: 9,
            kind: 'FIELD_DAYS',
            code,
            colIdx: dayColIdx,
            colLetter: dayColLetter,
          },
          {
            subHeader: `Periyot (÷${divisor})`,
            width: 12,
            isPeriod: true,
            kind: 'FIELD_PERIOD',
            code,
            divisor,
            colIdx: perColIdx,
            colLetter: perColLetter,
          },
        ],
      });
    });

    const totFieldDaysColIdx = sumColCursor++;
    const totFieldPerColIdx = sumColCursor++;
    const totFieldDaysColLetter = colIndexToLetter(totFieldDaysColIdx);
    const totFieldPerColLetter = colIndexToLetter(totFieldPerColIdx);
    summaryGroups.push({
      title: 'Toplam Dış Görev',
      bg: 'FFC7D2FE',
      subBg: 'FFE0E7FF',
      fg: 'FF1E1B4B',
      columns: [
        {
          subHeader: 'Gün',
          width: 10.5,
          kind: 'TOTAL_FIELD_DAYS',
          colIdx: totFieldDaysColIdx,
          colLetter: totFieldDaysColLetter,
        },
        {
          subHeader: 'Periyot',
          width: 11,
          isPeriod: true,
          kind: 'TOTAL_FIELD_PERIOD',
          colIdx: totFieldPerColIdx,
          colLetter: totFieldPerColLetter,
        },
      ],
    });

    const grandTotalDaySourceCols: string[] = [totFieldDaysColLetter];

    if (unitHasSupport) {
      const supDaysColIdx = sumColCursor++;
      const supPerColIdx = sumColCursor++;
      const supDaysColLetter = colIndexToLetter(supDaysColIdx);
      const supPerColLetter = colIndexToLetter(supPerColIdx);
      grandTotalDaySourceCols.push(supDaysColLetter);
      summaryGroups.push({
        title: 'Dış Destek (*)',
        bg: 'FFCFFAFE',
        subBg: 'FFECFEFF',
        fg: 'FF155E75',
        columns: [
          {
            subHeader: 'Gün',
            width: 9,
            kind: 'SUPPORT_DAYS',
            colIdx: supDaysColIdx,
            colLetter: supDaysColLetter,
          },
          {
            subHeader: 'Periyot (÷5)',
            width: 12,
            isPeriod: true,
            kind: 'SUPPORT_PERIOD',
            divisor: 5,
            colIdx: supPerColIdx,
            colLetter: supPerColLetter,
          },
        ],
      });
    }

    if (unitHasStandby) {
      const ab1DaysColIdx = sumColCursor++;
      const ab1PerColIdx = sumColCursor++;
      const ab1DaysColLetter = colIndexToLetter(ab1DaysColIdx);
      const ab1PerColLetter = colIndexToLetter(ab1PerColIdx);
      grandTotalDaySourceCols.push(ab1DaysColLetter);
      summaryGroups.push({
        title: 'Ankara 1 Bekleme (AB1)',
        bg: 'FFFEF3C7',
        subBg: 'FFFFFBEB',
        fg: 'FF92400E',
        columns: [
          {
            subHeader: 'Gün',
            width: 9,
            kind: 'AB1_DAYS',
            colIdx: ab1DaysColIdx,
            colLetter: ab1DaysColLetter,
          },
          {
            subHeader: 'Periyot (÷7)',
            width: 12,
            isPeriod: true,
            kind: 'AB1_PERIOD',
            divisor: 7,
            colIdx: ab1PerColIdx,
            colLetter: ab1PerColLetter,
          },
        ],
      });

      const ab2DaysColIdx = sumColCursor++;
      const ab2PerColIdx = sumColCursor++;
      const ab2DaysColLetter = colIndexToLetter(ab2DaysColIdx);
      const ab2PerColLetter = colIndexToLetter(ab2PerColIdx);
      grandTotalDaySourceCols.push(ab2DaysColLetter);
      summaryGroups.push({
        title: 'Ankara 2 Bekleme (AB2)',
        bg: 'FFFEF3C7',
        subBg: 'FFFFFBEB',
        fg: 'FF92400E',
        columns: [
          {
            subHeader: 'Gün',
            width: 9,
            kind: 'AB2_DAYS',
            colIdx: ab2DaysColIdx,
            colLetter: ab2DaysColLetter,
          },
          {
            subHeader: 'Periyot (÷7)',
            width: 12,
            isPeriod: true,
            kind: 'AB2_PERIOD',
            divisor: 7,
            colIdx: ab2PerColIdx,
            colLetter: ab2PerColLetter,
          },
        ],
      });
    }

    const fmiDaysColIdx4 = sumColCursor++;
    const fmiPerColIdx4 = sumColCursor++;
    const fmiDaysColLetter4 = colIndexToLetter(fmiDaysColIdx4);
    const fmiPerColLetter4 = colIndexToLetter(fmiPerColIdx4);
    grandTotalDaySourceCols.push(fmiDaysColLetter4);
    summaryGroups.push({
      title: 'FMI Dinlenme',
      bg: 'FFF3E8FF',
      subBg: 'FFFAF5FF',
      fg: 'FF6B21A8',
      columns: [
        {
          subHeader: 'Gün',
          width: 9,
          kind: 'FMI_DAYS',
          colIdx: fmiDaysColIdx4,
          colLetter: fmiDaysColLetter4,
        },
        {
          subHeader: `Periyot (÷${baseFmiDays})`,
          width: 12,
          isPeriod: true,
          kind: 'FMI_PERIOD',
          divisor: baseFmiDays,
          colIdx: fmiPerColIdx4,
          colLetter: fmiPerColLetter4,
        },
      ],
    });

    const plannedLeaveColIdx4 = sumColCursor++;
    const plannedLeaveColLetter4 = colIndexToLetter(plannedLeaveColIdx4);
    if (!isAt802Sheet) {
      grandTotalDaySourceCols.push(plannedLeaveColLetter4);
    }
    summaryGroups.push({
      title: isAt802Sheet
        ? 'Tahmini Yıllık İzin (= Ankara Mesai)'
        : 'Tahmini Yıllık İzin (FMİ Sonrası)',
      bg: 'FFD1FAE5',
      subBg: 'FFD1FAE5',
      fg: 'FF065F46',
      mergedSingle: true,
      columns: [
        {
          subHeader: 'Gün',
          width: isAt802Sheet ? 22 : 19,
          kind: 'PLANNED_LEAVE_DAYS',
          colIdx: plannedLeaveColIdx4,
          colLetter: plannedLeaveColLetter4,
        },
      ],
    });

    const ankaraColIdx4 = sumColCursor++;
    const ankaraColLetter4 = colIndexToLetter(ankaraColIdx4);
    grandTotalDaySourceCols.push(ankaraColLetter4);
    summaryGroups.push({
      title: `${ankaraLabel} (Gün)`,
      bg: 'FFE0F2FE',
      subBg: 'FFE0F2FE',
      fg: 'FF0369A1',
      mergedSingle: true,
      columns: [
        {
          subHeader: 'Gün',
          width: 18,
          kind: 'ANKARA_DAYS',
          colIdx: ankaraColIdx4,
          colLetter: ankaraColLetter4,
        },
      ],
    });

    const grandTotalColIdx4 = sumColCursor++;
    const grandTotalColLetter4 = colIndexToLetter(grandTotalColIdx4);
    summaryGroups.push({
      title: 'GENEL TOPLAM (GÜN)',
      bg: 'FFCBD5E1',
      subBg: 'FFCBD5E1',
      fg: 'FF0F172A',
      mergedSingle: true,
      columns: [
        {
          subHeader: 'Toplam',
          width: 16,
          kind: 'GRAND_TOTAL_DAYS',
          colIdx: grandTotalColIdx4,
          colLetter: grandTotalColLetter4,
        },
      ],
    });

    const totalCols4 = sumColCursor;
    const lastColLetter4 = colIndexToLetter(totalCols4 - 1);

    ws4.mergeCells(`A1:${lastColLetter4}1`);
    const ws4Title = ws4.getCell('A1');
    ws4Title.value = bannerTitle;
    ws4Title.font = { name: 'Calibri', size: 13, bold: true, color: { argb: 'FFFFFFFF' } };
    ws4Title.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
    ws4Title.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    ws4.getRow(1).height = 28;

    ws4.mergeCells(`A2:${lastColLetter4}2`);
    const ws4Sub = ws4.getCell('A2');
    const legendParts = [
      `Sezon: ${seasonRangeLabel} (${totalSeasonDays} Gün)`,
      ...(unitHasStandby ? ['AB1/AB2: Ankara Bekleme'] : []),
      ...(unitHasSupport ? [`* : ${supportBarLabel}`] : []),
      'FMI: Dinlenme',
      isAt802Sheet
        ? 'Tahmini İzin: Ankara Mesaide kalan toplam gün sayısı'
        : 'İZİN: Tahmini Yıllık İzin (FMİ Sonrası)',
      `· : ${ankaraLabel}`,
      'Sağ Tablo: EĞERSAY (COUNTIF) & TOPLA (SUM) Formüllüdür',
    ];
    ws4Sub.value = legendParts.join('  |  ');
    ws4Sub.font = { name: 'Calibri', size: 9.5, italic: true, color: { argb: 'FF1E293B' } };
    ws4Sub.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
    ws4Sub.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    ws4.getRow(2).height = 20;

    ws4.getRow(3).height = 20;
    ws4.getRow(4).height = 18;
    ws4.getRow(5).height = 18;

    const fixedHeaders4 = [
      { col: 0, title: 'Sıra', width: 7 },
      { col: 1, title: 'Personel Adı', width: 28 },
      { col: 2, title: 'Görevi', width: 22 },
    ];
    fixedHeaders4.forEach(h => {
      const colL = colIndexToLetter(h.col);
      ws4.mergeCells(`${colL}3:${colL}5`);
      const cell = ws4.getCell(`${colL}3`);
      cell.value = h.title;
      cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
      ws4.getCell(`${colL}3`).border = thinBorder;
      ws4.getCell(`${colL}4`).border = thinBorder;
      ws4.getCell(`${colL}5`).border = headerBorder;
      ws4.getColumn(h.col + 1).width = h.width;
    });

    // Month grouping spans in Row 3 + day/weekday headers in Rows 4-5
    const monthSpans: Array<{ label: string; startIdx: number; endIdx: number }> = [];
    allDates.forEach((dateStr, idx) => {
      const d = new Date(dateStr + 'T00:00:00Z');
      const mLabel = d.toLocaleDateString('tr-TR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
      const prev = monthSpans[monthSpans.length - 1];
      if (prev && prev.label === mLabel) {
        prev.endIdx = idx;
      } else {
        monthSpans.push({ label: mLabel, startIdx: idx, endIdx: idx });
      }
    });

    monthSpans.forEach((span, mIdx) => {
      const c1 = colIndexToLetter(3 + span.startIdx);
      const c2 = colIndexToLetter(3 + span.endIdx);
      if (span.startIdx < span.endIdx) {
        ws4.mergeCells(`${c1}3:${c2}3`);
      }
      const mCell = ws4.getCell(`${c1}3`);
      mCell.value = span.label.toLocaleUpperCase('tr');
      mCell.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: 'FF1E1B4B' } };
      mCell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: mIdx % 2 === 0 ? 'FFE0E7FF' : 'FFDBEAFE' },
      };
      mCell.alignment = { vertical: 'middle', horizontal: 'center' };
      for (let i = span.startIdx; i <= span.endIdx; i++) {
        ws4.getCell(`${colIndexToLetter(3 + i)}3`).border = thinBorder;
      }
    });

    allDates.forEach((dateStr, dIdx) => {
      const d = new Date(dateStr + 'T00:00:00Z');
      const isWeekend = d.getUTCDay() === 0 || d.getUTCDay() === 6;
      const colNum = 4 + dIdx;
      ws4.getColumn(colNum).width = 5.4;

      const dayCell = ws4.getRow(4).getCell(colNum);
      dayCell.value = d.getUTCDate();
      dayCell.font = {
        name: 'Calibri',
        size: 9,
        bold: true,
        color: { argb: isWeekend ? 'FFDC2626' : 'FF0F172A' },
      };
      dayCell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: isWeekend ? 'FFFEF2F2' : 'FFF8FAFC' },
      };
      dayCell.alignment = { vertical: 'middle', horizontal: 'center' };
      dayCell.border = thinBorder;

      const wdCell = ws4.getRow(5).getCell(colNum);
      wdCell.value = d
        .toLocaleDateString('tr-TR', { weekday: 'short', timeZone: 'UTC' })
        .slice(0, 3);
      wdCell.font = {
        name: 'Calibri',
        size: 8.5,
        bold: false,
        color: { argb: isWeekend ? 'FFEF4444' : 'FF64748B' },
      };
      wdCell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: isWeekend ? 'FFFEF2F2' : 'FFF8FAFC' },
      };
      wdCell.alignment = { vertical: 'middle', horizontal: 'center' };
      wdCell.border = headerBorder;
    });

    // Right-side summary headers (Rows 3-5)
    summaryGroups.forEach(group => {
      const firstCol = group.columns[0];
      const lastCol = group.columns[group.columns.length - 1];
      if (group.mergedSingle) {
        ws4.mergeCells(`${firstCol.colLetter}3:${firstCol.colLetter}5`);
        const topCell = ws4.getCell(`${firstCol.colLetter}3`);
        topCell.value = group.title;
        topCell.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: group.fg } };
        topCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: group.bg } };
        topCell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
        ws4.getCell(`${firstCol.colLetter}3`).border = thinBorder;
        ws4.getCell(`${firstCol.colLetter}4`).border = thinBorder;
        ws4.getCell(`${firstCol.colLetter}5`).border = headerBorder;
        ws4.getColumn(firstCol.colIdx + 1).width = firstCol.width;
      } else {
        ws4.mergeCells(`${firstCol.colLetter}3:${lastCol.colLetter}4`);
        const topCell = ws4.getCell(`${firstCol.colLetter}3`);
        topCell.value = group.title;
        topCell.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: group.fg } };
        topCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: group.bg } };
        topCell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
        group.columns.forEach((col, subIdx) => {
          const isGroupStart = col.colIdx === summaryStartColIdx;
          const leftBorder = isGroupStart
            ? { style: 'medium' as const, color: { argb: 'FF475569' } }
            : thinBorder.left;
          ws4.getCell(`${col.colLetter}3`).border = { ...thinBorder, left: subIdx === 0 ? leftBorder : thinBorder.left };
          ws4.getCell(`${col.colLetter}4`).border = { ...thinBorder, left: subIdx === 0 ? leftBorder : thinBorder.left };

          const subCell = ws4.getCell(`${col.colLetter}5`);
          subCell.value = col.subHeader;
          subCell.font = { name: 'Calibri', size: 8.5, bold: true, color: { argb: 'FF334155' } };
          subCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: group.subBg } };
          subCell.alignment = { vertical: 'middle', horizontal: 'center' };
          subCell.border = { ...headerBorder, left: subIdx === 0 ? leftBorder : headerBorder.left };
          ws4.getColumn(col.colIdx + 1).width = col.width;
        });
      }
    });

    const locNameById = new Map<string, string>();
    locations.forEach(l => locNameById.set(l.id, l.name));

    const dateIndexMap = new Map<string, number>();
    allDates.forEach((dt, i) => dateIndexMap.set(dt, i));

    const activeFieldPerDay = new Array<number>(allDates.length).fill(0);
    const s4FirstDataRow = 6;
    const summaryColumnTotals = new Map<number, number>();
    summaryGroups.forEach(g => g.columns.forEach(c => summaryColumnTotals.set(c.colIdx, 0)));

    unitPersonnel.forEach((p, pIdx) => {
      const rNum = s4FirstDataRow + pIdx;
      const row = ws4.getRow(rNum);
      row.height = 18;
      const zebra = pIdx % 2 === 1 ? 'FFF8FAFC' : 'FFFFFFFF';

      const cOrd = row.getCell(1);
      cOrd.value = p.orderNo;
      cOrd.font = { name: 'Calibri', size: 9.5, color: { argb: 'FF64748B' } };
      cOrd.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: zebra } };
      cOrd.alignment = { vertical: 'middle', horizontal: 'center' };
      cOrd.border = thinBorder;

      const cName = row.getCell(2);
      cName.value = p.fullName;
      cName.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: 'FF0F172A' } };
      cName.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: zebra } };
      cName.alignment = { vertical: 'middle', horizontal: 'left' };
      cName.border = thinBorder;

      const cRole = row.getCell(3);
      cRole.value = p.role;
      cRole.font = { name: 'Calibri', size: 9, color: { argb: 'FF475569' } };
      cRole.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: zebra } };
      cRole.alignment = { vertical: 'middle', horizontal: 'left' };
      cRole.border = thinBorder;

      // Build day assignment array for O(D) rendering
      const dayAssignments = new Array<RosterAssignment | null>(allDates.length).fill(null);
      p.assignments.forEach(a => {
        const sIdx = dateIndexMap.get(a.startDate);
        const eIdx = dateIndexMap.get(a.endDate);
        if (sIdx !== undefined && eIdx !== undefined) {
          for (let i = sIdx; i <= eIdx; i++) dayAssignments[i] = a;
        } else {
          allDates.forEach((dt, i) => {
            if (dt >= a.startDate && dt <= a.endDate) dayAssignments[i] = a;
          });
        }
      });

      const gridRowCodes: string[] = [];

      allDates.forEach((dateStr, dIdx) => {
        const a = dayAssignments[dIdx];
        const cell = row.getCell(4 + dIdx);
        const isWeekend = (() => {
          const dt = new Date(dateStr + 'T00:00:00Z');
          return dt.getUTCDay() === 0 || dt.getUTCDay() === 6;
        })();

        let val = '·';
        let bg = isWeekend ? 'FFF1F5F9' : 'FFFFFFFF';
        let fg = 'FFCBD5E1';
        let bold = false;

        if (a) {
          if (a.type === 'FMI') {
            val = 'FMI';
            bg = 'FFF3E8FF';
            fg = 'FF6B21A8';
            bold = true;
          } else {
            activeFieldPerDay[dIdx] += 1;
            const locName = (a.locationId && locNameById.get(a.locationId)) || 'GÖR';
            const lowerLbl = locName.toLocaleLowerCase('tr');
            if (a.isSupportDuty) {
              val = `${getShortLocationCode(locName)}*`;
              bg = 'FFCFFAFE';
              fg = 'FF155E75';
              bold = true;
            } else if (a.locationId && isBell429StandbyRegion({ id: a.locationId, name: locName })) {
              val = lowerLbl.includes('1') ? 'AB1' : lowerLbl.includes('2') ? 'AB2' : 'AB';
              bg = 'FFFEF3C7';
              fg = 'FF92400E';
              bold = true;
            } else {
              val = getShortLocationCode(locName);
              const st = (a.locationId && locStyleById.get(a.locationId)) || EXCEL_LOC_FILLS[2];
              bg = st.bg;
              fg = st.fg;
              bold = true;
            }
          }
        } else if (!p.excuseSet.has(dateStr) && p.postFmiDateSet.has(dateStr)) {
          val = 'İZİN';
          bg = 'FFD1FAE5';
          fg = 'FF065F46';
          bold = true;
        }

        gridRowCodes.push(val);
        cell.value = val;
        cell.font = { name: 'Calibri', size: 8.5, bold, color: { argb: fg } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } };
        cell.alignment = { vertical: 'middle', horizontal: 'center' };
        cell.border = thinBorder;
      });

      const rangeRef = `$${firstDateColLetter}${rNum}:$${lastDateColLetter}${rNum}`;
      const codeCounts = new Map<string, number>();
      let supportCount = 0;
      gridRowCodes.forEach(c => {
        codeCounts.set(c, (codeCounts.get(c) || 0) + 1);
        if (c.endsWith('*')) supportCount += 1;
      });

      const totalFieldDaysFromGrid = unitFieldLocs.reduce((acc, loc) => {
        const code = getShortLocationCode(loc.name);
        return acc + (codeCounts.get(code) || 0);
      }, 0);
      const totalFieldPeriodsFromGrid = unitFieldLocs.reduce((acc, loc) => {
        const code = getShortLocationCode(loc.name);
        const divisor = Math.max(1, loc.rotationDays || baseRotationDays);
        return acc + (codeCounts.get(code) || 0) / divisor;
      }, 0);
      const ab1Count = codeCounts.get('AB1') || 0;
      const ab2Count = codeCounts.get('AB2') || 0;
      const fmiCount = codeCounts.get('FMI') || 0;
      const ankaraCount = codeCounts.get('·') || 0;
      const plannedLeaveCount = isAt802Sheet ? ankaraCount : codeCounts.get('İZİN') || 0;
      const ankaraCountVal = ankaraCount;
      const grandTotalFromGrid =
        totalFieldDaysFromGrid +
        (unitHasSupport ? supportCount : 0) +
        (unitHasStandby ? ab1Count + ab2Count : 0) +
        fmiCount +
        (isAt802Sheet ? 0 : plannedLeaveCount) +
        ankaraCountVal;

      summaryGroups.forEach(group => {
        group.columns.forEach(col => {
          let formula = '';
          let result = 0;

          switch (col.kind) {
            case 'FIELD_DAYS': {
              const code = col.code || '';
              formula = `COUNTIF(${rangeRef},"${code}")`;
              result = codeCounts.get(code) || 0;
              break;
            }
            case 'FIELD_PERIOD': {
              const code = col.code || '';
              const div = col.divisor || baseRotationDays;
              formula = `COUNTIF(${rangeRef},"${code}")/${div}`;
              result = Number(((codeCounts.get(code) || 0) / div).toFixed(4));
              break;
            }
            case 'TOTAL_FIELD_DAYS': {
              formula =
                fieldDayColLetters.length > 0
                  ? `SUM(${fieldDayColLetters.map(l => `${l}${rNum}`).join(',')})`
                  : '0';
              result = totalFieldDaysFromGrid;
              break;
            }
            case 'TOTAL_FIELD_PERIOD': {
              formula =
                fieldPeriodColLetters.length > 0
                  ? `SUM(${fieldPeriodColLetters.map(l => `${l}${rNum}`).join(',')})`
                  : '0';
              result = Number(totalFieldPeriodsFromGrid.toFixed(4));
              break;
            }
            case 'SUPPORT_DAYS': {
              formula = `COUNTIF(${rangeRef},"*~**")`;
              result = supportCount;
              break;
            }
            case 'SUPPORT_PERIOD': {
              const div = col.divisor || 5;
              formula = `COUNTIF(${rangeRef},"*~**")/${div}`;
              result = Number((supportCount / div).toFixed(4));
              break;
            }
            case 'AB1_DAYS': {
              formula = `COUNTIF(${rangeRef},"AB1")`;
              result = ab1Count;
              break;
            }
            case 'AB1_PERIOD': {
              const div = col.divisor || 7;
              formula = `COUNTIF(${rangeRef},"AB1")/${div}`;
              result = Number((ab1Count / div).toFixed(4));
              break;
            }
            case 'AB2_DAYS': {
              formula = `COUNTIF(${rangeRef},"AB2")`;
              result = ab2Count;
              break;
            }
            case 'AB2_PERIOD': {
              const div = col.divisor || 7;
              formula = `COUNTIF(${rangeRef},"AB2")/${div}`;
              result = Number((ab2Count / div).toFixed(4));
              break;
            }
            case 'FMI_DAYS': {
              formula = `COUNTIF(${rangeRef},"FMI")`;
              result = fmiCount;
              break;
            }
            case 'FMI_PERIOD': {
              const div = col.divisor || baseFmiDays;
              formula = `COUNTIF(${rangeRef},"FMI")/${div}`;
              result = Number((fmiCount / div).toFixed(4));
              break;
            }
            case 'PLANNED_LEAVE_DAYS': {
              formula = isAt802Sheet
                ? `COUNTIF(${rangeRef},"·")`
                : `COUNTIF(${rangeRef},"İZİN")`;
              result = plannedLeaveCount;
              break;
            }
            case 'ANKARA_DAYS': {
              formula = `COUNTIF(${rangeRef},"·")`;
              result = ankaraCount;
              break;
            }
            case 'GRAND_TOTAL_DAYS': {
              formula = `SUM(${grandTotalDaySourceCols.map(l => `${l}${rNum}`).join(',')})`;
              result = grandTotalFromGrid;
              break;
            }
          }

          summaryColumnTotals.set(
            col.colIdx,
            (summaryColumnTotals.get(col.colIdx) || 0) + result
          );

          const sc = row.getCell(col.colIdx + 1);
          sc.value = { formula, result };
          const isStrong =
            col.kind === 'TOTAL_FIELD_DAYS' ||
            col.kind === 'TOTAL_FIELD_PERIOD' ||
            col.kind === 'GRAND_TOTAL_DAYS';
          const bg =
            col.kind === 'TOTAL_FIELD_DAYS' || col.kind === 'TOTAL_FIELD_PERIOD'
              ? 'FFEEF2FF'
              : col.kind === 'GRAND_TOTAL_DAYS'
              ? 'FFF1F5F9'
              : col.kind === 'PLANNED_LEAVE_DAYS'
              ? 'FFECFDF5'
              : col.kind === 'ANKARA_DAYS'
              ? 'FFF0F9FF'
              : col.kind === 'FMI_DAYS' || col.kind === 'FMI_PERIOD'
              ? 'FFFAF5FF'
              : (col.kind === 'AB1_DAYS' ||
                  col.kind === 'AB1_PERIOD' ||
                  col.kind === 'AB2_DAYS' ||
                  col.kind === 'AB2_PERIOD') &&
                result > 0
              ? 'FFFFFBEB'
              : (col.kind === 'SUPPORT_DAYS' || col.kind === 'SUPPORT_PERIOD') && result > 0
              ? 'FFECFEFF'
              : zebra;
          const fg =
            result === 0 && !isStrong
              ? 'FF94A3B8'
              : col.kind === 'TOTAL_FIELD_DAYS' || col.kind === 'TOTAL_FIELD_PERIOD'
              ? 'FF312E81'
              : col.kind === 'PLANNED_LEAVE_DAYS'
              ? 'FF065F46'
              : col.kind === 'ANKARA_DAYS'
              ? 'FF0369A1'
              : col.kind === 'FMI_DAYS' || col.kind === 'FMI_PERIOD'
              ? 'FF6B21A8'
              : 'FF0F172A';

          sc.font = {
            name: 'Calibri',
            size: 9.5,
            bold: isStrong || (!col.isPeriod && result > 0),
            color: { argb: fg },
          };
          sc.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } };
          sc.alignment = { vertical: 'middle', horizontal: 'right' };
          sc.numFmt = col.isPeriod ? '0.##' : '#,##0';
          sc.border =
            col.colIdx === summaryStartColIdx
              ? { ...thinBorder, left: { style: 'medium', color: { argb: 'FF475569' } } }
              : thinBorder;
        });
      });
    });

    const s4LastDataRow = s4FirstDataRow + unitPersonnel.length - 1;
    if (unitPersonnel.length > 0) {
      const footRow = ws4.getRow(s4LastDataRow + 1);
      footRow.height = 20;
      footRow.getCell(1).value = 'Σ';
      footRow.getCell(2).value = 'GÜNLÜK SAHADAKİ PERSONEL';
      footRow.getCell(3).value = `${unitPersonnel.length} Kadro`;

      for (let c = 1; c <= 3; c++) {
        const fc = footRow.getCell(c);
        fc.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: 'FF0F172A' } };
        fc.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
        fc.alignment = { vertical: 'middle', horizontal: c === 1 ? 'center' : 'left' };
        fc.border = headerBorder;
      }

      allDates.forEach((_dt, dIdx) => {
        const cLet = colIndexToLetter(3 + dIdx);
        const fc = footRow.getCell(4 + dIdx);
        fc.value = {
          formula: `COUNTIFS(${cLet}${s4FirstDataRow}:${cLet}${s4LastDataRow},"<>·",${cLet}${s4FirstDataRow}:${cLet}${s4LastDataRow},"<>FMI",${cLet}${s4FirstDataRow}:${cLet}${s4LastDataRow},"<>İZİN")`,
          result: activeFieldPerDay[dIdx],
        };
        fc.font = { name: 'Calibri', size: 9, bold: true, color: { argb: 'FF1E1B4B' } };
        fc.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE0E7FF' } };
        fc.alignment = { vertical: 'middle', horizontal: 'center' };
        fc.border = headerBorder;
      });

      summaryGroups.forEach(group => {
        group.columns.forEach(col => {
          const fc = footRow.getCell(col.colIdx + 1);
          const colTotal = summaryColumnTotals.get(col.colIdx) || 0;
          fc.value = {
            formula: `SUM(${col.colLetter}${s4FirstDataRow}:${col.colLetter}${s4LastDataRow})`,
            result: col.isPeriod ? Number(colTotal.toFixed(4)) : colTotal,
          };
          fc.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: 'FF0F172A' } };
          fc.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
          fc.alignment = { vertical: 'middle', horizontal: 'right' };
          fc.numFmt = col.isPeriod ? '0.##' : '#,##0';
          fc.border =
            col.colIdx === summaryStartColIdx
              ? { ...headerBorder, left: { style: 'medium', color: { argb: 'FF475569' } } }
              : headerBorder;
        });
      });

      if (isAt802Sheet) {
        const atNoteRowIdx = s4LastDataRow + 2;
        ws4.mergeCells(`A${atNoteRowIdx}:${lastColLetter4}${atNoteRowIdx}`);
        const nCell = ws4.getCell(`A${atNoteRowIdx}`);
        nCell.value = `Not: ${AT802_MESAI_LEAVE_NOTE}`;
        nCell.font = { name: 'Calibri', size: 10, bold: true, italic: true, color: { argb: 'FF065F46' } };
        nCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFECFDF5' } };
        nCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
        nCell.border = headerBorder;
        ws4.getRow(atNoteRowIdx).height = 24;
      }
    }
  };

  // =========================================================================
  // SHEET 5 HELPER: YANGIN SEZONU HAFTALIK PLANLAR (Perşembe Başlangıçlı Haftalık Kadro & Müsaitlik)
  // =========================================================================
  const addWeeklyPlanWorksheet = (
    tabName: string,
    bannerTitle: string,
    unitPersonnel: typeof sortedForExcel,
    unitFieldLocs: Location[],
    unitHasStandby: boolean,
    currentUnit?: string
  ) => {
    if (allDates.length === 0 || unitPersonnel.length === 0) return;
    const ws5 = wb.addWorksheet(tabName, {
      views: [{ state: 'frozen', xSplit: 1, ySplit: 4 }],
    });

    const weeklyRows = buildWeeklyPlanRows({
      allDates,
      personnel: unitPersonnel.map(p => ({ ...p, unitLabel: p.resolvedUnit })),
      locations,
      fieldLocations: unitFieldLocs,
      dutyStartDayOfWeek,
      secondaryRolePersonnelPool: isAllUnits
        ? sortedForExcel.map(p => ({ ...p, unitLabel: p.resolvedUnit }))
        : undefined,
      currentUnit,
    });

    const secondaryRoles =
      weeklyRows.length > 0 ? weeklyRows[0].secondaryRoleAnkaraGroups.map(g => g.role) : [];

    // Columns: 1) Yangın Sezonu Haftaları, 2..N) Görev Yerleri, (optional) Ankara Bekleme, İzindekiler (FMI), Ankara'da Mesaide Müsait Olanlar, Özel Sorumluluk (Ankara'da Olanlar)
    const ws5ColCount =
      1 + unitFieldLocs.length + (unitHasStandby ? 1 : 0) + 1 + 1 + secondaryRoles.length;
    const lastColLetter5 = colIndexToLetter(ws5ColCount - 1);

    ws5.mergeCells(`A1:${lastColLetter5}1`);
    const ws5Title = ws5.getCell('A1');
    ws5Title.value = bannerTitle;
    ws5Title.font = { name: 'Calibri', size: 13, bold: true, color: { argb: 'FFFFFFFF' } };
    ws5Title.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E1B4B' } };
    ws5Title.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    ws5.getRow(1).height = 28;

    ws5.mergeCells(`A2:${lastColLetter5}2`);
    const ws5Sub = ws5.getCell('A2');
    const wkStartLabel =
      WEEKDAY_OPTIONS.find(w => w.value === dutyStartDayOfWeek)?.label || 'Perşembe';
    ws5Sub.value = `Sezon: ${seasonRangeLabel} (${totalSeasonDays} Gün)  |  ${wkStartLabel} Başlangıçlı Haftalık Görev Dağılımı · Görevdekiler · İzindekiler (FMI) · Mesaidekiler (Ankara)${secondaryRoles.length > 0 ? ' · Özel Sorumluluk (Ankara)' : ''}`;
    ws5Sub.font = { name: 'Calibri', size: 9.5, italic: true, color: { argb: 'FF312E81' } };
    ws5Sub.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEEF2FF' } };
    ws5Sub.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    ws5.getRow(2).height = 20;

    ws5.getRow(3).height = 8;

    const ws5HeaderRow = ws5.getRow(4);
    ws5HeaderRow.height = 30;

    interface Ws5ColumnSpec {
      title: string;
      width: number;
      bg: string;
      fg: string;
      kind: 'WEEK' | 'FIELD' | 'STANDBY' | 'LEAVE' | 'AVAILABLE' | 'SEC_ROLE';
      location?: Location;
      locIdx?: number;
      roleName?: string;
    }

    const ws5Cols: Ws5ColumnSpec[] = [
      {
        title: 'Yangın Sezonu Haftaları',
        width: 26,
        bg: 'FFE2E8F0',
        fg: 'FF0F172A',
        kind: 'WEEK',
      },
      ...unitFieldLocs.map((loc, idx) => {
        const st = EXCEL_LOC_FILLS[idx % EXCEL_LOC_FILLS.length];
        return {
          title: loc.name,
          width: 30,
          bg: st.bg,
          fg: st.fg,
          kind: 'FIELD' as const,
          location: loc,
          locIdx: idx,
        };
      }),
      ...(unitHasStandby
        ? [
            {
              title: 'Ankara Bekleme (AB1 / AB2)',
              width: 32,
              bg: 'FFFEF3C7',
              fg: 'FF92400E',
              kind: 'STANDBY' as const,
            },
          ]
        : []),
      {
        title: 'İzindekiler (FMI)',
        width: 34,
        bg: 'FFF3E8FF',
        fg: 'FF581C87',
        kind: 'LEAVE',
      },
      {
        title: "Ankara'da Mesaide Müsait Olanlar",
        width: 42,
        bg: 'FFD1FAE5',
        fg: 'FF065F46',
        kind: 'AVAILABLE',
      },
      ...secondaryRoles.map(roleName => ({
        title: `${roleName}\n(Ankara'da Olanlar)`,
        width: 30,
        bg: 'FFCCFBF1',
        fg: 'FF115E59',
        kind: 'SEC_ROLE' as const,
        roleName,
      })),
    ];

    ws5Cols.forEach((col, cIdx) => {
      const cell = ws5HeaderRow.getCell(cIdx + 1);
      cell.value = col.title;
      cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: col.fg } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: col.bg } };
      cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
      cell.border = headerBorder;
      ws5.getColumn(cIdx + 1).width = col.width;
    });

    const s5FirstDataRow = 5;
    weeklyRows.forEach((wk, wIdx) => {
      const rNum = s5FirstDataRow + wIdx;
      const row = ws5.getRow(rNum);
      const zebra = wk.isOpening ? 'FFF8FAFC' : wIdx % 2 === 1 ? 'FFF8FAFC' : 'FFFFFFFF';

      const cellTexts: string[] = ws5Cols.map(col => {
        if (col.kind === 'WEEK') {
          return `${wk.title}\n${wk.dotRangeText}\n(${wk.weekdaySpanText})\nG:${wk.onDutyCount} · İ:${wk.onLeaveCount} · M:${wk.atOfficeCount}`;
        }
        if (col.kind === 'FIELD' && col.location) {
          const entries = wk.byLocation[col.location.id] || [];
          return entries.length > 0 ? entries.map(e => e.text).join('\n') : '—';
        }
        if (col.kind === 'STANDBY') {
          return wk.standbyEntries.length > 0
            ? wk.standbyEntries.map(e => e.text).join('\n')
            : '—';
        }
        if (col.kind === 'LEAVE') {
          if (wk.onLeaveEntries.length === 0) return '—';
          return [`${wk.onLeaveCount} kişi izinde`, ...wk.onLeaveEntries.map(e => e.text)].join('\n');
        }
        if (col.kind === 'SEC_ROLE' && col.roleName) {
          const grp = wk.secondaryRoleAnkaraGroups.find(g => g.role === col.roleName);
          if (!grp || grp.members.length === 0) return "Ankara'da Yok!";
          const header =
            grp.missingDaysCount > 0
              ? `${grp.presentCount}/${grp.totalInRole} kişi (${grp.missingDaysCount}G eksik)`
              : `${grp.presentCount}/${grp.totalInRole} kişi`;
          return [header, ...grp.members.map(m => m.text)].join('\n');
        }
        const availLines: string[] = [`${wk.atOfficeCount} kişi mesaide`, ...wk.fullWeekAvailable.map(e => e.text)];
        if (wk.partialWeekAvailable.length > 0) {
          if (wk.fullWeekAvailable.length > 0) {
            availLines.push('— Kısmi Gün Müsait —');
          }
          availLines.push(...wk.partialWeekAvailable.map(e => e.text));
        }
        return wk.fullWeekAvailable.length > 0 || wk.partialWeekAvailable.length > 0
          ? availLines.join('\n')
          : 'Müsait personel yok';
      });

      const maxLineCount = cellTexts.reduce((max, txt) => {
        const lines = txt.split('\n').length;
        return Math.max(max, lines);
      }, 3);
      row.height = Math.max(46, maxLineCount * 14.5 + 10);

      ws5Cols.forEach((col, cIdx) => {
        const cell = row.getCell(cIdx + 1);
        const txt = cellTexts[cIdx];
        cell.value = txt;
        cell.border = thinBorder;

        if (col.kind === 'WEEK') {
          cell.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: 'FF0F172A' } };
          cell.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: wk.isOpening ? 'FFE2E8F0' : 'FFF1F5F9' },
          };
          cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
        } else if (col.kind === 'LEAVE') {
          cell.font = {
            name: 'Calibri',
            size: 9.5,
            bold: false,
            color: { argb: txt === '—' ? 'FF94A3B8' : 'FF581C87' },
          };
          cell.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: txt === '—' ? zebra : 'FFFAF5FF' },
          };
          cell.alignment = { vertical: 'top', horizontal: txt === '—' ? 'center' : 'left', wrapText: true };
        } else if (col.kind === 'SEC_ROLE') {
          const isMissing = txt === "Ankara'da Yok!";
          const hasGap = txt.includes('eksik');
          cell.font = {
            name: 'Calibri',
            size: 9.5,
            bold: isMissing,
            color: { argb: isMissing ? 'FFB91C1C' : hasGap ? 'FF92400E' : 'FF115E59' },
          };
          cell.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: isMissing ? 'FFFEF2F2' : hasGap ? 'FFFFFBEB' : 'FFF0FDFA' },
          };
          cell.alignment = { vertical: 'top', horizontal: isMissing ? 'center' : 'left', wrapText: true };
        } else if (col.kind === 'AVAILABLE') {
          cell.font = {
            name: 'Calibri',
            size: 9.5,
            bold: false,
            color: { argb: txt === 'Müsait personel yok' ? 'FF94A3B8' : 'FF065F46' },
          };
          cell.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: txt === 'Müsait personel yok' ? zebra : 'FFECFDF5' },
          };
          cell.alignment = { vertical: 'top', horizontal: 'left', wrapText: true };
        } else if (col.kind === 'STANDBY') {
          cell.font = {
            name: 'Calibri',
            size: 9.5,
            bold: txt !== '—',
            color: { argb: txt === '—' ? 'FF94A3B8' : 'FF92400E' },
          };
          cell.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: txt === '—' ? zebra : 'FFFFFBEB' },
          };
          cell.alignment = { vertical: 'top', horizontal: txt === '—' ? 'center' : 'left', wrapText: true };
        } else {
          cell.font = {
            name: 'Calibri',
            size: 9.5,
            bold: txt !== '—',
            color: { argb: txt === '—' ? 'FF94A3B8' : 'FF1E293B' },
          };
          cell.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: zebra },
          };
          cell.alignment = { vertical: 'top', horizontal: txt === '—' ? 'center' : 'left', wrapText: true };
        }
      });
    });

    // Summary footer row matching Dashboard Sayfa 5
    const footRowNum = s5FirstDataRow + weeklyRows.length;
    const footRow = ws5.getRow(footRowNum);
    footRow.height = 24;
    ws5Cols.forEach((col, cIdx) => {
      const cell = footRow.getCell(cIdx + 1);
      cell.border = headerBorder;
      cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
      if (col.kind === 'WEEK') {
        cell.value = `Σ ${weeklyRows.length} Hafta`;
        cell.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: 'FF0F172A' } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
      } else if (col.kind === 'FIELD' && col.location) {
        const covered = weeklyRows.filter(wk => (wk.byLocation[col.location!.id] || []).length > 0).length;
        cell.value = `${covered}/${weeklyRows.length} hafta dolu`;
        cell.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: 'FF334155' } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
      } else if (col.kind === 'STANDBY') {
        const covered = weeklyRows.filter(wk => wk.standbyEntries.length > 0).length;
        cell.value = `${covered}/${weeklyRows.length} hafta dolu`;
        cell.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: 'FF92400E' } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFBEB' } };
      } else if (col.kind === 'LEAVE') {
        const fmiWks = weeklyRows.filter(wk => wk.onLeaveEntries.length > 0).length;
        cell.value = `${fmiWks} haftada FMI`;
        cell.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: 'FF6B21A8' } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFAF5FF' } };
      } else if (col.kind === 'AVAILABLE') {
        const avg = (
          weeklyRows.reduce((s, wk) => s + wk.atOfficeCount, 0) / Math.max(1, weeklyRows.length)
        ).toFixed(1);
        cell.value = `Ort. ${avg} kişi/hafta`;
        cell.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: 'FF065F46' } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFECFDF5' } };
      } else if (col.kind === 'SEC_ROLE' && col.roleName) {
        const missingTotal = weeklyRows.reduce((sum, wk) => {
          const g = wk.secondaryRoleAnkaraGroups.find(item => item.role === col.roleName);
          return sum + (g ? g.missingDaysCount : wk.daysCount);
        }, 0);
        cell.value = missingTotal === 0 ? 'Tamamı Uygun' : `${missingTotal}G Eksik`;
        cell.font = {
          name: 'Calibri',
          size: 9.5,
          bold: true,
          color: { argb: missingTotal === 0 ? 'FF115E59' : 'FFB91C1C' },
        };
        cell.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: missingTotal === 0 ? 'FFF0FDFA' : 'FFFEF2F2' },
        };
      }
    });
  };

  if (allDates.length > 0) {
    if (isAllUnits) {
      const buildUnitSlice = (unit: UnitLabel) => {
        const unitPersonnel = sortedForExcel.filter(p => p.resolvedUnit === unit);
        const nativeIds = new Set(
          unit !== 'Diğer'
            ? getRegionsForDepartment(unit, personnelType)
                .filter(l => !isBell429StandbyRegion(l))
                .map(l => l.id)
            : []
        );
        const unitFieldLocs = fieldLocations.filter(l => {
          if (unit === 'Diğer') return false;
          if (l.fleetUnit) return l.fleetUnit === unit;
          return resolveLocationFleetUnit(l, department) === unit || nativeIds.has(l.id);
        });
        const unitHasStandby = hasStandbyLocations && unit === 'Bell-429';
        const unitHasSupport = hasSupportDuties && unit === 'Bell-429';
        return { unitPersonnel, unitFieldLocs, unitHasStandby, unitHasSupport };
      };

      const unitSlices = unitGroups.map(g => ({
        unit: g.unit,
        ...buildUnitSlice(g.unit),
      }));

      unitSlices.forEach(s => {
        addGridWorksheet(
          `${s.unit} · Takvim (Grid)`,
          `${s.unit} · ${personnelType} — GÜNLÜK PROGRAM TAKVİMİ (GRİD)`,
          s.unitPersonnel,
          s.unitFieldLocs,
          s.unitHasStandby,
          s.unitHasSupport,
          s.unit
        );
      });

      unitSlices.forEach(s => {
        addWeeklyPlanWorksheet(
          `${s.unit} · Haftalık Planlar`,
          `${s.unit} · ${personnelType} — YANGIN SEZONU HAFTALIK PLANLAR`,
          s.unitPersonnel,
          s.unitFieldLocs,
          s.unitHasStandby,
          s.unit
        );
      });
    } else {
      addGridWorksheet(
        sheet4Name,
        `${department} · ${personnelType} — GÜNLÜK PROGRAM TAKVİMİ (GRİD)`,
        sortedForExcel,
        fieldLocations,
        hasStandbyLocations,
        hasSupportDuties,
        department
      );
      addWeeklyPlanWorksheet(
        sheet5Name,
        `${department} · ${personnelType} — YANGIN SEZONU HAFTALIK PLANLAR`,
        sortedForExcel,
        fieldLocations,
        hasStandbyLocations
      );
    }
  }

  // Dedicated "Birim Amirlikleri" Worksheet (appended AFTER ws3/ws4/ws5 so sheet3 live chart index never shifts)
  {
    const wsAmirlik = wb.addWorksheet('Birim Amirlikleri', {
      properties: { tabColor: { argb: 'FF4F46E5' } },
      views: [{ showGridLines: true }],
    });

    const amirlikCols = [
      6, 12, 26, 23, 20, 26, 11, 11, 12, 14, 10, 13, 13, 18, 34,
    ];
    amirlikCols.forEach((w, idx) => {
      wsAmirlik.getColumn(idx + 1).width = w;
    });

    const effectiveRawPersonnel: Personnel[] =
      rawPersonnel && rawPersonnel.length > 0
        ? rawPersonnel
        : personnelStats.map(s => ({
            id: s.id,
            orderNo: s.orderNo,
            name: s.fullName,
            role: s.role,
            experience: 'N/F' as const,
            workloadFactor: 1.0,
            ankaraFactor: 1.0,
            fleetUnit: s.unit && s.unit !== 'Diğer' ? s.unit : undefined,
          }));

    const effectiveRawAssignments: RosterAssignment[] =
      rawAssignments && rawAssignments.length > 0
        ? rawAssignments
        : personnelStats.flatMap(s => s.assignments || []);

    const amirlikDateList = buildDateList(
      seasonStartDate || DEFAULT_SEASON_DATES.startDate,
      seasonEndDate || DEFAULT_SEASON_DATES.endDate
    );
    const amirlikCompliance = evaluateAmirlikCompliance(
      effectiveRawPersonnel,
      effectiveRawAssignments,
      locations,
      amirlikDateList,
      personnelType
    );
    const b60CoverageMap = computeB60AmirlikCoverage(
      effectiveRawPersonnel,
      effectiveRawAssignments,
      locations,
      amirlikDateList,
      personnelType
    );
    const b60FlatRows = Array.from(b60CoverageMap.values()).flat();

    const secondaryPeople = sortPersonnelMasterPool(
      effectiveRawPersonnel.filter(p => isBirimAmiriOrSecondary(p))
    );

    // Title Banner
    wsAmirlik.mergeCells(1, 1, 1, 15);
    const titleCell = wsAmirlik.getCell(1, 1);
    titleCell.value = `BİRİM AMİRLİKLERİ VE İKİNCİL SORUMLU PERSONEL ANALİZİ — ${department} · ${personnelType}`;
    titleCell.font = { bold: true, size: 13, color: { argb: 'FFFFFFFF' } };
    titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
    titleCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    wsAmirlik.getRow(1).height = 28;

    wsAmirlik.mergeCells(2, 1, 2, 15);
    const subCell = wsAmirlik.getCell(2, 1);
    subCell.value = `Dönem: ${seasonRangeLabel}  |  Birim Sıralaması: Bell-429 → T-70 → AT-802  |  Not: Bu personel kendi hava aracı biriminin sayfalarında da normal şekilde yer alır.`;
    subCell.font = { italic: true, size: 10, color: { argb: 'FF475569' } };
    subCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
    subCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    wsAmirlik.getRow(2).height = 20;

    // Section 1: 4 Amirlik Ankara Bulundurma Normu Özeti
    let curRow = 4;
    wsAmirlik.mergeCells(curRow, 1, curRow, 8);
    const sec1 = wsAmirlik.getCell(curRow, 1);
    sec1.value = '1. BİRİM AMİRLİKLERİ ANKARA BULUNDURMA NORMLARI ÖZETİ';
    sec1.font = { bold: true, size: 10.5, color: { argb: 'FF1E3A8A' } };
    sec1.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDBEAFE' } };
    sec1.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    wsAmirlik.getRow(curRow).height = 22;
    curRow++;

    const summaryHeaders = [
      'Sıra',
      'Birim Amirliği',
      'Üye Sayısı',
      'Ankara’da Bulunan Gün',
      'Eksik Gün',
      'Min / Max Ankara',
      'Denge Farkı',
      'Durum',
    ];
    summaryHeaders.forEach((h, i) => {
      const c = wsAmirlik.getCell(curRow, i + 1);
      c.value = h;
      c.font = { bold: true, size: 9.5, color: { argb: 'FFFFFFFF' } };
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF334155' } };
      c.alignment = { vertical: 'middle', horizontal: i === 1 ? 'left' : 'center', wrapText: true };
      c.border = {
        top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      };
    });
    wsAmirlik.getRow(curRow).height = 22;
    curRow++;

    amirlikCompliance.forEach((item, idx) => {
      const vals = [
        idx + 1,
        item.amirlik,
        item.members.length,
        item.members.length > 0 ? `${item.coveredDays} / ${item.totalDays}` : '—',
        item.members.length > 0 ? item.missingDates.length : '—',
        item.members.length > 0 ? `${item.minAnkaraDays} / ${item.maxAnkaraDays}` : '—',
        item.members.length > 1 ? item.imbalanceDays : '—',
        item.members.length === 0 ? 'Üye Yok' : item.isCompliant ? 'Uygun' : 'Eksik Gün Var',
      ];
      vals.forEach((v, i) => {
        const c = wsAmirlik.getCell(curRow, i + 1);
        c.value = v;
        c.font = {
          size: 9.5,
          bold: i === 1 || i === 7,
          color: {
            argb:
              i === 7 && item.members.length > 0
                ? item.isCompliant
                  ? 'FF047857'
                  : 'FFB45309'
                : 'FF1E293B',
          },
        };
        c.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: idx % 2 === 0 ? 'FFFFFFFF' : 'FFF8FAFC' },
        };
        c.alignment = { vertical: 'middle', horizontal: i === 1 ? 'left' : 'center' };
        c.border = {
          top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          right: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        };
      });
      wsAmirlik.getRow(curRow).height = 20;
      curRow++;
    });

    // Section 2: Per-person detail for all amirlik & secondary-role personnel
    curRow += 1;
    wsAmirlik.mergeCells(curRow, 1, curRow, 15);
    const sec2 = wsAmirlik.getCell(curRow, 1);
    sec2.value = `2. BİRİM AMİRLERİ VE İKİNCİL SORUMLU PERSONEL DAĞILIM DETAYI (${secondaryPeople.length + b60FlatRows.length} Kişi)`;
    sec2.font = { bold: true, size: 10.5, color: { argb: 'FF1E3A8A' } };
    sec2.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDBEAFE' } };
    sec2.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    wsAmirlik.getRow(curRow).height = 22;
    curRow++;

    const detailHeaders = [
      'Sıra',
      'Birim',
      'Personel Adı',
      'Birim Amirliği',
      'Görevi',
      'İkincil Sorumluluk',
      'Görev Kat.',
      'Ankara Kat.',
      'Dış Görev (G)',
      'Ankara Bekleme (G)',
      'FMİ (G)',
      'Ankara Mesai (G)',
      'Toplam Ankara (G)',
      'Yıllık İzin Aralığı',
      'Mazeret Tarihleri',
    ];
    detailHeaders.forEach((h, i) => {
      const c = wsAmirlik.getCell(curRow, i + 1);
      c.value = h;
      c.font = { bold: true, size: 9, color: { argb: 'FFFFFFFF' } };
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF334155' } };
      c.alignment = {
        vertical: 'middle',
        horizontal: i === 2 || i === 3 || i === 4 || i === 5 || i === 14 ? 'left' : 'center',
        wrapText: true,
      };
      c.border = {
        top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      };
    });
    wsAmirlik.getRow(curRow).height = 28;
    curRow++;

    secondaryPeople.forEach((p, idx) => {
      const dm = buildPersonDayStatusMap(p.id, effectiveRawAssignments, locations);
      let dutyDays = 0;
      let standbyDays = 0;
      let fmiDaysCount = 0;
      let mesaiDays = 0;
      amirlikDateList.forEach(d => {
        const k = dm.get(d)?.kind || 'MESAI';
        if (k === 'GOREV') dutyDays++;
        else if (k === 'STANDBY_ANKARA') standbyDays++;
        else if (k === 'FMI') fmiDaysCount++;
        else mesaiDays++;
      });
      const leaveWeeks =
        conditions?.autoDetectLeaveWeeks !== false
          ? detectAnkaraMesaiLeavePeriods(p.id, effectiveRawAssignments, locations, amirlikDateList, 2)
          : [];
      const excuses = getPersonExcuses(p);
      const excText =
        excuses.length > 0
          ? excuses
              .map(e => `${formatTrDateShort(e.date)}${e.reason ? ' - ' + e.reason : ''}`)
              .join(' | ')
          : '—';

      const vals = [
        idx + 1,
        resolvePersonnelUnit(p),
        p.name,
        p.amirlik || '—',
        p.role,
        p.secondaryResponsibilities?.join(', ') || '—',
        p.workloadFactor,
        p.ankaraFactor,
        dutyDays,
        standbyDays,
        fmiDaysCount,
        mesaiDays,
        standbyDays + mesaiDays,
        leaveWeeks.length > 0 ? `${leaveWeeks.length} Aralık` : '—',
        excText,
      ];
      vals.forEach((v, i) => {
        const c = wsAmirlik.getCell(curRow, i + 1);
        c.value = v;
        c.font = {
          size: 9,
          bold: i === 2 || i === 12,
          color: { argb: i === 14 && excuses.length > 0 ? 'FF991B1B' : 'FF1E293B' },
        };
        c.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: idx % 2 === 0 ? 'FFFFFFFF' : 'FFF8FAFC' },
        };
        if (i === 6 || i === 7) c.numFmt = '0.0';
        if (i >= 8 && i <= 12) c.numFmt = '#,##0';
        c.alignment = {
          vertical: 'middle',
          horizontal: i === 2 || i === 3 || i === 4 || i === 5 || i === 14 ? 'left' : 'center',
          wrapText: i === 14 || i === 5,
        };
        c.border = {
          top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          right: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        };
      });
      wsAmirlik.getRow(curRow).height = 20;
      curRow++;
    });

    // B360 Pilotları (Görev planı dışı amirlik desteği — sarı dolgu ile işaretlenir)
    b60FlatRows.forEach((b60Item, bIdx) => {
      const vals = [
        secondaryPeople.length + bIdx + 1,
        b60Item.def.unitLabel,
        b60Item.def.name,
        b60Item.def.amirlik,
        'B360 Pilotu (Görev Planı Yok)',
        b60Item.def.title,
        '—',
        '—',
        0,
        0,
        0,
        b60Item.coveredDays,
        b60Item.coveredDays,
        '—',
        `B360 Amirlik Desteği (Hedef: ${b60Item.budgetDays}G · Havuz Dışı)`,
      ];
      vals.forEach((v, i) => {
        const c = wsAmirlik.getCell(curRow, i + 1);
        c.value = v;
        c.font = {
          size: 9,
          bold: i === 2 || i === 12 || i === 1,
          color: { argb: 'FF78350F' },
        };
        c.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: 'FFFEF08A' }, // Sarı dolgu (Yellow highlight)
        };
        if (i >= 8 && i <= 12) c.numFmt = '#,##0';
        c.alignment = {
          vertical: 'middle',
          horizontal: i === 2 || i === 3 || i === 4 || i === 5 || i === 14 ? 'left' : 'center',
          wrapText: i === 14 || i === 5,
        };
        c.border = {
          top: { style: 'thin', color: { argb: 'FFEAB308' } },
          bottom: { style: 'thin', color: { argb: 'FFEAB308' } },
          left: { style: 'thin', color: { argb: 'FFEAB308' } },
          right: { style: 'thin', color: { argb: 'FFEAB308' } },
        };
      });
      wsAmirlik.getRow(curRow).height = 20;
      curRow++;
    });

    // Dedicated "Yıllık İzin Kullanım" Worksheet (appended AFTER Birim Amirlikleri so sheet3 live chart index never shifts)
    {
      const wsLeave = wb.addWorksheet('Yıllık İzin Kullanım', {
        properties: { tabColor: { argb: 'FF059669' } },
        views: [{ state: 'frozen', ySplit: 4, showGridLines: true }],
      });

      const leaveResult = buildAnnualLeavePlans({
        personnel: effectiveRawPersonnel,
        assignments: effectiveRawAssignments,
        locations,
        seasonStartDate: seasonStartDate || DEFAULT_SEASON_DATES.startDate,
        seasonEndDate: seasonEndDate || DEFAULT_SEASON_DATES.endDate,
      });

      const periodColCount = Math.max(1, leaveResult.maxPeriodCount);
      const totalLeaveCols = 8 + periodColCount;

      const leaveColWidths = [6, 12, 27, 27, 15, 14, 18];
      for (let i = 0; i < periodColCount; i++) {
        leaveColWidths.push(30);
      }
      leaveColWidths.push(54);
      leaveColWidths.forEach((w, idx) => {
        wsLeave.getColumn(idx + 1).width = w;
      });

      // Banner Row 1
      wsLeave.mergeCells(1, 1, 1, totalLeaveCols);
      const lTitle = wsLeave.getCell(1, 1);
      lTitle.value = `KİŞİ BAZLI PERSONEL YILLIK İZİN KULLANILABİLİR LİSTESİ (TAHMİNİ İZİN PERİYOTLARI) — ${deptDisplayLabel} · ${personnelType}`;
      lTitle.font = { name: 'Calibri', bold: true, size: 13, color: { argb: 'FFFFFFFF' } };
      lTitle.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF064E3B' } };
      lTitle.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
      wsLeave.getRow(1).height = 28;

      // Subtitle Row 2
      wsLeave.mergeCells(2, 1, 2, totalLeaveCols);
      const lSub = wsLeave.getCell(2, 1);
      lSub.value = `Dönem: ${seasonRangeLabel}  |  Kural: Görev, Ankara bekleme ve FMİ haricinde takvimde kalan tüm kesintisiz Ankara mesai boşlukları (2, 3, 4, 5, 6, 7+ gün; Koşul 2 taşra personelinin 2×7G Ankara mesaileri dahil) yıllık izin kullanılabilir periyotlar olarak listelenmiştir.`;
      lSub.font = { name: 'Calibri', italic: true, size: 9.5, color: { argb: 'FF334155' } };
      lSub.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFECFDF5' } };
      lSub.alignment = { vertical: 'middle', horizontal: 'left', indent: 1, wrapText: true };
      wsLeave.getRow(2).height = 22;

      // Table Header Row 4
      const leaveHeaders: string[] = [
        'Sıra',
        'Birim',
        'Personel Adı',
        'Görevi / Birim Amirliği',
        'Ankara Mesai (G)',
        'Periyot Sayısı',
        'Toplam Yıllık İzin (G)',
      ];
      for (let i = 0; i < periodColCount; i++) {
        leaveHeaders.push(`${i + 1}. Periyot (İzin Kullanılabilir Tarih)`);
      }
      leaveHeaders.push('Tüm İzin Kullanılabilir Periyotlar (Özet)');

      const leaveHdrRow = wsLeave.getRow(4);
      leaveHdrRow.height = 28;
      leaveHeaders.forEach((h, cIdx) => {
        const cell = leaveHdrRow.getCell(cIdx + 1);
        cell.value = h;
        cell.font = { name: 'Calibri', bold: true, size: 9.5, color: { argb: 'FFFFFFFF' } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
        cell.alignment = {
          vertical: 'middle',
          horizontal: cIdx === 2 || cIdx === 3 || cIdx >= 7 ? 'left' : 'center',
          wrapText: true,
        };
        cell.border = headerBorder;
      });

      let totalMesaiSum = 0;
      let totalPeriodSum = 0;
      let totalUsableLeaveDaysSum = 0;

      leaveResult.plans.forEach((plan, pIdx) => {
        const rNum = 5 + pIdx;
        const row = wsLeave.getRow(rNum);
        const zebra = pIdx % 2 === 0 ? 'FFFFFFFF' : 'FFF8FAFC';

        totalMesaiSum += plan.ankaraMesaiDays;
        totalPeriodSum += plan.estimatedLeavePeriods.length;
        totalUsableLeaveDaysSum += plan.totalUsableLeaveDays;

        const roleAmirlik = plan.person.amirlik
          ? `${plan.person.role} · ${plan.person.amirlik}`
          : plan.person.role;

        const summaryText =
          plan.estimatedLeavePeriods.length > 0
            ? plan.estimatedLeavePeriods
                .map(per => `${per.periodNo}. Periyot: ${per.statementText}`)
                .join(' | ')
            : 'En az 2 günlük kesintisiz Ankara mesai boşluğu yok';

        const fixedVals: Array<string | number> = [
          pIdx + 1,
          plan.unit,
          plan.person.name,
          roleAmirlik,
          plan.ankaraMesaiDays,
          plan.estimatedLeavePeriods.length,
          plan.totalUsableLeaveDays,
        ];

        fixedVals.forEach((val, cIdx) => {
          const cell = row.getCell(cIdx + 1);
          cell.value = val;
          cell.font = {
            name: 'Calibri',
            size: 9.5,
            bold: cIdx === 2 || cIdx === 5 || cIdx === 6,
            color: { argb: cIdx === 5 || cIdx === 6 ? 'FF065F46' : 'FF1E293B' },
          };
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: zebra } };
          cell.alignment = {
            vertical: 'middle',
            horizontal: cIdx === 2 || cIdx === 3 ? 'left' : 'center',
            wrapText: cIdx === 2 || cIdx === 3,
          };
          if (cIdx === 4 || cIdx === 5 || cIdx === 6) cell.numFmt = '#,##0';
          cell.border = thinBorder;
        });

        for (let k = 0; k < periodColCount; k++) {
          const cell = row.getCell(8 + k);
          const per = plan.estimatedLeavePeriods[k];
          cell.border = thinBorder;
          if (per) {
            cell.value = `${per.statementText}\n(${per.mesaiDaysCount}G İzin: ${per.mesaiDateRangeText})`;
            cell.font = { name: 'Calibri', size: 8.5, bold: true, color: { argb: 'FF1E293B' } };
            cell.fill = {
              type: 'pattern',
              pattern: 'solid',
              fgColor: { argb: per.amirlikSafe ? 'FFECFDF5' : 'FFFFFBEB' },
            };
            cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
          } else {
            cell.value = '—';
            cell.font = { name: 'Calibri', size: 9, color: { argb: 'FF94A3B8' } };
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: zebra } };
            cell.alignment = { vertical: 'middle', horizontal: 'center' };
          }
        }

        const sumCell = row.getCell(totalLeaveCols);
        sumCell.value = summaryText;
        sumCell.font = { name: 'Calibri', size: 8.5, color: { argb: 'FF334155' } };
        sumCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: zebra } };
        sumCell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
        sumCell.border = thinBorder;

        const summaryLines = Math.max(2, Math.ceil(summaryText.length / 54));
        row.height = Math.max(28, summaryLines * 13 + 6);
      });

      const leaveFootRow = wsLeave.getRow(5 + leaveResult.plans.length);
      leaveFootRow.height = 24;
      for (let c = 1; c <= totalLeaveCols; c++) {
        const cell = leaveFootRow.getCell(c);
        cell.border = headerBorder;
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
        cell.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: 'FF0F172A' } };
        cell.alignment = { vertical: 'middle', horizontal: c === 3 ? 'left' : 'center' };
        if (c === 3) {
          cell.value = `Toplam ${leaveResult.plans.length} Personel`;
        } else if (c === 5) {
          cell.value = totalMesaiSum;
          cell.numFmt = '#,##0';
        } else if (c === 6) {
          cell.value = totalPeriodSum;
          cell.numFmt = '#,##0';
        } else if (c === 7) {
          cell.value = totalUsableLeaveDaysSum;
          cell.numFmt = '#,##0';
        } else if (c === totalLeaveCols) {
          cell.value = `Ort. ${(totalUsableLeaveDaysSum / Math.max(1, leaveResult.plans.length)).toFixed(1)} gün/kişi (${(totalPeriodSum / Math.max(1, leaveResult.plans.length)).toFixed(1)} periyot/kişi)`;
        } else {
          cell.value = '';
        }
      }
    }
  }

  const excelJsBuffer = await wb.xlsx.writeBuffer();
  if (sortedForExcel.length === 0) {
    return new Uint8Array(excelJsBuffer);
  }

  // Post-process zip to inject genuine live OOXML Stacked Bar Chart on Sheet 3 anchored at top-right (above/beside table)
  const zip = await JSZip.loadAsync(excelJsBuffer);

  const categories = chartDataRows.map(d => d.fullName);
  const categoryColLetter = 'A';
  let nextCol = isAllUnits ? 2 : 1;
  const seriesSpecs: ChartSeriesSpec[] = [
    {
      title: 'Dış Görev Günü',
      colLetter: colIndexToLetter(nextCol++),
      hexColor: '4F46E5',
      values: chartDataRows.map(d => d.dutyDays),
    },
  ];
  if (hasSupportDuties) {
    seriesSpecs.push({
      title: supportBarLabel,
      colLetter: colIndexToLetter(nextCol++),
      hexColor: '0891B2',
      values: chartDataRows.map(d => d.supportDutyDays),
    });
  }
  if (hasStandbyLocations) {
    seriesSpecs.push({
      title: standbyBarLabel,
      colLetter: colIndexToLetter(nextCol++),
      hexColor: 'D97706',
      values: chartDataRows.map(d => d.ankaraStandbyDays),
    });
  }
  seriesSpecs.push({
    title: 'FMI Dinlenme',
    colLetter: colIndexToLetter(nextCol++),
    hexColor: '9333EA',
    values: chartDataRows.map(d => d.fmiDays),
  });
  seriesSpecs.push({
    title: 'Tahmini Yıllık İzin',
    colLetter: colIndexToLetter(nextCol++),
    hexColor: '10B981',
    values: chartDataRows.map(d => d.plannedLeaveDays || 0),
  });
  seriesSpecs.push({
    title: ankaraLabel,
    colLetter: colIndexToLetter(nextCol++),
    hexColor: '0EA5E9',
    values: chartDataRows.map(d => d.ankaraDays),
  });

  const chartXml = buildChartXml(
    `${deptDisplayLabel} · ${personnelType} Gün Dengesi`,
    sheet3Name,
    categoryColLetter,
    categories,
    4,
    s3FirstDataRow,
    s3LastDataRow,
    seriesSpecs
  );

  zip.file('xl/charts/chart1.xml', chartXml);

  if (pngImageAdded && zip.file('xl/drawings/drawing1.xml')) {
    // Append chart anchor to existing drawing1.xml created by exceljs
    const existingDrawing = await zip.file('xl/drawings/drawing1.xml')!.async('string');
    const existingDrawingRels = await zip.file('xl/drawings/_rels/drawing1.xml.rels')!.async('string');

    const chartRelId = 'rId99';
    const anchorXml = buildChartAnchorXml(
      chartRelId,
      99,
      chartStartColIdx,
      1,
      chartStartColIdx + 12,
      24
    );
    zip.file(
      'xl/drawings/drawing1.xml',
      existingDrawing.replace('</xdr:wsDr>', `${anchorXml}</xdr:wsDr>`)
    );
    zip.file(
      'xl/drawings/_rels/drawing1.xml.rels',
      existingDrawingRels.replace(
        '</Relationships>',
        `<Relationship Id="${chartRelId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart1.xml"/></Relationships>`
      )
    );
  } else {
    // Create drawing1.xml & wire sheet3.xml cleanly
    const drawingXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  ${buildChartAnchorXml('rId1', 2, chartStartColIdx, 1, chartStartColIdx + 12, 24)}
</xdr:wsDr>`;
    zip.file('xl/drawings/drawing1.xml', drawingXml);
    zip.file(
      'xl/drawings/_rels/drawing1.xml.rels',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart1.xml"/></Relationships>`
    );
    zip.file(
      'xl/worksheets/_rels/sheet3.xml.rels',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/></Relationships>`
    );
    const sheet3Xml = await zip.file('xl/worksheets/sheet3.xml')?.async('string');
    if (sheet3Xml && !sheet3Xml.includes('<drawing ')) {
      zip.file(
        'xl/worksheets/sheet3.xml',
        sheet3Xml.replace('</worksheet>', '<drawing r:id="rId1"/></worksheet>')
      );
    }
  }

  // Register drawing & chart content types in [Content_Types].xml
  const contentTypesXml = await zip.file('[Content_Types].xml')?.async('string');
  if (contentTypesXml) {
    let additions = '';
    if (!contentTypesXml.includes('/xl/drawings/drawing1.xml')) {
      additions +=
        '<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>';
    }
    if (!contentTypesXml.includes('/xl/charts/chart1.xml')) {
      additions +=
        '<Override PartName="/xl/charts/chart1.xml" ContentType="application/vnd.openxmlformats-officedocument.chart+xml"/>';
    }
    if (additions) {
      zip.file(
        '[Content_Types].xml',
        contentTypesXml.replace('</Types>', `${additions}</Types>`)
      );
    }
  }

  return await zip.generateAsync({
    type: 'uint8array',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
};

export const buildExportStatisticsParams = ({
  department,
  personnelType,
  locations,
  conditions,
  assignments,
  personnel,
}: {
  department: DepartmentType;
  personnelType: PersonnelType;
  locations: Location[];
  conditions: PlanningConditions;
  assignments: RosterAssignment[];
  personnel: Personnel[];
}): ExportStatisticsParams => {
  const hasBell429Context = department === 'Bell-429' || department === 'TÜMÜ';
  const fieldLocations = locations.filter(
    loc => !(hasBell429Context && isBell429StandbyRegion(loc))
  );
  const hasStandbyLocations = hasBell429Context && locations.some(isBell429StandbyRegion);
  const hasSupportDuties =
    assignments.some(a => a.isSupportDuty) ||
    ((department === 'Bell-429' || department === 'TÜMÜ') &&
      personnelType === 'Uçuş Teknisyeni');
  const sbLoc = locations.find(isBell429StandbyRegion);
  const standbyPeriodDays = Math.max(1, sbLoc?.rotationDays || 7);

  const getDaysDiff = (start: string, end: string) => {
    const s = new Date(start + 'T00:00:00Z');
    const e = new Date(end + 'T00:00:00Z');
    return Math.ceil(Math.abs(e.getTime() - s.getTime()) / 86400000) + 1;
  };
  const formatDateRange = (startStr: string, endStr: string) => {
    try {
      const s = new Date(startStr + 'T00:00:00Z');
      const e = new Date(endStr + 'T00:00:00Z');
      const sFmt = s.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', timeZone: 'UTC' });
      const eFmt = e.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', timeZone: 'UTC' });
      return sFmt === eFmt ? sFmt : `${sFmt} - ${eFmt}`;
    } catch {
      return `${startStr} / ${endStr}`;
    }
  };

  let minDate = new Date((conditions.startDate || DEFAULT_SEASON_DATES.startDate) + 'T00:00:00Z');
  let maxDate = new Date((conditions.endDate || DEFAULT_SEASON_DATES.endDate) + 'T00:00:00Z');
  assignments.forEach(a => {
    const s = new Date(a.startDate + 'T00:00:00Z');
    const e = new Date(a.endDate + 'T00:00:00Z');
    if (!isNaN(s.getTime()) && s < minDate) minDate = s;
    if (!isNaN(e.getTime()) && e > maxDate) maxDate = e;
  });
  const totalSeasonDays =
    Math.ceil(Math.abs(maxDate.getTime() - minDate.getTime()) / 86400000) + 1;
  const seasonStartStr = minDate.toLocaleDateString('tr-TR', {
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  });
  const seasonEndStr = maxDate.toLocaleDateString('tr-TR', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });

  const allSeasonDates = computeAllSeasonDates(
    personnel.map(p => ({
      id: p.id,
      orderNo: p.orderNo,
      fullName: p.name,
      role: p.role,
      dutyDays: 0,
      dutyPeriods: 0,
      supportDutyDays: 0,
      supportDutyPeriods: 0,
      ankaraStandbyDays: 0,
      ankaraStandbyPeriods: 0,
      fmiDays: 0,
      fmiPeriods: 0,
      ankaraDays: 0,
      totalDays: 0,
      assignments: assignments.filter(a => a.personnelId === p.id),
    })),
    conditions.startDate,
    conditions.endDate
  );

  const locById = new Map<string, Location>();
  locations.forEach(l => locById.set(l.id, l));
  const isStandbyAssignment = (a: RosterAssignment) =>
    Boolean(a.locationId && isBell429StandbyRegion(locById.get(a.locationId) || { id: a.locationId }));

  const personnelStats: ExcelPersonStat[] = sortPersonnelMasterPool(personnel).map(p => {
    const personAssignments = assignments
      .filter(a => a.personnelId === p.id)
      .sort((a, b) => a.startDate.localeCompare(b.startDate));
    const fieldAssignments = personAssignments.filter(
      a =>
        a.type === 'GOREV' &&
        !a.isSupportDuty &&
        !(hasBell429Context && isStandbyAssignment(a))
    );
    const supportAssignments = personAssignments.filter(
      a => a.type === 'GOREV' && Boolean(a.isSupportDuty)
    );
    const ankaraStandbyAssignments = personAssignments.filter(
      a =>
        a.type === 'GOREV' &&
        hasBell429Context &&
        (department === 'Bell-429' || resolvePersonnelUnit(p) === 'Bell-429') &&
        isStandbyAssignment(a)
    );
    const fmiAssignments = personAssignments.filter(a => a.type === 'FMI');
    const dutyDays = fieldAssignments.reduce((acc, c) => acc + getDaysDiff(c.startDate, c.endDate), 0);
    const supportDutyDays = supportAssignments.reduce((acc, c) => acc + getDaysDiff(c.startDate, c.endDate), 0);
    const ankaraStandbyDays = ankaraStandbyAssignments.reduce((acc, c) => acc + getDaysDiff(c.startDate, c.endDate), 0);
    const ankaraStandbyPeriods = ankaraStandbyAssignments.reduce(
      (acc, c) => acc + Math.max(1, Math.ceil(getDaysDiff(c.startDate, c.endDate) / standbyPeriodDays)),
      0
    );
    const fmiDays = fmiAssignments.reduce((acc, c) => acc + getDaysDiff(c.startDate, c.endDate), 0);
    const pUnit = resolvePersonnelUnit(p);
    const isAt802 = pUnit === 'AT-802';
    const excuseSet = new Set(getPersonExcuses(p).map(e => e.date));
    const postFmi = isAt802
      ? { dateSet: new Set<string>(), periods: [], totalDays: 0 }
      : detectPostFmiLeaveDates(
          p.id,
          personAssignments,
          locations,
          allSeasonDates,
          excuseSet,
          pUnit
        );
    const grossAnkaraDays = Math.max(
      0,
      totalSeasonDays - dutyDays - supportDutyDays - fmiDays - (hasStandbyLocations ? ankaraStandbyDays : 0)
    );
    const plannedLeaveDays = isAt802 ? grossAnkaraDays : Math.min(grossAnkaraDays, postFmi.totalDays);
    const ankaraDays = isAt802 ? grossAnkaraDays : Math.max(0, grossAnkaraDays - plannedLeaveDays);

    return {
      id: p.id,
      orderNo: p.orderNo,
      fullName: p.name,
      role: p.role,
      unit: pUnit,
      dutyDays,
      dutyPeriods: fieldAssignments.length,
      supportDutyDays,
      supportDutyPeriods: supportAssignments.length,
      ankaraStandbyDays,
      ankaraStandbyPeriods,
      fmiDays,
      fmiPeriods: fmiAssignments.length,
      plannedLeaveDays,
      plannedLeaveDates: Array.from(postFmi.dateSet),
      ankaraDays,
      totalDays: isAt802
        ? dutyDays + supportDutyDays + ankaraDays + fmiDays + ankaraStandbyDays
        : dutyDays + supportDutyDays + plannedLeaveDays + ankaraDays + fmiDays + ankaraStandbyDays,
      assignments: personAssignments,
    };
  });

  return {
    department,
    personnelType,
    locations,
    fieldLocations,
    hasStandbyLocations,
    hasSupportDuties,
    ankaraLabel: 'Ankara Mesai',
    standbyBarLabel: 'Ankara 1/2 Bekleme',
    supportBarLabel: 'Bell-429 Dış Görev Destekleme',
    seasonStartDate: conditions.startDate,
    seasonEndDate: conditions.endDate,
    seasonRangeLabel: `${seasonStartStr} – ${seasonEndStr}`,
    totalSeasonDays,
    rotationDays: conditions.rotationDays || 14,
    fmiDays: conditions.fmiDays ?? 5,
    dutyStartDayOfWeek: conditions.dutyStartDayOfWeek ?? 4,
    personnelStats,
    getDaysDiff,
    formatDateRange,
    rawPersonnel: personnel,
    rawAssignments: assignments,
    conditions,
  };
};

export const downloadStatisticsReportExcel = async (
  params: ExportStatisticsParams
): Promise<void> => {
  const bytes = await buildStatisticsWorkbookBuffer(params);
  const blob = new Blob([bytes.buffer as ArrayBuffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  const safeDept = params.department === 'TÜMÜ' ? 'Tum_Birimler' : params.department;
  link.download = `Istatistik_Raporu_${safeDept}_${params.personnelType}.xlsx`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
};
