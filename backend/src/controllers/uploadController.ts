import { Request, Response } from 'express';
import path from 'path';
import fs from 'fs';
import prisma from '../utils/prismaClient';
import { RoleType } from '@prisma/client';
import { PROOF_DIR as UPLOAD_ROOT } from '../utils/uploadPaths';
import { SEES_ALL, hasAnyRole } from '../utils/roles';
import { PROOF_INCLUDE } from '../services/proofService';

// Ceiling on how many files one account may hold, so an authenticated user
// cannot fill the disk by uploading indefinitely. Generous vs a real faculty's
// proof count (a few dozen), tight enough to bound abuse.
const MAX_FILES_PER_USER = 500;

// Verify a file's leading bytes match its declared MIME. Covers the four
// allowed types (see middleware/upload ALLOWED_MIME).
async function magicMatches(filePath: string, mime: string): Promise<boolean> {
  let fd: fs.promises.FileHandle | null = null;
  try {
    fd = await fs.promises.open(filePath, 'r');
    const buf = Buffer.alloc(12);
    const { bytesRead } = await fd.read(buf, 0, 12, 0);
    if (bytesRead < 4) return false;
    switch (mime) {
      case 'application/pdf':
        return buf.toString('latin1', 0, 4) === '%PDF';
      case 'image/png':
        return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
      case 'image/jpeg':
        return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
      case 'image/webp':
        return buf.toString('latin1', 0, 4) === 'RIFF' && bytesRead >= 12 && buf.toString('latin1', 8, 12) === 'WEBP';
      default:
        return false;
    }
  } catch {
    return false;
  } finally {
    await fd?.close().catch(() => {});
  }
}

export async function uploadProof(req: Request, res: Response) {
  const file = (req as any).file;
  if (!file) return res.status(400).json({ error: 'No file uploaded' });

  const owned = await prisma.uploadedFile.count({ where: { uploaderId: req.user!.id } });
  if (owned >= MAX_FILES_PER_USER) {
    await fs.promises.unlink(path.join(UPLOAD_ROOT, file.filename)).catch(() => {});
    return res.status(400).json({ error: 'Upload limit reached — delete old files before adding more.' });
  }

  // The multer fileFilter trusts the client-declared MIME. Verify the bytes on
  // disk actually match, so a script renamed with Content-Type: application/pdf
  // cannot be stored (defence in depth alongside nosniff on serve).
  if (!(await magicMatches(path.join(UPLOAD_ROOT, file.filename), file.mimetype))) {
    await fs.promises.unlink(path.join(UPLOAD_ROOT, file.filename)).catch(() => {});
    return res.status(400).json({ error: 'File content does not match its type (PDF/PNG/JPEG/WEBP only).' });
  }

  // Record ownership so downloads can be authorized.
  await prisma.uploadedFile.create({
    data: {
      filename: file.filename,
      originalName: file.originalname,
      mimeType: file.mimetype,
      size: file.size,
      uploaderId: req.user!.id,
    },
  });

  const url = `/uploads/file/${file.filename}`;
  return res.status(201).json({
    url,
    originalName: file.originalname,
    size: file.size,
    mimeType: file.mimetype,
  });
}

// True if `user` may access a file uploaded by `uploaderId` (in `uploaderDept`).
export function canAccess(
  user: NonNullable<Request['user']>,
  uploaderId: string,
  uploaderDept: string | null,
): boolean {
  if (user.id === uploaderId) return true;
  // A proof file is appraisal content: institute-wide sight of it belongs to
  // the principal, not to the maintenance account (2026-09-18 role rework).
  if (hasAnyRole(user, SEES_ALL)) return true;
  // HoD / Reviewer may view files of faculty in their own department(s).
  return user.roles.some(
    (r) =>
      (r.role === RoleType.HOD || r.role === RoleType.REVIEWER) &&
      r.departmentId != null &&
      r.departmentId === uploaderDept,
  );
}

// Authenticated, ownership-checked file stream. Replaces unguarded static serving.
export async function serveProof(req: Request, res: Response) {
  const filename = path.basename(req.params.filename); // strip any path components
  const record = await prisma.uploadedFile.findUnique({
    where: { filename },
    include: { uploader: { select: { departmentId: true } } },
  });
  if (!record) return res.status(404).json({ error: 'File not found' });

  if (!canAccess(req.user!, record.uploaderId, record.uploader.departmentId)) {
    return res.status(403).json({ error: 'Forbidden' });
  }

  const target = path.join(UPLOAD_ROOT, filename);
  if (!target.startsWith(UPLOAD_ROOT + path.sep)) {
    return res.status(400).json({ error: 'Invalid path' });
  }
  if (!fs.existsSync(target)) return res.status(404).json({ error: 'File missing' });

  res.setHeader('Content-Type', record.mimeType);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Disposition', `inline; filename="${record.originalName.replace(/["\r\n]/g, '')}"`);
  return res.sendFile(target);
}

// True when a saved record still points at `filename`. Filenames start with a
// UUID, so a substring match cannot hit an unrelated value.
export async function isFileReferenced(filename: string, uploaderId: string): Promise<boolean> {
  // Review-side copies of proof URLs, on anyone's submission.
  const urlMatch = { url: { endsWith: `/${filename}` } };
  if (await prisma.proofVerification.findFirst({ where: urlMatch, select: { id: true } })) return true;
  if (await prisma.proofAssignment.findFirst({ where: urlMatch, select: { id: true } })) return true;

  // Every category row of the uploader's own submissions, drafts included —
  // a draft is never synced into ProofVerification, and PROOF_INCLUDE also
  // covers categories that no longer carry a proof but may hold an old one.
  const subs = await prisma.appraisalSubmission.findMany({ where: { userId: uploaderId }, include: PROOF_INCLUDE });
  if (JSON.stringify(subs).includes(filename)) return true;

  // Department events, which use the same upload route: the single-file
  // fields, the photo list, and photos inside the day-wise reports (JSON).
  const events = await prisma.$queryRaw<unknown[]>`
    SELECT 1 FROM "DeptEvent"
    WHERE strpos(concat_ws(' ', "brochureUrl", "posterUrl", "collabDocUrl", "sponsorLetterUrl",
                           "scheduleFileUrl", array_to_string("photoUrls", ' '), "dayWiseReports"::text),
                 ${filename}) > 0
    LIMIT 1`;
  return events.length > 0;
}

export async function deleteProof(req: Request, res: Response) {
  const { url } = req.body as { url?: string };
  if (!url) return res.status(400).json({ error: 'Invalid file url' });

  const filename = path.basename(url);
  const record = await prisma.uploadedFile.findUnique({ where: { filename } });
  if (!record) return res.json({ message: 'Deleted' }); // already gone / unknown

  // Only the uploader or the principal may delete. A proof file is appraisal
  // content, so the maintenance admin lost this with the 2026-09-18 role
  // rework — orphaned files are cleaned up on disk, not through this route.
  if (record.uploaderId !== req.user!.id && !hasAnyRole(req.user!, SEES_ALL)) {
    return res.status(403).json({ error: 'Forbidden' });
  }

  // The form calls this the moment "Remove" is clicked, before the appraisal
  // or event is saved. If the person then leaves without saving (or the save
  // fails), the saved record still points at the file — deleting it here broke
  // that link for good (2026-12 "file missing" proofs). Keep any file a saved
  // record still uses; an unsaved upload that is removed is still cleaned up.
  if (await isFileReferenced(filename, record.uploaderId)) {
    return res.status(409).json({ error: 'This proof is still used by a saved appraisal or event, so it was kept.' });
  }

  const target = path.join(UPLOAD_ROOT, filename);
  if (target.startsWith(UPLOAD_ROOT + path.sep)) {
    await fs.promises.unlink(target).catch(() => {}); // best-effort
  }
  await prisma.uploadedFile.delete({ where: { filename } }).catch(() => {});
  return res.json({ message: 'Deleted' });
}
