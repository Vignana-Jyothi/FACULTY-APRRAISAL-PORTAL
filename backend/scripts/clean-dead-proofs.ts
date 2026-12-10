/**
 * Clear dead proof pointers from stored appraisals.
 *
 * A "dead" pointer is a category row's proof URL of the form
 * "/uploads/file/<name>" whose file no longer exists (no UploadedFile row, or
 * the row exists but the file is missing on disk). Opening such a proof 404s
 * ("please upload again"). This nulls those pointers so the field shows an empty
 * "Upload proof" slot instead of a broken link.
 *
 * Pasted links (Google Drive etc.) are never touched. A live proof (row + file
 * present) is never touched.
 *
 * DEFAULTS TO A DRY RUN. The real cleanup needs the target database named, so a
 * command copy-pasted from notes cannot land on the wrong database:
 *
 *   npx tsx scripts/clean-dead-proofs.ts                    # dry run (reports only)
 *   npx tsx scripts/clean-dead-proofs.ts --confirm=<dbname> # actually clear
 *
 * Read-time and save-time self-heal (appraisalController) already keep new dead
 * pointers from surfacing; this is the one-time sweep for pointers that went
 * dead before that shipped.
 */
import 'dotenv/config';
import prisma from '../src/utils/prismaClient';
import { proofFilename, aliveFilenames } from '../src/utils/proofPointers';

// Proof-bearing models and their URL fields. Each `d` references a real Prisma
// delegate, so a wrong name fails the build. Mirror of PROOF_SOURCES.
const TARGETS: { name: string; d: any; fields: string[] }[] = [
  { name: 'cat1EContent', d: prisma.cat1EContent, fields: ['evidenceFile'] },
  { name: 'cat1ICT', d: prisma.cat1ICT, fields: ['evidenceFile'] },
  { name: 'cat2Journal', d: prisma.cat2Journal, fields: ['proofFile', 'indexProofFile'] },
  { name: 'cat2Conference', d: prisma.cat2Conference, fields: ['proofFile'] },
  { name: 'cat2ConfBookChapter', d: prisma.cat2ConfBookChapter, fields: ['proofFile'] },
  { name: 'cat2BookChapter', d: prisma.cat2BookChapter, fields: ['proofFile'] },
  { name: 'cat2Book', d: prisma.cat2Book, fields: ['proofFile'] },
  { name: 'cat2Patent', d: prisma.cat2Patent, fields: ['proofFile'] },
  { name: 'cat2Project', d: prisma.cat2Project, fields: ['proofFile'] },
  { name: 'cat2Consultancy', d: prisma.cat2Consultancy, fields: ['proofFile'] },
  { name: 'cat2Guidance', d: prisma.cat2Guidance, fields: ['proofFile'] },
  { name: 'cat2ResearchGroup', d: prisma.cat2ResearchGroup, fields: ['proofFile'] },
  { name: 'cat3AdvQual', d: prisma.cat3AdvQual, fields: ['proofFile'] },
  { name: 'cat3OrganisedProgram', d: prisma.cat3OrganisedProgram, fields: ['proofFile'] },
  { name: 'cat3ConferenceAttended', d: prisma.cat3ConferenceAttended, fields: ['proofFile'] },
  { name: 'cat3ResourcePerson', d: prisma.cat3ResourcePerson, fields: ['proofFile'] },
  { name: 'cat3Editorial', d: prisma.cat3Editorial, fields: ['proofFile'] },
  { name: 'cat3Training', d: prisma.cat3Training, fields: ['proofFile'] },
  { name: 'cat3IntlTravel', d: prisma.cat3IntlTravel, fields: ['proofFile'] },
  { name: 'cat5Award', d: prisma.cat5Award, fields: ['proofFile'] },
];

function targetDbName(): string {
  const url = process.env.DATABASE_URL ?? '';
  return url.split('/').pop()?.split('?')[0] ?? '';
}

type Hit = { model: string; field: string; id: string; filename: string };

async function main() {
  const confirmArg = process.argv.find((a) => a.startsWith('--confirm='));
  const confirmName = confirmArg ? confirmArg.split('=')[1] : null;
  const db = targetDbName();

  // Pass 1: gather every internal proof pointer across all models/fields.
  const found: { model: string; field: string; id: string; filename: string }[] = [];
  const names = new Set<string>();
  for (const t of TARGETS) {
    for (const field of t.fields) {
      const rows: any[] = await t.d.findMany({
        where: { [field]: { contains: '/uploads/file/' } },
        select: { id: true, [field]: true },
      });
      for (const r of rows) {
        const filename = proofFilename(r[field]);
        if (!filename) continue;
        found.push({ model: t.name, field, id: r.id, filename });
        names.add(filename);
      }
    }
  }

  // Which of those files are still alive (row + file on disk).
  const alive = await aliveFilenames(names);
  const dead: Hit[] = found.filter((f) => !alive.has(f.filename));

  console.log(`\nDatabase: "${db}"`);
  console.log(`Internal proof pointers scanned: ${found.length}`);
  console.log(`Distinct files referenced:        ${names.size}`);
  console.log(`Alive (row + file present):       ${alive.size}`);
  console.log(`DEAD pointers to clear:           ${dead.length}\n`);

  if (dead.length) {
    const byModel = new Map<string, number>();
    for (const d of dead) byModel.set(`${d.model}.${d.field}`, (byModel.get(`${d.model}.${d.field}`) ?? 0) + 1);
    for (const [k, n] of [...byModel.entries()].sort()) console.log(`  ${k}: ${n}`);
    console.log('\n  sample files:');
    for (const d of dead.slice(0, 10)) console.log(`    ${d.filename}`);
    console.log('');
  }

  if (!confirmName) {
    console.log('DRY RUN — nothing changed. Re-run with --confirm=<dbname> to clear the dead pointers above.');
    return;
  }
  if (confirmName !== db) {
    console.error(`Refusing: --confirm="${confirmName}" does not match the connected database "${db}".`);
    process.exitCode = 1;
    return;
  }
  if (dead.length === 0) {
    console.log('Nothing to clear.');
    return;
  }

  // Apply: null each dead pointer by row id. Delegates keyed by model name.
  const delegateFor = new Map(TARGETS.map((t) => [t.name, t.d]));
  let cleared = 0;
  for (const h of dead) {
    await delegateFor.get(h.model)!.update({ where: { id: h.id }, data: { [h.field]: null } });
    cleared++;
  }
  console.log(`Cleared ${cleared} dead proof pointer(s) in "${db}".`);
}

main()
  .catch((e) => { console.error(e); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
