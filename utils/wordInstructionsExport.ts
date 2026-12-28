import JSZip from 'jszip';
import { DepartmentType, Personnel, PersonnelType, PlanningConditions } from '../types';
import { getAllRulesAndInstructions, formatTrDateShort, RuleCatalogSection } from './rosterAnalytics';
import { getPersonExcuses, sortPersonnelMasterPool } from '../constants/planningConfig';

const escapeXml = (str: string): string =>
  (str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

const xmlParagraph = (
  text: string,
  options?: {
    bold?: boolean;
    italic?: boolean;
    size?: number; // half-points (e.g., 22 = 11pt)
    color?: string; // hex without #
    spaceBefore?: number;
    spaceAfter?: number;
    shadingFill?: string;
    bullet?: boolean;
    align?: 'left' | 'center' | 'right' | 'both';
    borderBottom?: string;
  }
): string => {
  const size = options?.size ?? 20;
  const color = options?.color ?? '1E293B';
  const spaceBefore = options?.spaceBefore ?? 0;
  const spaceAfter = options?.spaceAfter ?? 80;
  const align = options?.align ?? 'left';

  const pPrParts: string[] = [
    `<w:spacing w:before="${spaceBefore}" w:after="${spaceAfter}" w:line="276" w:lineRule="auto"/>`,
    `<w:jc w:val="${align}"/>`,
  ];
  if (options?.bullet) {
    pPrParts.push(`<w:ind w:left="420" w:hanging="220"/>`);
  }
  if (options?.shadingFill) {
    pPrParts.push(`<w:shd w:val="clear" w:color="auto" w:fill="${options.shadingFill}"/>`);
  }
  if (options?.borderBottom) {
    pPrParts.push(
      `<w:pBdr><w:bottom w:val="single" w:sz="8" w:space="4" w:color="${options.borderBottom}"/></w:pBdr>`
    );
  }

  const rPrParts: string[] = [
    `<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/>`,
    `<w:color w:val="${color}"/>`,
    `<w:sz w:val="${size}"/>`,
    `<w:szCs w:val="${size}"/>`,
  ];
  if (options?.bold) rPrParts.push('<w:b/>');
  if (options?.italic) rPrParts.push('<w:i/>');

  const prefix = options?.bullet ? '•  ' : '';
  return `<w:p><w:pPr>${pPrParts.join('')}</w:pPr><w:r><w:rPr>${rPrParts.join('')}</w:rPr><w:t xml:space="preserve">${escapeXml(prefix + text)}</w:t></w:r></w:p>`;
};

export interface WordInstructionsParams {
  department: DepartmentType;
  personnelType: PersonnelType;
  conditions?: PlanningConditions;
  personnel?: Personnel[];
  rulesOverride?: RuleCatalogSection[];
}

export const buildInstructionsDocxBuffer = async (
  params: WordInstructionsParams
): Promise<Uint8Array> => {
  const { department, personnelType, conditions, personnel = [] } = params;
  const rules = params.rulesOverride || getAllRulesAndInstructions(conditions);

  const generatedAt = new Date().toLocaleDateString('tr-TR', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });
  const periodText =
    conditions?.startDate && conditions?.endDate
      ? `${formatTrDateShort(conditions.startDate)} – ${formatTrDateShort(conditions.endDate)}`
      : 'Tanımlanmamış';
  const unitText = department === 'TÜMÜ' ? 'Tüm Birimler (Bell-429 · T-70 · AT-802)' : department;

  const bodyParts: string[] = [];

  // Başlık bloğu
  bodyParts.push(
    xmlParagraph('HAVACILIK PERSONEL GÖREV PLANLAMA SİSTEMİ', {
      bold: true,
      size: 32,
      color: '0F172A',
      spaceBefore: 0,
      spaceAfter: 60,
      align: 'left',
      borderBottom: '1D4ED8',
    })
  );
  bodyParts.push(
    xmlParagraph('Tüm Güncel Talimatlar, Ana Kurallar ve Alt Koşullar Dokümanı', {
      bold: true,
      size: 24,
      color: '1D4ED8',
      spaceBefore: 60,
      spaceAfter: 160,
    })
  );

  // Meta özet kutusu
  bodyParts.push(
    xmlParagraph(`Planlanan Birim: ${unitText}   |   Personel Grubu: ${personnelType}`, {
      size: 19,
      color: '334155',
      spaceBefore: 40,
      spaceAfter: 30,
      shadingFill: 'F1F5F9',
    })
  );
  bodyParts.push(
    xmlParagraph(`Dönem: ${periodText}   |   Rapor Tarihi: ${generatedAt}`, {
      size: 19,
      color: '334155',
      spaceBefore: 0,
      spaceAfter: 30,
      shadingFill: 'F1F5F9',
    })
  );
  bodyParts.push(
    xmlParagraph(
      `Görev Süresi: ${conditions?.rotationDays ?? 14} Gün   |   FMİ Dinlenme: ${conditions?.fmiDays ?? 5} Gün   |   Bell-429 Koşulu: ${conditions?.bell429PilotConditionMode === 'KOSUL_2' ? 'Koşul 2' : 'Koşul 1'}`,
      {
        size: 19,
        color: '334155',
        spaceBefore: 0,
        spaceAfter: 200,
        shadingFill: 'F1F5F9',
      }
    )
  );

  // Kurallar ve Alt Koşullar
  for (const section of rules) {
    const statusLabel = section.active ? 'Aktif' : 'Pasif';
    bodyParts.push(
      xmlParagraph(`${section.code}. ${section.title}  [${section.category} · ${statusLabel}]`, {
        bold: true,
        size: 23,
        color: '0F172A',
        spaceBefore: 180,
        spaceAfter: 50,
        shadingFill: 'EFF6FF',
        borderBottom: 'BFDBFE',
      })
    );
    bodyParts.push(
      xmlParagraph(section.summary, {
        italic: true,
        size: 19,
        color: '475569',
        spaceBefore: 40,
        spaceAfter: 60,
      })
    );
    for (const sub of section.subRules) {
      bodyParts.push(
        xmlParagraph(sub, {
          size: 19,
          color: '1E293B',
          spaceBefore: 20,
          spaceAfter: 45,
          bullet: true,
        })
      );
    }
  }

  // Tanımlı Pilot Mazeretleri Özeti (varsa)
  const excusesRows = sortPersonnelMasterPool(personnel)
    .map(p => ({ name: p.name, amirlik: p.amirlik || '', excuses: getPersonExcuses(p) }))
    .filter(item => item.excuses.length > 0);

  if (excusesRows.length > 0) {
    bodyParts.push(
      xmlParagraph('EK: Tanımlı Personel Mazeret Tarihleri', {
        bold: true,
        size: 22,
        color: '991B1B',
        spaceBefore: 240,
        spaceAfter: 60,
        shadingFill: 'FEF2F2',
        borderBottom: 'FECACA',
      })
    );
    for (const row of excusesRows) {
      const excText = row.excuses
        .map(e => `${formatTrDateShort(e.date)}${e.reason ? ' - ' + e.reason : ''}`)
        .join('  |  ');
      bodyParts.push(
        xmlParagraph(`${row.name}${row.amirlik ? ` (${row.amirlik})` : ''}: ${excText}`, {
          size: 18,
          color: '1E293B',
          spaceBefore: 20,
          spaceAfter: 35,
          bullet: true,
        })
      );
    }
  }

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    ${bodyParts.join('\n    ')}
    <w:sectPr>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="1080" w:right="1080" w:bottom="1080" w:left="1080" w:header="708" w:footer="708" w:gutter="0"/>
    </w:sectPr>
  </w:body>
</w:document>`;

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  const docRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults>
    <w:rPrDefault>
      <w:rPr>
        <w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/>
        <w:sz w:val="20"/>
        <w:szCs w:val="20"/>
        <w:lang w:val="tr-TR"/>
      </w:rPr>
    </w:rPrDefault>
  </w:docDefaults>
</w:styles>`;

  const zip = new JSZip();
  zip.file('[Content_Types].xml', contentTypesXml);
  zip.file('_rels/.rels', rootRelsXml);
  zip.file('word/document.xml', documentXml);
  zip.file('word/styles.xml', stylesXml);
  zip.file('word/_rels/document.xml.rels', docRelsXml);

  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
};

export const downloadInstructionsWord = async (params: WordInstructionsParams): Promise<void> => {
  const buffer = await buildInstructionsDocxBuffer(params);
  const blob = new Blob([buffer as BlobPart], {
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  const safeDept = params.department === 'TÜMÜ' ? 'Tum_Birimler' : params.department;
  link.href = url;
  link.download = `Gorev_Planlama_Talimatlar_ve_Kosullar_${safeDept}.docx`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
};
