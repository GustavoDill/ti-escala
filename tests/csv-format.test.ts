import assert from 'node:assert/strict';
import test from 'node:test';
import { parseEscalaCsv, serializeEscalaCsv } from '../src/server/csv.ts';

// Synthetic data only (fake names / matrículas).
const LEGACY = [
  'MATRICULA;Nome;SETOR;FUNÇÃO;SABADO;DOMINGO;ESCALA;ENTR;INI INTER;RET INTER;ESCALA; SAI;TOTAL INTERVALO;TOTAL LOGADO;01/01/2030;02/01/2030',
  '1001;Fulano de Teste;MADRUGADA;n1;S;N;08:48;22:00;02:00;03:12;07:20;06:00;01:12;08:00;08:48;FOLGA',
  ';;;;;;;;;;;;;;;',
].join('\r\n');

const NEW_HEADER =
  'MATRÍCULA;NOME;TURNO;FUNÇÃO;ESCALA;HOR.ENTRADA;INIC.INTERVALO;TEMPO INTERV.;RETOR.INTEVALO;SÁIDA';

function newCsvLatin1(): Buffer {
  const lines = [
    `${NEW_HEADER};01/02/2030;02/02/2030;`,
    '2002;Ciclana Exemplo;NEGÓCIOS NOITE;N2;8:48;8:00;11:00;1:12;12:12;18:00;8:48;FÉRIAS;',
    ';;;;;;;;;;;;',
    ';;;;;;;;;;;;',
  ];
  return Buffer.from(lines.join('\r\n') + '\r\n', 'latin1');
}

test('legacy header: maps SETOR->turno, TOTAL INTERVALO->tempoIntervalo, weekday ESCALA->escala', () => {
  const ds = parseEscalaCsv(LEGACY);
  assert.equal(ds.workers.length, 1);
  assert.deepEqual(ds.dates, ['01/01/2030', '02/01/2030']);
  const w = ds.workers[0];
  assert.equal(w.turno, 'MADRUGADA');
  assert.equal(w.funcao, 'N1');
  assert.equal(w.escala, '08:48');
  assert.equal(w.entrada, '22:00');
  assert.equal(w.inicioIntervalo, '02:00');
  assert.equal(w.retornoIntervalo, '03:12');
  assert.equal(w.saida, '06:00');
  assert.equal(w.tempoIntervalo, '01:12');
  assert.deepEqual(Object.keys(w).sort(), [
    'days', 'entrada', 'escala', 'funcao', 'inicioIntervalo', 'matricula', 'nome',
    'retornoIntervalo', 'saida', 'tempoIntervalo', 'turno',
  ]);
});

test('new header from Windows-1252 bytes: accents intact, unpadded times, trailing blank rows ignored', () => {
  const ds = parseEscalaCsv(newCsvLatin1());
  assert.equal(ds.workers.length, 1);
  assert.deepEqual(ds.dates, ['01/02/2030', '02/02/2030']);
  const w = ds.workers[0];
  assert.equal(w.turno, 'NEGÓCIOS NOITE');
  assert.equal(w.escala, '08:48');
  assert.equal(w.entrada, '08:00');
  assert.equal(w.inicioIntervalo, '11:00');
  assert.equal(w.tempoIntervalo, '01:12');
  assert.equal(w.retornoIntervalo, '12:12');
  assert.equal(w.saida, '18:00');
  assert.equal(w.days['01/02/2030'], '08:48');
  assert.equal(w.days['02/02/2030'], 'FÉRIAS');
});

test('header detection is case/accent tolerant', () => {
  const csv = 'matricula;nome;turno;funcao;escala;a;b;c;d;e;01/01/2030\r\n3003;X;T;N1;8:48;;;;;;FOLGA\r\n';
  const ds = parseEscalaCsv(csv);
  assert.equal(ds.workers[0].days['01/01/2030'], 'FOLGA');
});

test('unknown header throws a clear Portuguese error', () => {
  assert.throws(() => parseEscalaCsv('FOO;BAR;BAZ\r\n1;2;3\r\n'), /Cabeçalho inválido/);
  assert.throws(
    () => parseEscalaCsv('MATRÍCULA;NOME;XYZ;FUNÇÃO;ESCALA;A;B;C;D;E;01/01/2030\r\n'),
    /formato não reconhecido/
  );
  assert.throws(() => parseEscalaCsv('MATRÍCULA;NOME;TURNO;FUNÇÃO\r\n'), /colunas fixas/);
});

test('serialize always writes the new header (UTF-8, CRLF) and round-trips', () => {
  const ds = parseEscalaCsv(newCsvLatin1());
  const out = serializeEscalaCsv(ds);
  assert.ok(out.startsWith(`${NEW_HEADER};01/02/2030;02/02/2030\r\n`));
  assert.ok(out.endsWith('\r\n'));
  assert.ok(out.includes('2002;Ciclana Exemplo;NEGÓCIOS NOITE;N2;08:48;08:00;11:00;01:12;12:12;18:00;08:48;FÉRIAS'));
  assert.deepEqual(parseEscalaCsv(out), ds);

  // legacy input is also written back in the new format
  const fromLegacy = serializeEscalaCsv(parseEscalaCsv(LEGACY));
  assert.ok(fromLegacy.startsWith(NEW_HEADER));
  assert.ok(!/SABADO|SETOR/.test(fromLegacy));
});
