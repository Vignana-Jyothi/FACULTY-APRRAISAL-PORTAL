import { Request, Response } from 'express';
import { z } from 'zod';
import * as XLSX from 'xlsx';
import prisma from '../utils/prismaClient';
import { DeptEventType, DeptEventScope, EventCollabType, EventSupportType, RoleType, Prisma } from '@prisma/client';
import { deptIdsFor, hasAnyRole } from '../utils/roles';
import { renderHtmlToPdf, renderEventsReportHtml, renderEventsSummaryHtml, type EventSummaryItem } from '../services/pdfService';
import fs from 'fs';
import path from 'path';
import { PROOF_DIR } from '../utils/uploadPaths';

/**
 * Who may see/touch which department's events.
 *   null  → every department (the EVENT_ADMIN institute-wide oversight role).
 *   [...] → a DEPT_ADMIN / HoD: confined to their own department(s).
 *           An empty array denies everything.
 */
export function eventScope(req: Request): string[] | null {
  if (hasAnyRole(req.user!, [RoleType.EVENT_ADMIN])) return null; // institute-wide events oversight
  return [...new Set(deptIdsFor(req.user!, [RoleType.DEPT_ADMIN, RoleType.HOD]))];
}

function inScope(scope: string[] | null, departmentId: string): boolean {
  return scope === null || scope.includes(departmentId);
}

// Single source of column key -> label, used by the list view and both reports.
export const EVENT_COLUMNS: Record<string, string> = {
  eventName: 'Event Name',
  type: 'Type',
  scope: 'Scope',
  startDate: 'Start Date',
  endDate: 'End Date',
  description: 'Description',
  coordinators: 'Coordinators',
  venue: 'Venue',
  targetAudienceType: 'Target Audience',
  resourcePersons: 'Resource Persons',
  audienceInternal: 'Participants (Internal)',
  audienceOutsiders: 'Participants (External)',
  studentGroup: 'Student Group',
  contactName: 'Contact Person',
  contactDesignation: 'Contact Designation',
  contactDetails: 'Contact Details',
  targetBatch: 'Target Batch',
  studentCount: 'Student Count',
  hasCollaboration: 'Collaboration',
  collabType: 'Collaboration Type',
  collaboratorName: 'Collaborator',
  audienceTotal: 'Participants (Total)',
  collabDepartment: 'Collaborator Dept/Unit',
  collabContactName: 'Collaborator Contact',
  collabContactDesignation: 'Collaborator Designation',
  collabNature: 'Nature of Collaboration',
  collabDetails: 'Collaboration Details',
  collabDocUrl: 'Collaboration Document',
  isSponsored: 'Sponsored',
  sponsorOrg: 'Sponsoring Organization',
  sponsorAmount: 'Sponsorship Amount (INR)',
  sponsorType: 'Type of Support',
  sponsorDetails: 'Sponsorship Details',
  sponsorLetterUrl: 'Sponsorship Letter',
  leadCoordinator: 'Lead Coordinator',
  brochureUrl: 'Brochure',
  posterUrl: 'Poster',
  outcomes: 'Outcomes',
};

type EventVariant = 'academic' | 'industry' | 'induction' | 'others';
function eventVariant(type: string): EventVariant {
  if (type === 'INDUSTRY_VISIT') return 'industry';
  if (type === 'INDUCTION_PROGRAM') return 'induction';
  if (type === 'OTHER' || type === 'PTM') return 'others';
  return 'academic';
}

// Null out fields that don't belong to the event's variant so stray values never persist.
// Skipped when `type` is absent (partial update that doesn't change the type).
function normalizeByVariant<T extends Record<string, any>>(data: T): T {
  if (!data.type) return data;
  const d: Record<string, any> = { ...data };
  const noCollab = () => {
    d.hasCollaboration = false;
    d.collabType = null;
    d.collaboratorName = null;
    d.sponsorship = null;
    noCollabDetail();
    noSponsor();
  };
  const noCollabDetail = () => {
    d.collabDepartment = null;
    d.collabContactName = null;
    d.collabContactDesignation = null;
    d.collabNature = null;
    d.collabDetails = null;
    d.collabDocUrl = null;
  };
  const noSponsor = () => {
    d.isSponsored = false;
    d.sponsorOrg = null;
    d.sponsorAmount = null;
    d.sponsorType = null;
    d.sponsorDetails = null;
    d.sponsorLetterUrl = null;
  };
  const noMedia = () => {
    d.brochureUrl = null;
    d.posterUrl = null;
    d.resourcePersons = [];
  };
  const noAudience = () => {
    d.audienceInternal = null;
    d.audienceOutsiders = null;
    d.targetAudienceType = null;
  };
  const noIndustry = () => {
    d.studentGroup = null;
    d.contactName = null;
    d.contactDesignation = null;
    d.contactDetails = null;
  };
  const noInduction = () => {
    d.targetBatch = null;
    d.studentCount = null;
    d.dayWiseReports = null;
  };
  if (!Array.isArray(d.coordinatorIds) || d.coordinatorIds.length === 0) d.leadCoordinatorId = null;
  switch (eventVariant(d.type)) {
    case 'industry':
      d.scope = null; d.endDate = null; noCollab(); noMedia(); noAudience(); d.scheduleFileUrl = null; noInduction();
      break;
    case 'induction':
      d.scope = null; noCollab(); noMedia(); noAudience(); noIndustry();
      break;
    case 'others':
      d.scope = null; d.endDate = null; noCollab(); noMedia(); d.scheduleFileUrl = null; noAudience(); noIndustry(); noInduction();
      break;
    case 'academic':
      noIndustry(); noInduction();
      if (d.scope === 'DEPARTMENTAL') d.audienceOutsiders = null;
      if (d.hasCollaboration === false) { d.collabType = null; d.collaboratorName = null; noCollabDetail(); }
      if (d.isSponsored === false) noSponsor();
      d.sponsorship = null;
      break;
  }
  return d as T;
}

// Prisma wants DbNull (not JS null) to clear a Json column.
const jsonDb = <T extends { dayWiseReports?: unknown }>(d: T) =>
  ({ ...d, dayWiseReports: d.dayWiseReports === null ? Prisma.DbNull : d.dayWiseReports } as Omit<T, 'dayWiseReports'> & { dayWiseReports?: Prisma.InputJsonValue | typeof Prisma.DbNull });

// Empty form strings mean "leave unset".
// '' or null/undefined from the form means "clear this field"; keep null so a
// PUT can actually blank a nullable column (undefined would be omitted).
const emptyToNull = (v: unknown) => (v === '' || v == null ? null : v);
const optStr = z.preprocess(emptyToNull, z.string().nullable().optional());
const optDate = z.preprocess(emptyToNull, z.coerce.date().nullable().optional());
const optInt = z.preprocess(
  (v) => (v === '' || v == null ? null : Number(v)),
  z.number().int().min(0).nullable().optional(),
);
const optEnum = <T extends Record<string, string>>(e: T) => z.preprocess(emptyToNull, z.nativeEnum(e).nullable().optional());

const MAX_PROGRAMME_DAYS = 30;

const baseSchema = z.object({
  departmentId: z.string().min(1),
  eventName: z.string().trim().min(1),
  type: z.nativeEnum(DeptEventType),
  typeOther: optStr,
  description: optStr,
  scope: optEnum(DeptEventScope),
  startDate: optDate,
  endDate: optDate,
  coordinators: z.array(z.string()).default([]),
  venue: optStr,
  audienceInternal: optInt,
  audienceOutsiders: optInt,
  coordinatorIds: z.array(z.string()).default([]),
  resourcePersons: z.array(z.string()).default([]),
  brochureUrl: optStr,
  posterUrl: optStr,
  targetAudienceType: optStr,
  studentGroup: optStr,
  contactName: optStr,
  contactDesignation: optStr,
  contactDetails: optStr,
  targetBatch: optStr,
  studentCount: optInt,
  hasCollaboration: z.boolean().default(false),
  collabType: optEnum(EventCollabType),
  collaboratorName: optStr,
  sponsorship: optStr,
  collabDepartment: optStr,
  collabContactName: optStr,
  collabContactDesignation: optStr,
  collabNature: optStr,
  collabDetails: optStr,
  collabDocUrl: optStr,
  isSponsored: z.boolean().default(false),
  sponsorOrg: optStr,
  sponsorAmount: z.preprocess(
    (v) => (v === '' || v == null ? null : Number(v)),
    z.number().finite().min(0, 'Sponsorship amount cannot be negative').nullable().optional(),
  ),
  sponsorType: optEnum(EventSupportType),
  sponsorDetails: optStr,
  sponsorLetterUrl: optStr,
  leadCoordinatorId: optStr,
  dayWiseReports: z.preprocess(
    (v) => (v == null || v === '' ? null : v),
    z.array(z.object({
      day: z.number().int().min(1),
      date: z.string().max(10).default(''),
      activities: z.string().default(''),
      sessionDetails: z.string().default(''),
      resourcePersons: z.array(z.string()).default([]),
      observations: z.string().default(''),
      photoUrls: z.array(z.string()).default([]),
    })).max(MAX_PROGRAMME_DAYS, `At most ${MAX_PROGRAMME_DAYS} day-wise reports`).nullable().optional(),
  ),
  scheduleFileUrl: optStr,
  photoUrls: z.array(z.string()).max(2, 'At most 2 photos allowed').default([]),
  outcomes: optStr,
});

// Update: every field optional; the department can't be moved.
const periodOk = (d: { startDate?: Date | null; endDate?: Date | null }) =>
  !d.startDate || !d.endDate || d.endDate >= d.startDate;
const periodRefine = { message: 'End date must be on or after the start date', path: ['endDate'] };

const typeOtherOk = (d: { type?: string; typeOther?: string | null }) =>
  d.type !== 'OTHER' || !!(d.typeOther && d.typeOther.trim().length > 0);
const typeOtherRefine = { message: 'Specify the event type', path: ['typeOther'] };

// Academic events must carry title, both dates and venue. On create a missing key
// fails; on a partial update only a key that is present-and-blank fails.
const academicRequired = (strict: boolean) => (d: Record<string, any>) => {
  if (!d.type || eventVariant(d.type) !== 'academic') return true;
  const blank = (k: string) => {
    if (d[k] === undefined) return strict;
    return d[k] === null || (typeof d[k] === 'string' && d[k].trim() === '');
  };
  return !['eventName', 'startDate', 'endDate', 'venue'].some(blank);
};
const academicRefine = { message: 'Event title, from date, to date and venue are required' };

const coordinatorsOk = (d: { coordinatorIds?: string[] }) => {
  const ids = (d.coordinatorIds ?? []).filter(Boolean);
  return new Set(ids).size === ids.length;
};
const coordinatorsRefine = { message: 'The same faculty member cannot be selected twice', path: ['coordinatorIds'] };
const leadOk = (d: { coordinatorIds?: string[]; leadCoordinatorId?: string | null }) =>
  !d.leadCoordinatorId || d.coordinatorIds === undefined || d.coordinatorIds.includes(d.leadCoordinatorId);
const leadRefine = { message: 'The lead coordinator must be one of the selected coordinators', path: ['leadCoordinatorId'] };

const inclusiveDays = (s: Date, e: Date) => Math.round((e.getTime() - s.getTime()) / 86400000) + 1;
const inductionOk = (d: { type?: string; startDate?: Date | null; endDate?: Date | null; dayWiseReports?: unknown[] | null }) => {
  if (!d.type || eventVariant(d.type) !== 'induction') return true;
  if (!d.startDate || !d.endDate || d.endDate < d.startDate) return true; // period refine reports this
  const days = inclusiveDays(d.startDate, d.endDate);
  if (days > MAX_PROGRAMME_DAYS) return false;
  return !d.dayWiseReports || d.dayWiseReports.length <= days;
};
const inductionRefine = { message: `Induction programme can span at most ${MAX_PROGRAMME_DAYS} days, with one report per day`, path: ['dayWiseReports'] };

const createSchema = baseSchema
  .refine(periodOk, periodRefine).refine(typeOtherOk, typeOtherRefine)
  .refine(academicRequired(true), academicRefine)
  .refine(coordinatorsOk, coordinatorsRefine).refine(leadOk, leadRefine).refine(inductionOk, inductionRefine);
const updateSchema = baseSchema.omit({ departmentId: true }).partial()
  .refine(periodOk, periodRefine).refine(typeOtherOk, typeOtherRefine)
  .refine(academicRequired(false), academicRefine)
  .refine(coordinatorsOk, coordinatorsRefine).refine(leadOk, leadRefine).refine(inductionOk, inductionRefine);

const EVENT_INCLUDE = {
  department: { select: { code: true, name: true } },
  createdBy: { select: { name: true } },
} satisfies Prisma.DeptEventInclude;

const EVENT_ORDER: Prisma.DeptEventOrderByWithRelationInput[] = [
  { startDate: { sort: 'desc', nulls: 'last' } },
  { createdAt: 'desc' },
];

function buildWhere(req: Request): Prisma.DeptEventWhereInput {
  const scope = eventScope(req);
  const { type, scope: evScope, dept, q, year } = req.query as Record<string, string | undefined>;
  const where: Prisma.DeptEventWhereInput = {};
  if (type && (Object.values(DeptEventType) as string[]).includes(type)) where.type = type as DeptEventType;
  if (evScope && (Object.values(DeptEventScope) as string[]).includes(evScope)) where.scope = evScope as DeptEventScope;
  if (q && q.trim()) where.eventName = { contains: q.trim(), mode: 'insensitive' };
  // Academic year "2025" = 1 Jun 2025 .. 31 May 2026, by the event's start date.
  if (year && /^\d{4}$/.test(year)) {
    const y = Number(year);
    where.startDate = { gte: new Date(Date.UTC(y, 5, 1)), lt: new Date(Date.UTC(y + 1, 5, 1)) };
  }
  // Explicit period (consolidated report) — by the event's start date. Overrides
  // the academic-year filter when both are present.
  const { from, to } = req.query as Record<string, string | undefined>;
  if (from || to) {
    const range: Prisma.DateTimeFilter = {};
    if (from && !Number.isNaN(Date.parse(from))) range.gte = new Date(`${from}T00:00:00.000Z`);
    if (to && !Number.isNaN(Date.parse(to))) range.lte = new Date(`${to}T23:59:59.999Z`);
    if (range.gte || range.lte) where.startDate = range;
  }
  if (scope === null) {
    if (dept) where.departmentId = dept;
  } else if (dept) {
    where.departmentId = scope.includes(dept) ? dept : { in: [] };
  } else {
    where.departmentId = { in: scope };
  }
  return where;
}

// GET /events
export async function listEvents(req: Request, res: Response) {
  const events = await prisma.deptEvent.findMany({
    where: buildWhere(req),
    include: EVENT_INCLUDE,
    orderBy: EVENT_ORDER,
  });
  return res.json(events);
}

// GET /events/:id
export async function getEvent(req: Request, res: Response) {
  const event = await prisma.deptEvent.findUnique({ where: { id: req.params.id }, include: EVENT_INCLUDE });
  if (!event) return res.status(404).json({ error: 'Event not found' });
  if (!inScope(eventScope(req), event.departmentId)) {
    return res.status(403).json({ error: 'Not allowed to view this event' });
  }
  return res.json(event);
}

// POST /events
export async function createEvent(req: Request, res: Response) {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid input', details: parsed.error.flatten() });
  const data = normalizeByVariant(parsed.data);

  if (!inScope(eventScope(req), data.departmentId)) {
    return res.status(403).json({ error: 'You can only add events in your own department' });
  }
  const dept = await prisma.department.findUnique({ where: { id: data.departmentId }, select: { id: true } });
  if (!dept) return res.status(400).json({ error: 'Department not found' });

  const event = await prisma.$transaction(async (tx) => {
    const created = await tx.deptEvent.create({
      data: { ...jsonDb(data), createdById: req.user!.id },
      include: EVENT_INCLUDE,
    });
    await tx.auditLog.create({
      data: {
        userId: req.user!.id,
        action: 'EVENT_CREATED',
        entityType: 'DeptEvent',
        entityId: created.id,
        metadata: { eventName: created.eventName, departmentId: created.departmentId },
      },
    });
    return created;
  });
  return res.status(201).json(event);
}

// PUT /events/:id
export async function updateEvent(req: Request, res: Response) {
  const existing = await prisma.deptEvent.findUnique({ where: { id: req.params.id } });
  if (!existing) return res.status(404).json({ error: 'Event not found' });
  if (!inScope(eventScope(req), existing.departmentId)) {
    return res.status(403).json({ error: 'Not allowed to edit this event' });
  }
  const parsed = updateSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid input', details: parsed.error.flatten() });

  const updated = await prisma.deptEvent.update({
    where: { id: existing.id },
    data: jsonDb(normalizeByVariant(parsed.data)),
    include: EVENT_INCLUDE,
  });
  return res.json(updated);
}

// DELETE /events/:id
export async function deleteEvent(req: Request, res: Response) {
  const existing = await prisma.deptEvent.findUnique({ where: { id: req.params.id } });
  if (!existing) return res.status(404).json({ error: 'Event not found' });
  if (!inScope(eventScope(req), existing.departmentId)) {
    return res.status(403).json({ error: 'Not allowed to delete this event' });
  }
  await prisma.deptEvent.delete({ where: { id: existing.id } });
  return res.json({ message: 'Deleted' });
}

// ─── Reports ─────────────────────────────────────────────────────────

// Tokens that read as acronyms, not Title Case (so FDP stays "FDP", not "Fdp").
const ACRONYMS = new Set(['FDP', 'PTM', 'AI', 'ML', 'IOT', 'IPR']);
const humanize = (v: string | null | undefined): string =>
  v
    ? v.toLowerCase().split('_').map((w) => (ACRONYMS.has(w.toUpperCase()) ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1))).join(' ')
    : '';

function fmtDate(d: Date | null): string {
  if (!d) return '';
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  return `${dd}-${mm}-${d.getUTCFullYear()}`;
}

function cellValue(e: any, key: string, nameMap: Map<string, string>): string {
  switch (key) {
    case 'type': return e.type === 'OTHER' ? (e.typeOther || 'Other') : humanize(e.type);
    case 'scope': case 'collabType': case 'sponsorType': return humanize(e[key]);
    case 'audienceTotal': {
      if (e.audienceInternal == null && e.audienceOutsiders == null) return '';
      return String((e.audienceInternal ?? 0) + (e.scope === 'DEPARTMENTAL' ? 0 : (e.audienceOutsiders ?? 0)));
    }
    case 'leadCoordinator': return (e.leadCoordinatorId && nameMap.get(e.leadCoordinatorId)) || '';
    case 'isSponsored': return e.isSponsored ? 'Yes' : 'No';
    case 'sponsorAmount': return e.sponsorAmount == null ? '' : String(e.sponsorAmount);
    case 'startDate': return fmtDate(e.startDate);
    case 'endDate': return fmtDate(e.endDate);
    case 'coordinators':
      if (e.coordinatorIds?.length) {
        return (e.coordinatorIds as string[]).map((id) => nameMap.get(id)).filter(Boolean).join(', ');
      }
      return (e.coordinators ?? []).join(', ');
    case 'resourcePersons': return (e.resourcePersons ?? []).join(', ');
    case 'brochureUrl': case 'posterUrl': case 'collabDocUrl': case 'sponsorLetterUrl': return e[key] ?? '';
    case 'hasCollaboration': return e.hasCollaboration ? 'Yes' : 'No';
    case 'audienceInternal': case 'audienceOutsiders': case 'studentCount': return e[key] == null ? '' : String(e[key]);
    default: return e[key] ?? '';
  }
}

async function loadReport(req: Request) {
  const events = await prisma.deptEvent.findMany({
    where: buildWhere(req),
    include: EVENT_INCLUDE,
    orderBy: EVENT_ORDER,
  });
  const coordIds = [...new Set(events.flatMap((e) => [...e.coordinatorIds, ...(e.leadCoordinatorId ? [e.leadCoordinatorId] : [])]))];
  const nameMap = new Map<string, string>();
  if (coordIds.length) {
    const users = await prisma.user.findMany({ where: { id: { in: coordIds } }, select: { id: true, name: true } });
    for (const u of users) nameMap.set(u.id, u.name);
  }
  const requested = typeof req.query.fields === 'string' && req.query.fields
    ? req.query.fields.split(',').map((s) => s.trim())
    : null;
  const keys = Object.keys(EVENT_COLUMNS).filter((k) => !requested || requested.includes(k));
  const dept = typeof req.query.dept === 'string' && req.query.dept
    ? await prisma.department.findUnique({ where: { id: req.query.dept }, select: { name: true } })
    : null;
  let deptName = dept?.name;
  if (!deptName) {
    const scope = eventScope(req);
    if (scope !== null && scope.length === 1) {
      deptName = (await prisma.department.findUnique({ where: { id: scope[0] }, select: { name: true } }))?.name;
    }
  }
  return {
    deptName: deptName ?? 'All Departments',
    headers: keys.map((k) => EVENT_COLUMNS[k]),
    rows: events.map((e) => keys.map((k) => cellValue(e, k, nameMap))),
  };
}

// GET /events/report/excel
export async function eventsReportExcel(req: Request, res: Response) {
  const { deptName, headers, rows } = await loadReport(req);
  const ws = XLSX.utils.aoa_to_sheet([
    ['VNRVJIET — Faculty Appraisal Portal'],
    [`Department: ${deptName}`],
    [],
    headers,
    ...rows,
  ]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Events');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename=dept-events.xlsx');
  return res.send(buf);
}

// GET /events/report/pdf
export async function eventsReportPdf(req: Request, res: Response) {
  const { deptName, headers, rows } = await loadReport(req);
  const html = renderEventsReportHtml(deptName, headers, rows);
  const buf = await renderHtmlToPdf(html, { landscape: headers.length > 6 });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', 'attachment; filename=dept-events.pdf');
  return res.send(buf);
}

// Resolve an uploaded photo URL to a base64 data URI for embedding in the PDF.
// Only raster images (png/jpg/webp) embed; a PDF/link/anything else returns null
// (Puppeteer renders the <img>, so a non-image would just break). Path-traversal
// guarded — the resolved file must stay inside PROOF_DIR.
function photoDataUri(url?: string | null): string | null {
  if (!url) return null;
  const m = /\/uploads\/file\/([^/?#]+)/.exec(url);
  if (!m) return null; // external link (Drive, etc.) — no local file to embed
  const file = path.join(PROOF_DIR, decodeURIComponent(m[1]));
  if (!file.startsWith(PROOF_DIR)) return null;
  const ext = path.extname(file).toLowerCase();
  const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : (ext === '.jpg' || ext === '.jpeg') ? 'image/jpeg' : null;
  if (!mime) return null; // e.g. a PDF proof — cannot embed as an <img>
  try {
    return `data:${mime};base64,${fs.readFileSync(file).toString('base64')}`;
  } catch {
    return null;
  }
}

// GET /events/report/summary-pdf — a per-event summary PDF (one card per event:
// name, description, target audience, audience count and a small photo if an
// image was uploaded). Same scope/filters as the Excel/table reports.
export async function eventsSummaryPdf(req: Request, res: Response) {
  const events = await prisma.deptEvent.findMany({
    where: buildWhere(req),
    include: EVENT_INCLUDE,
    orderBy: EVENT_ORDER,
  });
  const dept = typeof req.query.dept === 'string' && req.query.dept
    ? await prisma.department.findUnique({ where: { id: req.query.dept }, select: { name: true } })
    : null;
  let deptName = dept?.name;
  if (!deptName) {
    const scope = eventScope(req);
    if (scope !== null && scope.length === 1) {
      deptName = (await prisma.department.findUnique({ where: { id: scope[0] }, select: { name: true } }))?.name;
    }
  }
  const items: EventSummaryItem[] = events.map((e: any) => {
    const audienceTotal = e.audienceInternal == null && e.audienceOutsiders == null
      ? null
      : (e.audienceInternal ?? 0) + (e.scope === 'DEPARTMENTAL' ? 0 : (e.audienceOutsiders ?? 0));
    return {
      title: e.title ?? '',
      description: e.description ?? '',
      scope: e.scope ?? null,
      startDate: e.startDate ? new Date(e.startDate).toLocaleDateString('en-GB') : null,
      endDate: e.endDate ? new Date(e.endDate).toLocaleDateString('en-GB') : null,
      venue: e.venue ?? null,
      targetAudience: e.targetAudienceType ?? null,
      audienceInternal: e.audienceInternal ?? null,
      audienceOutsiders: e.scope === 'DEPARTMENTAL' ? null : (e.audienceOutsiders ?? null),
      audienceTotal,
      coordinators: Array.isArray(e.coordinators) ? e.coordinators : null,
      collaboratorName: e.hasCollaboration ? (e.collaboratorName ?? null) : null,
      sponsorOrg: e.isSponsored ? (e.sponsorOrg ?? null) : null,
      sponsorAmount: e.isSponsored ? (e.sponsorAmount ?? null) : null,
      sponsorType: e.isSponsored ? (e.sponsorType ?? null) : null,
      sponsorDetails: e.isSponsored ? (e.sponsorDetails ?? null) : null,
      outcomes: e.outcomes ?? null,
    };
  });
  const html = renderEventsSummaryHtml(deptName ?? 'All Departments', items);
  const buf = await renderHtmlToPdf(html);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', 'attachment; filename=dept-events-summary.pdf');
  return res.send(buf);
}

// GET /events/report/consolidated-excel
// A period summary: how many events of each type happened between `from` and
// `to`. A HoD/dept-admin sees only their own department (Type | Count). The
// institute-wide EVENT_ADMIN sees every department, laid out department-wise as
// a Type × Department matrix. If the caller also ticked report columns
// (`fields`), the matching event details for the period are appended below —
// same idea as the patents/publications reports.
export async function eventsConsolidatedExcel(req: Request, res: Response) {
  const scope = eventScope(req);
  const campus = scope === null;
  const events = await prisma.deptEvent.findMany({
    where: buildWhere(req),
    include: EVENT_INCLUDE,
    orderBy: EVENT_ORDER,
  });

  const typeLabel = (e: any): string => (e.type === 'OTHER' ? (e.typeOther || 'Other') : humanize(e.type));
  const types = [...new Set(events.map(typeLabel))].sort((a, b) => a.localeCompare(b));
  const from = typeof req.query.from === 'string' ? req.query.from : '';
  const to = typeof req.query.to === 'string' ? req.query.to : '';

  const aoa: (string | number)[][] = [
    ['VNRVJIET — Faculty Appraisal Portal'],
    ['Events Consolidated Report'],
    [`Period: ${from || '(from start)'} to ${to || '(till date)'}`],
  ];

  if (!campus) {
    let deptName = 'Your Department';
    if (scope && scope.length === 1) {
      deptName = (await prisma.department.findUnique({ where: { id: scope[0] }, select: { name: true } }))?.name ?? deptName;
    }
    const counts = new Map<string, number>();
    for (const e of events) counts.set(typeLabel(e), (counts.get(typeLabel(e)) ?? 0) + 1);
    aoa.push([`Department: ${deptName}`], [], ['Event Type', 'Count']);
    for (const t of types) aoa.push([t, counts.get(t) ?? 0]);
    aoa.push(['Total', events.length]);
  } else {
    // Departments present in the period, ordered by code.
    const deptMap = new Map<string, string>();
    for (const e of events) deptMap.set(e.departmentId, e.department?.code || e.department?.name || '—');
    const depts = [...deptMap.entries()].sort((a, b) => a[1].localeCompare(b[1]));
    // type -> departmentId -> count
    const grid = new Map<string, Map<string, number>>();
    for (const e of events) {
      const t = typeLabel(e);
      if (!grid.has(t)) grid.set(t, new Map());
      const m = grid.get(t)!;
      m.set(e.departmentId, (m.get(e.departmentId) ?? 0) + 1);
    }
    aoa.push(['Scope: All Departments (department-wise)'], [], ['Event Type', ...depts.map((d) => d[1]), 'Total']);
    for (const t of types) {
      const m = grid.get(t) ?? new Map<string, number>();
      const row = depts.map((d) => m.get(d[0]) ?? 0);
      aoa.push([t, ...row, row.reduce((a, b) => a + b, 0)]);
    }
    const colTotals = depts.map((d) => events.filter((e) => e.departmentId === d[0]).length);
    aoa.push(['Total', ...colTotals, events.length]);
  }

  // Extra ticked columns → append the event details for the same period.
  const requested = typeof req.query.fields === 'string' && req.query.fields
    ? req.query.fields.split(',').map((s) => s.trim()).filter(Boolean)
    : [];
  if (requested.length) {
    const { headers, rows } = await loadReport(req);
    aoa.push([], ['Event Details'], headers, ...rows);
  }

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Consolidated');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename=events-consolidated.xlsx');
  return res.send(buf);
}
