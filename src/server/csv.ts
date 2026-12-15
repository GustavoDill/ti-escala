import type { ScheduleDataset, WorkerScheduleRow } from './types.ts';

/** Canonical (new-format) fixed headers, exactly as exported by the spreadsheet. */
export const FIXED_CSV_HEADERS = [
  'MATRÍCULA',
  'NOME',
  'TURNO',
  'FUNÇÃO',
  'ESCALA',
  'HOR.ENTRADA',
  'INIC.INTERVALO',
  'TEMPO INTERV.',
  'RETOR.INTEVALO',
  'SÁIDA',
] as const;

export const FIXED_COLUMN_COUNT = FIXED_CSV_HEADERS.length; // 10
export const LEGACY_FIXED_COLUMN_COUNT = 14;

/** Upper-cases, trims and strips accents so header detection is case/accent tolerant. */
function normalizeHeader(raw: string): string {
  return (raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\uFFFD/g, '')
    .trim()
    .toUpperCase();
}

export function brDateSortKey(raw: string): string {
  const parts = raw.trim().split('/');
  const dd = (parts[0] ?? '01').padStart(2, '0');
  const mm = (parts[1] ?? '01').padStart(2, '0');
  const yyyy = (parts[2] ?? '0000').padStart(4, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function insertDateChronologically(dates: string[], newDate: string): string[] {
  const trimmed = newDate.trim();
  if (!trimmed || dates.includes(trimmed)) return dates;
  return [...dates, trimmed].sort((a, b) => brDateSortKey(a).localeCompare(brDateSortKey(b)));
}

/**
 * Decodes a raw CSV byte buffer into a clean UTF-8 string, automatically
 * detecting UTF-8 vs Windows-1252 (Latin-1) exported by Portuguese Excel.
 */
export function decodeCsvBuffer(input: Uint8Array | Buffer | string): string {
  if (typeof input === 'string') {
    return repairReplacementChars(stripBom(input));
  }

  let bytes = input instanceof Uint8Array ? input : new Uint8Array(input);

  // Strip UTF-8 BOM if present
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    bytes = bytes.subarray(3);
  }

  try {
    const utf8Decoder = new TextDecoder('utf-8', { fatal: true });
    const decoded = utf8Decoder.decode(bytes);
    return repairReplacementChars(decoded);
  } catch {
    // Fallback to Windows-1252 (standard Brazilian Excel ANSI export encoding)
    const win1252Decoder = new TextDecoder('windows-1252');
    return win1252Decoder.decode(bytes);
  }
}

function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/**
 * Repairs common Portuguese words if a file was previously saved with U+FFFD replacement chars.
 */
function repairReplacementChars(text: string): string {
  if (!text.includes('\uFFFD')) return text;
  return text
    .replace(/MANH\uFFFD/g, 'MANHÃ')
    .replace(/NEG\uFFFDCIO/g, 'NEGÓCIO')
    .replace(/FUN\uFFFD\uFFFDO/g, 'FUNÇÃO')
    .replace(/FUN\uFFFDO/g, 'FUNÇÃO')
    .replace(/F\uFFFDRIAS/g, 'FÉRIAS');
}

/**
 * Normalizes a cell value (e.g. `8:48` -> `08:48`, trims spaces, uppercases known status keywords).
 */
export function normalizeShiftCellValue(raw: string): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return '';

  // Match H:MM -> 0H:MM
  if (/^\d:\d{2}$/.test(trimmed)) {
    return `0${trimmed}`;
  }

  const upper = trimmed.toUpperCase();
  if (upper === 'FERIAS' || upper === 'F\uFFFDRIAS') {
    return 'FÉRIAS';
  }
  if (upper === 'FOLGA') {
    return 'FOLGA';
  }
  return trimmed;
}

/**
 * Parses semicolon-delimited `escala.csv` content into a structured ScheduleDataset.
 */
export function parseEscalaCsv(rawInput: Uint8Array | Buffer | string): ScheduleDataset {
  const content = decodeCsvBuffer(rawInput);
  const rawLines = content
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter((line) => line.length > 0);

  if (rawLines.length === 0) {
    throw new Error('O arquivo escala.csv está vazio.');
  }

  const headerCells = splitSemicolonLine(rawLines[0]);
  const normHeader = headerCells.map(normalizeHeader);

  if (normHeader[0] !== 'MATRICULA') {
    throw new Error(
      `Cabeçalho inválido no escala.csv: primeira coluna deve ser "MATRÍCULA", encontrado "${headerCells[0].trim()}".`
    );
  }

  // Legacy: 14 fixed columns with SABADO in column 5. New: TURNO in column 3, 10 fixed columns.
  const isLegacy = normHeader[4] === 'SABADO';
  const isNew = !isLegacy && normHeader[2] === 'TURNO';
  if (!isLegacy && !isNew) {
    throw new Error(
      'Cabeçalho inválido no escala.csv: formato não reconhecido. Esperado o formato novo (MATRÍCULA;NOME;TURNO;FUNÇÃO;ESCALA;HOR.ENTRADA;INIC.INTERVALO;TEMPO INTERV.;RETOR.INTEVALO;SÁIDA;<datas>) ou o formato legado (MATRICULA;Nome;SETOR;FUNÇÃO;SABADO;...).'
    );
  }
  const fixedCount = isLegacy ? LEGACY_FIXED_COLUMN_COUNT : FIXED_COLUMN_COUNT;
  if (headerCells.length < fixedCount) {
    throw new Error(
      `Cabeçalho inválido no escala.csv: esperadas pelo menos ${fixedCount} colunas fixas, encontradas ${headerCells.length}.`
    );
  }

  // Column index of each field in the detected format
  const col = isLegacy
    ? { turno: 2, funcao: 3, escala: 6, entrada: 7, inicio: 8, tempo: 12, retorno: 9, saida: 11 }
    : { turno: 2, funcao: 3, escala: 4, entrada: 5, inicio: 6, tempo: 7, retorno: 8, saida: 9 };

  // Extract dynamic date headers after the fixed columns (ignoring blank trailing columns)
  const dateColumns: { index: number; date: string }[] = [];
  for (let i = fixedCount; i < headerCells.length; i++) {
    const colHeader = headerCells[i].trim();
    if (colHeader.length > 0) {
      dateColumns.push({ index: i, date: colHeader });
    }
  }

  const dates = dateColumns.map((d) => d.date);
  const workers: WorkerScheduleRow[] = [];
  const sectorSet = new Set<string>();
  const roleSet = new Set<string>();

  for (let lineIdx = 1; lineIdx < rawLines.length; lineIdx++) {
    const line = rawLines[lineIdx];
    const cells = splitSemicolonLine(line);

    const matricula = (cells[0] ?? '').trim();
    const nome = (cells[1] ?? '').trim();

    // Skip trailing blank rows exported by Excel (`;;;;;...`)
    if (!matricula && !nome) {
      continue;
    }

    const turno = (cells[col.turno] ?? '').trim();
    const funcao = (cells[col.funcao] ?? '').trim().toUpperCase();
    const escala = normalizeShiftCellValue(cells[col.escala] ?? '');
    const entrada = normalizeShiftCellValue(cells[col.entrada] ?? '');
    const inicioIntervalo = normalizeShiftCellValue(cells[col.inicio] ?? '');
    const tempoIntervalo = normalizeShiftCellValue(cells[col.tempo] ?? '');
    const retornoIntervalo = normalizeShiftCellValue(cells[col.retorno] ?? '');
    const saida = normalizeShiftCellValue(cells[col.saida] ?? '');

    const days: Record<string, string> = {};
    for (const { index, date } of dateColumns) {
      days[date] = normalizeShiftCellValue(cells[index] ?? '');
    }

    if (turno) sectorSet.add(turno);
    if (funcao) roleSet.add(funcao);

    workers.push({
      matricula,
      nome,
      turno,
      funcao,
      escala,
      entrada,
      inicioIntervalo,
      tempoIntervalo,
      retornoIntervalo,
      saida,
      days,
    });
  }

  return {
    dates,
    workers,
    sectors: Array.from(sectorSet).sort((a, b) => a.localeCompare(b, 'pt-BR')),
    roles: Array.from(roleSet).sort((a, b) => a.localeCompare(b, 'pt-BR')),
  };
}

/**
 * Serializes a ScheduleDataset to the semicolon-delimited CSV, always in the NEW format (UTF-8, CRLF).
 */
export function serializeEscalaCsv(dataset: ScheduleDataset): string {
  const headerRow = [...FIXED_CSV_HEADERS, ...dataset.dates].join(';');
  const rows: string[] = [headerRow];

  for (const w of dataset.workers) {
    if (!w.matricula.trim() && !w.nome.trim()) continue;

    const fixedCols = [
      sanitizeCsvField(w.matricula),
      sanitizeCsvField(w.nome),
      sanitizeCsvField(w.turno),
      sanitizeCsvField(w.funcao),
      sanitizeCsvField(normalizeShiftCellValue(w.escala)),
      sanitizeCsvField(normalizeShiftCellValue(w.entrada)),
      sanitizeCsvField(normalizeShiftCellValue(w.inicioIntervalo)),
      sanitizeCsvField(normalizeShiftCellValue(w.tempoIntervalo)),
      sanitizeCsvField(normalizeShiftCellValue(w.retornoIntervalo)),
      sanitizeCsvField(normalizeShiftCellValue(w.saida)),
    ];

    const dateCols = dataset.dates.map((date) =>
      sanitizeCsvField(normalizeShiftCellValue(w.days[date] ?? ''))
    );

    rows.push([...fixedCols, ...dateCols].join(';'));
  }

  return rows.join('\r\n') + '\r\n';
}

function splitSemicolonLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ';' && !inQuotes) {
      result.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current);
  return result;
}

function sanitizeCsvField(value: string): string {
  const cleaned = (value ?? '').replace(/[\r\n]+/g, ' ').trim();
  if (cleaned.includes(';') || cleaned.includes('"')) {
    return `"${cleaned.replace(/"/g, '""')}"`;
  }
  return cleaned;
}

