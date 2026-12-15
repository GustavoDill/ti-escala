// Junta o escala.csv antigo (formato legado) com o novo, gerando um único CSV no formato novo.
// Regras: datas em comum -> vale o arquivo NOVO; datas só no antigo são mantidas; metadados
// do colaborador (nome, turno, função, horários) vêm do arquivo NOVO.
//
// Uso:
//   npx tsx scripts/merge-escala.ts <antigo.csv> <novo.csv> <saida.csv> [--force]
import fs from 'node:fs';
import { parseEscalaCsv, serializeEscalaCsv } from '../src/server/csv.ts';
import { mergeDatasets } from '../src/server/merge.ts';

const args = process.argv.slice(2);
const force = args.includes('--force');
const [oldPath, newPath, outPath] = args.filter((a) => !a.startsWith('--'));

if (!oldPath || !newPath || !outPath) {
  console.error('Uso: npx tsx scripts/merge-escala.ts <antigo.csv> <novo.csv> <saida.csv> [--force]');
  process.exit(1);
}
if (fs.existsSync(outPath) && !force) {
  console.error(`Abortado: "${outPath}" já existe. Use --force para sobrescrever.`);
  process.exit(1);
}

const oldData = parseEscalaCsv(fs.readFileSync(oldPath));
const newData = parseEscalaCsv(fs.readFileSync(newPath));
const { dataset, report } = mergeDatasets(oldData, newData);

const csv = serializeEscalaCsv(dataset);
if (csv.includes('\uFFFD')) {
  console.error('Abortado: o resultado contém caracteres corrompidos (U+FFFD).');
  process.exit(1);
}
fs.writeFileSync(outPath, csv, 'utf8');

const list = (m: string[]) => (m.length ? ` (${m.join(', ')})` : '');
console.log(`Arquivo gerado: ${outPath}`);
console.log(`Colaboradores: ${report.workersTotal} total`);
console.log(`  só no antigo: ${report.workersOnlyInOld.length}${list(report.workersOnlyInOld)}`);
console.log(`  só no novo: ${report.workersOnlyInNew.length}${list(report.workersOnlyInNew)}`);
console.log(
  `Datas: ${report.datesOldOnly} só no antigo, ${report.datesOverlap} em comum, ${report.datesNewOnly} só no novo, ${report.datesTotal} total`
);
console.log(`Células em comum sobrescritas pelo novo: ${report.overlapCellsOverwritten}`);
console.log(`Colaboradores com metadados alterados: ${report.metadataChanges}`);
