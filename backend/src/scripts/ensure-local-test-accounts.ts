import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { RoleType, PublicationStatus, PublicationIndex, PatentStatus } from '@prisma/client';
import prisma from '../utils/prismaClient';
import { DEPARTMENT_SCOPED } from '../utils/roles';
import { sectionsForGroups } from '../utils/proofTypes';

/**
 * Permanent LOCAL test accounts for exercising the reviewer-assignment flow by
 * hand (owner, 2026-12-04). Idempotent — safe to re-run; it upserts and never
 * duplicates. It refuses to run against anything but a localhost database, so it
 * can never create these on prod.
 *
 * Creates (all password `Test@123`, e-mail @fixture.invalid so the live mail
 * worker skips them):
 *   TESTHOD   — HOD of the test department
 *   TESTFAC1  — faculty, with a draft holding a journal + a patent proof
 *   TESTFAC2  — faculty, same
 *   TESTREV1  — reviewer (+faculty), holding the Publications and Patents groups,
 *               so those two faculty's journal/patent proofs land in their queue.
 */

const PW = 'Test@123';
const GROUPS = ['PUBLICATIONS', 'PATENTS'];

async function ensureUser(code: string, name: string, roles: RoleType[], deptId: string) {
  const passwordHash = await bcrypt.hash(PW, 10);
  const user = await prisma.user.upsert({
    where: { employeeCode: code },
    update: { name, departmentId: deptId, isActive: true },
    create: {
      employeeCode: code,
      name,
      email: `${code.toLowerCase()}@fixture.invalid`,
      passwordHash,
      departmentId: deptId,
      designation: 'Assistant Professor',
      dateOfJoining: new Date('2018-07-01'),
    },
  });
  for (const role of roles) {
    const deptScoped = DEPARTMENT_SCOPED.includes(role);
    const existing = await prisma.userRole.findFirst({ where: { userId: user.id, role } });
    if (!existing) {
      await prisma.userRole.create({
        data: { userId: user.id, role, departmentId: deptScoped ? deptId : null, assignedBy: user.id, isActive: true },
      });
    } else if (!existing.isActive) {
      await prisma.userRole.update({ where: { id: existing.id }, data: { isActive: true } });
    }
  }
  return user;
}

async function ensureSubmissionWithProofs(userId: string, name: string, academicYearId: string) {
  const existing = await prisma.appraisalSubmission.findFirst({ where: { userId, academicYearId } });
  if (existing) return existing.id;
  const sub = await prisma.appraisalSubmission.create({
    data: { userId, academicYearId, submissionNumber: 1 },
  });
  await prisma.cat2Journal.create({
    data: {
      submissionId: sub.id,
      title: `${name} — Sample Indexed Journal`,
      journalName: 'IEEE Access',
      authors: name,
      authorPosition: '1st',
      status: PublicationStatus.INDEXED,
      indexed: PublicationIndex.SCOPUS,
      proofFile: '/uploads/file/sample-journal.pdf',
      indexProofFile: '/uploads/file/sample-index.pdf',
    },
  });
  await prisma.cat2Patent.create({
    data: {
      submissionId: sub.id,
      title: `${name} — Sample Patent`,
      country: 'India',
      inventors: name,
      status: PatentStatus.FILED,
      proofFile: '/uploads/file/sample-patent.pdf',
    },
  });
  return sub.id;
}

async function main() {
  const url = process.env.DATABASE_URL ?? '';
  if (!/@localhost[:/]|@127\.0\.0\.1[:/]|@\[::1\]/.test(url)) {
    throw new Error(`Refusing to run: DATABASE_URL is not a localhost database (${url.replace(/:[^:@/]+@/, ':****@')})`);
  }

  // Use the active department (CSE); create one only if the local DB has none.
  let dept = await prisma.department.findFirst({ where: { isActive: true }, orderBy: { createdAt: 'asc' } });
  if (!dept) dept = await prisma.department.create({ data: { name: 'Computer Science & Engineering', code: 'CSE', isActive: true } });

  const hod = await ensureUser('TESTHOD', 'Test HOD', [RoleType.HOD], dept.id);
  const fac1 = await ensureUser('TESTFAC1', 'Test Faculty One', [RoleType.FACULTY], dept.id);
  const fac2 = await ensureUser('TESTFAC2', 'Test Faculty Two', [RoleType.FACULTY], dept.id);
  const rev = await ensureUser('TESTREV1', 'Test Reviewer One', [RoleType.REVIEWER, RoleType.FACULTY], dept.id);

  const year = await prisma.academicYear.findFirst({ where: { submissionOpen: true }, orderBy: { startDate: 'desc' } });
  if (year) {
    await ensureSubmissionWithProofs(fac1.id, fac1.name, year.id);
    await ensureSubmissionWithProofs(fac2.id, fac2.name, year.id);
    // Hand the Publications + Patents groups to the reviewer.
    for (const section of sectionsForGroups(GROUPS)) {
      await prisma.proofSectionAssignment.upsert({
        where: { departmentId_academicYearId_section_reviewerId: { departmentId: dept.id, academicYearId: year.id, section, reviewerId: rev.id } },
        create: { departmentId: dept.id, academicYearId: year.id, section, reviewerId: rev.id, assignedBy: hod.id },
        update: { assignedBy: hod.id },
      });
    }
  }

  console.log('\nPermanent local test accounts (password Test@123):');
  console.table([
    { code: 'TESTHOD', name: hod.name, role: 'HOD', dept: dept.code },
    { code: 'TESTFAC1', name: fac1.name, role: 'FACULTY (journal+patent proofs)', dept: dept.code },
    { code: 'TESTFAC2', name: fac2.name, role: 'FACULTY (journal+patent proofs)', dept: dept.code },
    { code: 'TESTREV1', name: rev.name, role: `REVIEWER — holds ${GROUPS.join(' + ')}`, dept: dept.code },
  ]);
  console.log(year ? `Academic year: ${year.label}` : 'No open academic year — faculty submissions + assignments skipped.');
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
