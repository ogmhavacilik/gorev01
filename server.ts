import path from 'node:path';
import express from 'express';
import type {
  DepartmentType,
  PersonnelType,
  YoklamaSourceRecord,
  YoklamaSourceStatus,
  YoklamaSyncResponse,
} from './types.ts';

const PORT = 3000;

const getServerSecretsConfig = () => ({
  geminiApiKey: (process.env.GEMINI_API_KEY || '').trim(),
  firebaseApiKey: (process.env.FIREBASE_API_KEY || '').trim(),
});
void getServerSecretsConfig;

const DEFAULT_PILOT_YOKLAMA_URL =
  'https://docs.google.com/spreadsheets/d/1wjlnDNIGS_kAqHs226PHJQJaca7hokn7yiOLb-JR5x0/edit?gid=417699309#gid=417699309';
const DEFAULT_TECH_YOKLAMA_URL =
  'https://docs.google.com/spreadsheets/d/1EbwS6gIo8DHIdpZKyrX4JwM0aDejCrhRBsK-PK0f_fk/edit?gid=0#gid=0';

const ALLOWED_YOKLAMA_HOSTS = new Set([
  'script.google.com',
  'script.googleusercontent.com',
  'docs.google.com',
]);

const isAllowedYoklamaUrl = (rawUrl: string): boolean => {
  try {
    const parsed = new URL(rawUrl.trim());
    return parsed.protocol === 'https:' && ALLOWED_YOKLAMA_HOSTS.has(parsed.hostname);
  } catch {
    return false;
  }
};

const detectDepartmentFromText = (rawText: string): DepartmentType | null => {
  const norm = rawText.toLocaleUpperCase('tr').replace(/[\s_-]+/g, '');
  if (norm.includes('AT802')) return 'AT-802';
  if (norm.includes('T70')) return 'T-70';
  if (norm.includes('BELL429') || norm.includes('B429')) return 'Bell-429';
  return null;
};

const mapExternalRole = (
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
    if (
      lower.includes('harekat') ||
      lower.includes('haraket') ||
      lower.includes('kalite') ||
      lower.includes('idari')
    ) {
      return 'Harekat ve Kalite';
    }
    if (
      lower.includes('başpilot') ||
      lower.includes('baspilot') ||
      lower.includes('şef') ||
      lower.includes('sef')
    ) {
      return 'Başpilot';
    }
    if (
      lower.includes('kaptan') ||
      lower.includes('(t)') ||
      lower.includes('tecrübe') ||
      lower.includes('tecrube')
    ) {
      return 'Kaptan Pilot (T)';
    }
    if (department === 'Bell-429') {
      return 'Kaptan Pilot (T)';
    }
    if (lower.includes('(y)') || lower.includes('yeni') || lower.includes('ikinci')) {
      return 'Pilot (Y)';
    }
    return idx < Math.ceil(total / 2) ? 'Kaptan Pilot (T)' : 'Pilot (Y)';
  }

  if (
    lower.includes('tip şef') ||
    lower.includes('tip sef') ||
    lower.includes('şef') ||
    lower.includes('sef')
  ) {
    return 'Tip Şefi';
  }
  if (lower.includes('bakım') || lower.includes('bakim')) return 'Bakım Yönetimi';
  if (lower.includes('ikmal')) return 'İkmal';
  if (lower.includes('yer destek')) return 'Yer Destek Tesisatları';
  if (lower.includes('takım') || lower.includes('takim') || lower.includes('alet')) {
    return 'Takımhane / Özel Alet';
  }
  if (lower.includes('(t)') || lower.includes('tecrübe') || lower.includes('tecrube')) {
    return 'Uçuş Teknisyeni (T)';
  }
  if (lower.includes('(y)') || lower.includes('yeni')) {
    return 'Uçuş Teknisyeni (Y)';
  }
  return idx < Math.ceil(total / 2) ? 'Uçuş Teknisyeni (T)' : 'Uçuş Teknisyeni (Y)';
};

const parseCsvRows = (csvText: string): string[][] => {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  const cleaned = csvText.replace(/^\uFEFF/, '');

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (inQuotes) {
      if (ch === '"' && cleaned[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && cleaned[i + 1] === '\n') i++;
      row.push(field.trim());
      if (row.some(cell => cell.length > 0)) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.some(cell => cell.length > 0)) rows.push(row);
  }
  return rows;
};

const extractRowsArray = (payload: unknown): unknown[] | null => {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return null;

  const obj = payload as Record<string, unknown>;
  const directKeys = [
    'personel',
    'Personel',
    'personnel',
    'Personnel',
    'rows',
    'values',
    'records',
    'items',
    'list',
    'data',
  ];
  for (const k of directKeys) {
    if (Array.isArray(obj[k])) return obj[k] as unknown[];
  }
  if (obj.data && typeof obj.data === 'object' && !Array.isArray(obj.data)) {
    const inner = obj.data as Record<string, unknown>;
    for (const k of directKeys) {
      if (Array.isArray(inner[k])) return inner[k] as unknown[];
    }
  }
  return null;
};

const isHeaderRow = (nameVal: string, colEVal: string): boolean => {
  const n = nameVal.toLocaleLowerCase('tr');
  const e = colEVal.toLocaleLowerCase('tr');
  return (
    n === 'isim' ||
    n === 'ad soyad' ||
    n === 'isim soyisim' ||
    n === 'personel adı' ||
    n === 'personel' ||
    e === 'görev' ||
    e === 'filo' ||
    e === 'birim'
  );
};

const parseRawRowsToRecords = (
  rawRows: unknown[],
  personnelType: PersonnelType
): YoklamaSourceRecord[] => {
  const extracted: Array<{
    orderNo: number;
    name: string;
    department: DepartmentType;
    rawFleetRole: string;
    titleSource: string;
  }> = [];

  rawRows.forEach((row) => {
    let rawOrder = extracted.length + 1;
    let rawName = '';
    let rawColE = '';
    let rawTitleExtra = '';

    if (Array.isArray(row)) {
      const orderCandidates = [row[0], row[1]];
      for (const cand of orderCandidates) {
        const n = Number(String(cand ?? '').trim());
        if (!isNaN(n) && n > 0 && Number.isFinite(n)) {
          rawOrder = Math.floor(n);
          break;
        }
      }
      rawName = String(row[2] ?? '').trim(); // Column C
      rawColE = String(row[4] ?? '').trim(); // Column E
      rawTitleExtra = [row[3], row[5], row[6]]
        .map(v => String(v ?? '').trim())
        .filter(Boolean)
        .join(' ');
    } else if (row && typeof row === 'object') {
      const rec = row as Record<string, unknown>;
      const entries = Object.entries(rec);
      const findVal = (matchers: string[]): string => {
        for (const m of matchers) {
          const hit = entries.find(([k]) => k.toLocaleLowerCase('tr') === m);
          if (hit && String(hit[1] ?? '').trim()) return String(hit[1]).trim();
        }
        for (const m of matchers) {
          const hit = entries.find(([k]) => k.toLocaleLowerCase('tr').includes(m));
          if (hit && String(hit[1] ?? '').trim()) return String(hit[1]).trim();
        }
        return '';
      };

      const orderStr = findVal(['sira', 'sıra', 'sıra no', 'orderno', 'no', 'a']);
      const maybeOrder = Number(orderStr);
      if (!isNaN(maybeOrder) && maybeOrder > 0) rawOrder = Math.floor(maybeOrder);

      rawName = findVal([
        'c',
        'colc',
        'isim soyisim',
        'ad soyad',
        'personel adı',
        'personeladi',
        'adsoyad',
        'isim',
        'name',
        'personel',
      ]);
      rawColE = findVal([
        'e',
        'cole',
        'filo',
        'hava aracı',
        'havaaraci',
        'ekip',
        'birim',
        'tip',
        'fleet',
        'department',
        'aircraft',
        'gorev',
        'görev',
      ]);
      rawTitleExtra = findVal(['unvan', 'ünvan', 'görevi', 'gorevi', 'rol', 'role', 'title', 'd', 'f']);
    }

    if (!rawName || isHeaderRow(rawName, rawColE)) return;
    const combinedText = `${rawColE} ${rawTitleExtra}`.trim();
    const dept = detectDepartmentFromText(combinedText);
    if (!dept) return;

    const lowerCat = combinedText.toLocaleLowerCase('tr');
    if (
      personnelType === 'Uçuş Teknisyeni' &&
      (lowerCat.includes('pilot') || lowerCat.includes('pi̇lot')) &&
      !lowerCat.includes('teknisyen')
    ) {
      return;
    }
    if (
      personnelType === 'Pilot' &&
      lowerCat.includes('teknisyen') &&
      !lowerCat.includes('pilot') &&
      !lowerCat.includes('pi̇lot')
    ) {
      return;
    }

    const dedupeKey = `${personnelType}:${dept}:${rawName.toLocaleLowerCase('tr')}`;
    if (extracted.some(item => `${personnelType}:${item.department}:${item.name.toLocaleLowerCase('tr')}` === dedupeKey)) {
      return;
    }

    extracted.push({
      orderNo: rawOrder,
      name: rawName,
      department: dept,
      rawFleetRole: rawColE || combinedText,
      titleSource: combinedText,
    });
  });

  const total = extracted.length;
  return extracted.map((item, idx) => ({
    externalKey: `${personnelType}:${item.department}:${item.name.toLocaleLowerCase('tr')}`,
    orderNo: item.orderNo,
    name: item.name,
    department: item.department,
    personnelType,
    rawFleetRole: item.rawFleetRole,
    mappedRole: mapExternalRole(item.titleSource, personnelType, idx, total, item.department),
  }));
};

const parseGoogleSheetInfo = (
  rawUrl: string
): { spreadsheetId: string; gid: string | null } | null => {
  if (!rawUrl.includes('docs.google.com/spreadsheets')) return null;
  const idMatch = rawUrl.match(/\/d\/([a-zA-Z0-9-_]+)/);
  if (!idMatch) return null;
  const gidMatch = rawUrl.match(/[?&#]gid=(\d+)/);
  return {
    spreadsheetId: idMatch[1],
    gid: gidMatch ? gidMatch[1] : null,
  };
};

const fetchWithTimeout = async (url: string, init?: RequestInit, timeoutMs = 9000) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
};

const syncSingleSource = async (
  rawUrl: string,
  personnelType: PersonnelType,
  customAction?: string
): Promise<{ status: YoklamaSourceStatus; records: YoklamaSourceRecord[] }> => {
  const url = rawUrl.trim();
  if (!isAllowedYoklamaUrl(url)) {
    return {
      records: [],
      status: {
        sourceType: personnelType,
        url: rawUrl,
        connected: false,
        hasRows: false,
        rowCount: 0,
        error: 'Geçersiz kaynak URL adresi (yalnızca Google Apps Script veya Google Sheets desteklenir).',
      },
    };
  }

  try {
    // 1. Direct Google Sheets link (reads "Personel" sheet first, then gid fallback)
    const sheetInfo = parseGoogleSheetInfo(url);
    if (sheetInfo) {
      const candidateUrls = [
        `https://docs.google.com/spreadsheets/d/${sheetInfo.spreadsheetId}/gviz/tq?tqx=out:csv&sheet=Personel`,
      ];
      if (sheetInfo.gid !== null) {
        candidateUrls.push(
          `https://docs.google.com/spreadsheets/d/${sheetInfo.spreadsheetId}/export?format=csv&gid=${sheetInfo.gid}`
        );
      }

      let sawAuthRedirect = false;
      let lastHttpError = '';

      for (const csvUrl of candidateUrls) {
        const resp = await fetchWithTimeout(csvUrl);
        if (resp.status === 401 || resp.status === 403) {
          sawAuthRedirect = true;
          continue;
        }
        if (!resp.ok) {
          lastHttpError = `HTTP ${resp.status}`;
          continue;
        }
        const csvText = await resp.text();
        if (csvText.trim().startsWith('<')) {
          sawAuthRedirect = true;
          continue;
        }
        const csvRows = parseCsvRows(csvText);
        const records = parseRawRowsToRecords(csvRows, personnelType);
        if (records.length > 0) {
          return {
            records,
            status: {
              sourceType: personnelType,
              url: rawUrl,
              connected: true,
              hasRows: true,
              rowCount: records.length,
              sheetTitle: 'Personel',
              apiMessage: `"Personel" sayfasından ${records.length} kayıt canlı çekildi.`,
            },
          };
        }
      }

      if (sawAuthRedirect) {
        return {
          records: [],
          status: {
            sourceType: personnelType,
            url: rawUrl,
            connected: false,
            hasRows: false,
            rowCount: 0,
            error:
              'E-Tablo şu an "Kısıtlı" erişimde. Google Sheets Paylaş ayarını "Bağlantıya sahip olan herkes (Görüntüleyen)" yaptığınızda otomatik okunacaktır.',
          },
        };
      }

      if (lastHttpError) {
        return {
          records: [],
          status: {
            sourceType: personnelType,
            url: rawUrl,
            connected: false,
            hasRows: false,
            rowCount: 0,
            error: `Google Sheets yanıt vermedi (${lastHttpError}).`,
          },
        };
      }

      return {
        records: [],
        status: {
          sourceType: personnelType,
          url: rawUrl,
          connected: true,
          hasRows: false,
          rowCount: 0,
          sheetTitle: 'Personel',
          apiMessage: 'Sayfaya bağlanıldı ancak AT-802 / T-70 / Bell-429 kaydı bulunamadı.',
        },
      };
    }

    // 2. Google Apps Script Web App (/exec)
    const preferredAction = (customAction || '').trim();
    const getUrl = new URL(url);
    getUrl.searchParams.set('action', preferredAction || 'getPersonel');
    getUrl.searchParams.set('sheet', 'Personel');

    const getResp = await fetchWithTimeout(getUrl.toString());
    const getText = (await getResp.text()).trim();

    if (getText && !getText.startsWith('OGM Personel Takip API Calisiyor')) {
      try {
        const parsedGet = JSON.parse(getText);
        const rows = extractRowsArray(parsedGet);
        if (rows && rows.length > 0) {
          const records = parseRawRowsToRecords(rows, personnelType);
          return {
            records,
            status: {
              sourceType: personnelType,
              url: rawUrl,
              connected: true,
              hasRows: records.length > 0,
              rowCount: records.length,
              apiMessage: `Canlı bağlantı aktif (${records.length} personel).`,
            },
          };
        }
      } catch {
        // Non-JSON GET text; proceed to POST check
      }
    }

    const postActionsToTry = Array.from(
      new Set([preferredAction, 'getPersonel', 'getAll'].filter(Boolean))
    );
    let lastApiMessage = getText || 'API yanıt verdi';

    for (const act of postActionsToTry) {
      const postResp = await fetchWithTimeout(url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action: act, sheet: 'Personel' }),
      });
      const postText = (await postResp.text()).trim();
      try {
        const parsedPost = JSON.parse(postText) as {
          success?: boolean;
          data?: unknown;
          error?: string;
        };
        const rows = extractRowsArray(parsedPost);
        if (rows && rows.length > 0) {
          const records = parseRawRowsToRecords(rows, personnelType);
          return {
            records,
            status: {
              sourceType: personnelType,
              url: rawUrl,
              connected: true,
              hasRows: records.length > 0,
              rowCount: records.length,
              apiMessage: `Canlı bağlantı aktif (${records.length} personel).`,
            },
          };
        }
        if (parsedPost && parsedPost.success === true) {
          lastApiMessage =
            'API bağlantısı kuruldu (OGM Personel Takip API Calisiyor), ancak Apps Script "Personel" sayfası için henüz satır verisi döndürmüyor.';
        } else if (parsedPost?.error) {
          lastApiMessage = parsedPost.error;
        }
      } catch {
        if (postText) lastApiMessage = postText.slice(0, 140);
      }
    }

    return {
      records: [],
      status: {
        sourceType: personnelType,
        url: rawUrl,
        connected: true,
        hasRows: false,
        rowCount: 0,
        apiMessage: lastApiMessage,
      },
    };
  } catch (error) {
    return {
      records: [],
      status: {
        sourceType: personnelType,
        url: rawUrl,
        connected: false,
        hasRows: false,
        rowCount: 0,
        error:
          error instanceof Error && error.name === 'AbortError'
            ? 'Yoklama sunucusu zaman aşımına uğradı.'
            : 'Yoklama bağlantısı kurulamadı.',
      },
    };
  }
};

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.post('/api/yoklama/sync', async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      pilotUrl?: string;
      techUrl?: string;
      customAction?: string;
    };

    const pilotUrl =
      typeof body.pilotUrl === 'string' && body.pilotUrl.trim()
        ? body.pilotUrl.trim()
        : DEFAULT_PILOT_YOKLAMA_URL;
    const techUrl =
      typeof body.techUrl === 'string' && body.techUrl.trim()
        ? body.techUrl.trim()
        : DEFAULT_TECH_YOKLAMA_URL;
    const customAction = typeof body.customAction === 'string' ? body.customAction.trim() : '';

    const [pilotRes, techRes] = await Promise.all([
      syncSingleSource(pilotUrl, 'Pilot', customAction),
      syncSingleSource(techUrl, 'Uçuş Teknisyeni', customAction),
    ]);

    const responsePayload: YoklamaSyncResponse = {
      syncedAt: new Date().toISOString(),
      records: [...pilotRes.records, ...techRes.records],
      sources: {
        pilot: pilotRes.status,
        technician: techRes.status,
      },
    };

    res.json(responsePayload);
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(import.meta.dirname, 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch(err => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
