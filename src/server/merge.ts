import { brDateSortKey, normalizeShiftCellValue } from './csv.ts';
import type { ScheduleDataset, WorkerMetadata, WorkerScheduleRow } from './types.ts';

export interface MergeReport {
  workersTotal: number;
  workersOnlyInOld: string[];
  workersOnlyInNew: string[];
  datesOldOnly: number;
  datesOverlap: number;
  datesNewOnly: number;
  datesTotal: number;
  overlapCellsOverwritten: number;
  metadataChanges: number;
}

const METADATA_KEYS: (keyof WorkerMetadata)[] = [
  'nome',
  'turno',
  'funcao',
  'escala',
  'entrada',
  'inicioIntervalo',
  'tempoIntervalo',
  'retornoIntervalo',
  'saida',
];

function dayValue(w: WorkerScheduleRow | undefined, date: string): string {
  return normalizeShiftCellValue(w?.days[date] ?? '');
}

/**
 * Merges the old dataset with the new one.
 * - Overlapping dates: the NEW file wins. Old-only dates keep their old values.
 * - Worker metadata comes from the NEW file; workers present in only one file are kept.
 * - Dates are sorted chronologically.
 */
export function mergeDatasets(
  oldData: ScheduleDataset,
  newData: ScheduleDataset
): { dataset: ScheduleDataset; report: MergeReport } {
  const oldByMat = new Map(oldData.workers.map((w) => [w.matricula, w]));
  const newByMat = new Map(newData.workers.map((w) => [w.matricula, w]));
  const oldDates = new Set(oldData.dates);
  const newDates = new Set(newData.dates);

  const allDates = Array.from(new Set([...oldData.dates, ...newData.dates])).sort((a, b) =>
    brDateSortKey(a).localeCompare(brDateSortKey(b))
  );
  const overlap = allDates.filter((d) => oldDates.has(d) && newDates.has(d));

  // Worker order: new file order first, then workers only in the old file
  const matriculas = [
    ...newData.workers.map((w) => w.matricula),
    ...oldData.workers.map((w) => w.matricula).filter((m) => !newByMat.has(m)),
  ];

  let overwritten = 0;
  let metadataChanges = 0;
  const workers: WorkerScheduleRow[] = [];

  for (const mat of matriculas) {
    const o = oldByMat.get(mat);
    const n = newByMat.get(mat);
    const base = n ?? o!;
    if (o && n && METADATA_KEYS.some((k) => normalizeShiftCellValue(o[k]) !== normalizeShiftCellValue(n[k]))) {
      metadataChanges++;
    }

    const days: Record<string, string> = {};
    for (const date of allDates) {
      const inNew = newDates.has(date);
      const inOld = oldDates.has(date);
      // New file wins on overlap; a worker missing from one file falls back to the other file's data.
      if (inNew && n) days[date] = dayValue(n, date);
      else if (inOld && o) days[date] = dayValue(o, date);
      else days[date] = '';
      if (inOld && inNew && o && n && dayValue(o, date) !== dayValue(n, date)) overwritten++;
    }

    workers.push({
      matricula: base.matricula,
      nome: base.nome,
      turno: base.turno,
      funcao: base.funcao,
      escala: base.escala,
      entrada: base.entrada,
      inicioIntervalo: base.inicioIntervalo,
      tempoIntervalo: base.tempoIntervalo,
      retornoIntervalo: base.retornoIntervalo,
      saida: base.saida,
      days,
    });
  }

  const sectors = Array.from(new Set(workers.map((w) => w.turno).filter(Boolean))).sort((a, b) =>
    a.localeCompare(b, 'pt-BR')
  );
  const roles = Array.from(new Set(workers.map((w) => w.funcao).filter(Boolean))).sort((a, b) =>
    a.localeCompare(b, 'pt-BR')
  );

  return {
    dataset: { dates: allDates, workers, sectors, roles },
    report: {
      workersTotal: workers.length,
      workersOnlyInOld: matriculas.filter((m) => oldByMat.has(m) && !newByMat.has(m)),
      workersOnlyInNew: matriculas.filter((m) => newByMat.has(m) && !oldByMat.has(m)),
      datesOldOnly: allDates.filter((d) => oldDates.has(d) && !newDates.has(d)).length,
      datesOverlap: overlap.length,
      datesNewOnly: allDates.filter((d) => newDates.has(d) && !oldDates.has(d)).length,
      datesTotal: allDates.length,
      overlapCellsOverwritten: overwritten,
      metadataChanges,
    },
  };
}
