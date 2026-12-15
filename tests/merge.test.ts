import assert from 'node:assert/strict';
import test from 'node:test';
import { parseEscalaCsv } from '../src/server/csv.ts';
import { mergeDatasets } from '../src/server/merge.ts';

// Synthetic data only.
const OLD = parseEscalaCsv(
  [
    'MATRICULA;Nome;SETOR;FUNÇÃO;SABADO;DOMINGO;ESCALA;ENTR;INI INTER;RET INTER;ESCALA; SAI;TOTAL INTERVALO;TOTAL LOGADO;30/01/2030;31/01/2030;01/02/2030',
    '1;Nome Velho;MADRUGADA;N3;S;S;08:48;08:00;12:00;13:12;08:48;18:00;01:12;10:00;07:00;08:48;08:48',
    '2;Somente Antigo;TI MANHÃ;N1;S;S;08:48;08:00;12:00;13:12;08:48;18:00;01:12;10:00;08:48;08:48;FOLGA',
  ].join('\r\n')
);

const NEW = parseEscalaCsv(
  [
    'MATRÍCULA;NOME;TURNO;FUNÇÃO;ESCALA;HOR.ENTRADA;INIC.INTERVALO;TEMPO INTERV.;RETOR.INTEVALO;SÁIDA;01/02/2030;02/02/2030;03/02/2030',
    '1;Nome Novo;TI MADRUGADA;N3;8:48;9:00;12:00;1:12;13:12;18:00;FOLGA;8:48;FÉRIAS',
    '3;Somente Novo;COMERCIAL;N2;8:48;8:00;12:00;1:12;13:12;18:00;8:48;8:48;8:48',
  ].join('\r\n')
);

test('merge: dates sorted, old-only kept, overlap new wins, new-only added', () => {
  const { dataset, report } = mergeDatasets(OLD, NEW);
  assert.deepEqual(dataset.dates, ['30/01/2030', '31/01/2030', '01/02/2030', '02/02/2030', '03/02/2030']);
  const w1 = dataset.workers.find((w) => w.matricula === '1')!;
  assert.equal(w1.days['30/01/2030'], '07:00'); // old-only date kept
  assert.equal(w1.days['31/01/2030'], '08:48');
  assert.equal(w1.days['01/02/2030'], 'FOLGA'); // overlap: new wins over old 08:48
  assert.equal(w1.days['03/02/2030'], 'FÉRIAS'); // new-only
  assert.equal(report.datesOldOnly, 2);
  assert.equal(report.datesOverlap, 1);
  assert.equal(report.datesNewOnly, 2);
  assert.equal(report.datesTotal, 5);
  assert.equal(report.overlapCellsOverwritten, 1);
});

test('merge: metadata from the new file', () => {
  const { dataset, report } = mergeDatasets(OLD, NEW);
  const w1 = dataset.workers.find((w) => w.matricula === '1')!;
  assert.equal(w1.nome, 'Nome Novo');
  assert.equal(w1.turno, 'TI MADRUGADA');
  assert.equal(w1.entrada, '09:00');
  assert.equal(report.metadataChanges, 1);
  assert.ok(dataset.sectors.includes('COMERCIAL'));
});

test('merge: workers present in only one file are kept and reported', () => {
  const { dataset, report } = mergeDatasets(OLD, NEW);
  assert.equal(report.workersTotal, 3);
  assert.deepEqual(report.workersOnlyInOld, ['2']);
  assert.deepEqual(report.workersOnlyInNew, ['3']);
  const only2 = dataset.workers.find((w) => w.matricula === '2')!;
  assert.equal(only2.days['01/02/2030'], 'FOLGA'); // old data kept (no new data for this worker)
  assert.equal(only2.days['02/02/2030'], ''); // no data in either file
  const only3 = dataset.workers.find((w) => w.matricula === '3')!;
  assert.equal(only3.days['30/01/2030'], ''); // old-only date, worker only in new
  assert.equal(only3.days['02/02/2030'], '08:48');
});
