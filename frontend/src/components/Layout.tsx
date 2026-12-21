import { useState, useEffect } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuthStore } from '../store/authStore';
import {
  BarChart2, FileText, FilePen, BookOpen, User, Users, Settings, LayoutDashboard, Mail, Activity, Menu, X, Target, ShieldCheck, AlertTriangle, Gauge, CalendarClock, Gavel, UploadCloud,
  MessageSquare, PieChart, CalendarDays, ClipboardList, ListChecks,
} from 'lucide-react';
import BrandHeader from './BrandHeader';
import Footer from './Footer';
import ReportsNavMenu from './ReportsNavMenu';
import AnalyticsNavMenu from './AnalyticsNavMenu';
import { finalReviewApi, appraisalApi } from '../api/appraisals';

export default function Layout({ children }: { children: React.ReactNode }) {
  const { isAdmin, isDeptAdmin, isPrincipal, isDean, isScrutinizer, isHodOrReviewer, canAllocateTier, hasRole,
    canSwitchWorkspace, activeWorkspace, setWorkspace } = useAuthStore();
  const location = useLocation();
  const navigate = useNavigate();
  const [drawerOpen, setDrawerOpen] = useState(false);
  // Any user can be a dean-assigned final reviewer, so surface the link only to
  // those who actually have something awaiting their sign-off.
  const [finalCount, setFinalCount] = useState(0);
  // A faculty is red-listed when one of their submissions is held after a
  // rejected proof. Surfaced as a standing "Red List" tab with a notification
  // dot so they see it from anywhere, not only the dashboard banner.
  const [facultyRedListed, setFacultyRedListed] = useState(false);

  useEffect(() => {
    finalReviewApi.pending().then((r) => setFinalCount(r.length)).catch(() => setFinalCount(0));
  }, [location.pathname]);

  useEffect(() => {
    if (!hasRole('FACULTY')) { setFacultyRedListed(false); return; }
    appraisalApi.list({ mine: '1' })
      .then((subs: any[]) => setFacultyRedListed(subs.some((s) => s.redListed || s.status === 'HOLD')))
      .catch(() => setFacultyRedListed(false));
  }, [location.pathname, hasRole]);

  // Close drawer on route change
  useEffect(() => { setDrawerOpen(false); }, [location.pathname]);

  // Lock body scroll when drawer open
  useEffect(() => {
    if (drawerOpen) document.body.style.overflow = 'hidden';
    else document.body.style.overflow = '';
    return () => { document.body.style.overflow = ''; };
  }, [drawerOpen]);

  const navLink = (to: string, label: string, Icon: any, dot = false) => {
    const active = location.pathname.startsWith(to);
    return (
      <Link
        key={to}
        to={to}
        className={`flex items-center gap-2.5 px-3 py-2 rounded text-sm font-medium transition-colors ${
          active
            ? 'bg-primary-50 text-primary-700 border-l-2 border-primary-600 -ml-px'
            : 'text-ink-secondary hover:bg-surface-muted hover:text-ink-primary'
        }`}
      >
        <Icon size={15} className={active ? 'text-primary-600' : 'text-ink-muted'} />
        <span className="flex-1">{label}</span>
        {dot && (
          <span
            className="ml-auto inline-block h-2 w-2 rounded-full bg-red-500 ring-2 ring-red-100"
            aria-label="Red-listed — action needed"
            title="Red-listed — action needed"
          />
        )}
      </Link>
    );
  };

  // Roles stack (the bootstrap account is ADMIN + PRINCIPAL), so the menu is
  // built additively per role and de-duplicated by path rather than chosen by
  // a single "most powerful role" branch.
  const entries: [to: string, label: string, Icon: any][] = [];
  const add = (to: string, label: string, Icon: any) => {
    if (!entries.some(([t]) => t === to)) entries.push([to, label, Icon]);
  };

  // Dean + principal land on the institute-wide oversight dashboard. It goes
  // first so it tops their menu.
  if (isDean() || isPrincipal()) {
    add('/oversight', 'Dashboard', LayoutDashboard);
  }

  // Maintenance admin: accounts and plumbing. No appraisal content at all.
  if (isAdmin()) {
    // The bootstrap account is ADMIN + PRINCIPAL: keep the two dashboards apart.
    add('/admin/dashboard', isPrincipal() || isDean() ? 'Admin Dashboard' : 'Dashboard', LayoutDashboard);
    add('/admin/users', 'Users', Users);
    add('/admin/incharges', 'Incharges', ShieldCheck);
    // The admin creates accounts and assigns them to departments, so they may
    // add and manage the departments too (the dean owns the same page).
    add('/admin/departments', 'Departments', Settings);
    add('/admin/emails', 'Emails', Mail);
    add('/admin/audit', 'Audit Log', Activity);
  }

  // Department admin: account maintenance within their own department only —
  // the same Users / Emails / Audit pages as the institute admin, scoped to
  // their department by the server. No admin dashboard or incharge management.
  if (isDeptAdmin() && !isAdmin()) {
    add('/admin/users', 'Users', Users);
    add('/admin/emails', 'Emails', Mail);
    add('/admin/audit', 'Audit Log', Activity);
  }

  // Principal: institute-wide content, the only role that sees Cat 6 / 550.
  if (isPrincipal()) {
    add('/principal/appraisals', 'All Appraisals', FileText);
  }

  // Dean: configuration + scrutinizer assignment. The principal outranks the
  // dean and may open the same configuration pages, so they get these too —
  // minus the dean's appraisal list, which duplicates /principal/appraisals.
  if (isDean() || isPrincipal()) {
    if (isDean()) add('/dean/appraisals', 'Appraisals', FileText);
    // The institute report is open to both (backend /reports/institute is
    // guarded with CONFIG), hence the role-neutral path.
    add('/reports/institute', 'Institute Reports', BarChart2);
    add('/analytics', 'Analytics', PieChart);
    // Department report with a department picker; rows come back without Cat 6
    // / the /550 for the dean (the server strips them).
    add('/reports/department', 'Department Reports', BarChart2);
    add('/dean/academic-years', 'Academic Years', BookOpen);
    add('/dean/cadre-targets', 'Cadre Targets', Target);
    add('/dean/review-windows', 'Review Windows', CalendarClock);
    add('/dean/departments', 'Departments', Settings);
  }

  // Department events: entered by dept admin / HoD (own dept); EVENT_ADMIN is the
  // institute-wide events oversight role — reads + reports every department.
  if (isDeptAdmin() || hasRole('HOD') || hasRole('EVENT_ADMIN')) {
    add('/events', 'Events', CalendarDays);
  }

  // EVENT_ADMIN is the institute-wide events + research oversight role: besides
  // Events it reads the research Reports and the full Analytics window
  // (publications / patents / projects), campus-wide. No appraisal-write power.
  if (hasRole('EVENT_ADMIN')) {
    add('/reports/department', 'Reports', BarChart2);
    add('/analytics', 'Analytics', PieChart);
  }

  // Tier allocation (dean, special scrutinizer, principal) and the HoD's own
  // department both land on Tracking.
  if (canAllocateTier()) {
    add('/tracking', 'Tracking', Gauge);
  }

  // Red List is the department's proof-chasing workflow, so it follows the
  // review layer (HoD + incharge reviewer) rather than the tracking roles. The
  // principal reads it institute-wide.
  if (isHodOrReviewer() || isPrincipal()) {
    add('/red-list', 'Red List', AlertTriangle);
  }

  // Department review layer. A plain REVIEWER (incharge) verifies uploads only.
  // No personal "/dashboard" here — that is the faculty filing page (My
  // Submissions); a HoD/reviewer home is the Review Queue.
  if (isHodOrReviewer()) {
    // One quarterly review workspace (Review Queue + Drafts merged). Final
    // review stays separate (it appears only when a final-review is assigned).
    // Submission-level review surfaces are the HoD's; a plain reviewer works
    // only from "Proofs to Review" (their assigned groups).
    if (hasRole('HOD')) add('/drafts', 'Drafts in Review', FilePen);
    if (hasRole('HOD')) add('/uploads', 'Uploads', UploadCloud);
    if (hasRole('HOD')) add('/department/proof-assignments', 'Reviewers & Assignment', ClipboardList);
    if (hasRole('REVIEWER')) add('/my-proofs', 'Proofs to Review', ListChecks);
    if (hasRole('HOD')) add('/department/review-windows', 'Reminder Dates', CalendarClock);
    // A HoD can add and view faculty accounts in their own department.
    if (hasRole('HOD')) add('/admin/users', 'Users', Users);
    if (hasRole('HOD')) add('/reports/department', 'Reports', BarChart2);
    // The HoD's own feedback log — search a faculty, read the feedback issued.
    if (hasRole('HOD')) add('/department/feedback', 'Feedback', MessageSquare);
    // Analytics: the HoD's department dashboard. A plain reviewer has no
    // standing Analytics tab — they open a single per-type report window from
    // "Proofs to Review" (keeps their reach to their assigned groups only).
    if (hasRole('HOD')) add('/analytics', 'Analytics', PieChart);
  }

  // Scrutinizers work only through the final-review queue, so it is a standing
  // menu item for them even when nothing is assigned yet.
  if (isScrutinizer()) {
    add('/final-review', 'Final Review', Gavel);
  }

  // Filing one's own appraisal. /dashboard is the personal filing page, so it
  // is offered to anyone holding FACULTY and, as a fallback, to an account that
  // would otherwise have an empty menu. The dean/principal deliberately do not
  // get it — their appraisal lists are /dean/appraisals and
  // /principal/appraisals.
  if (hasRole('FACULTY') || entries.length === 0) {
    add('/dashboard', 'Dashboard', LayoutDashboard);
    if (hasRole('FACULTY')) add('/appraisal', 'Appraisals', FileText);
    // A faculty's own Red List — a standing tab (separate from the HoD's
    // department red-list workflow at /red-list) that shows any held
    // submission, with a notification dot when they are red-listed.
    if (hasRole('FACULTY')) add('/my-feedback', 'Feedback', MessageSquare);
    if (hasRole('FACULTY')) add('/my-red-list', 'Red List', AlertTriangle);
  }

  // Every role has an account, so every role gets Profile — last, so it sits at
  // the bottom of the menu.
  add('/profile', 'Profile', User);

  // Workspace lens for a dual faculty+reviewer: the Faculty workspace shows only
  // the personal filing pages, the staff workspace only the review pages, so the
  // two never sit in one menu. Profile stays in both. A non-dual account is
  // unaffected and keeps its full additive menu.
  const FACULTY_PATHS = ['/dashboard', '/appraisal', '/my-feedback', '/my-red-list'];
  const dual = canSwitchWorkspace();
  const visibleEntries = !dual
    ? entries
    : entries.filter(([to]) => {
        if (to === '/profile') return true;
        const isFacultyPath = FACULTY_PATHS.includes(to);
        return activeWorkspace === 'faculty' ? isFacultyPath : !isFacultyPath;
      });

  const switchTo = (w: 'faculty' | 'staff') => {
    setWorkspace(w);
    // Staff home differs by role: the HoD's queue is /drafts, a plain reviewer
    // works only from /my-proofs (they have no /drafts page).
    navigate(w === 'faculty' ? '/dashboard' : hasRole('HOD') ? '/drafts' : '/my-proofs');
    setDrawerOpen(false);
  };
  const staffLabel = hasRole('HOD') ? 'HoD' : 'Reviewer';

  const workspaceSwitch = dual ? (
    <div className="mb-2 px-1">
      <div className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted mb-1">Workspace</div>
      <div className="flex rounded-md border border-surface-border overflow-hidden">
        {([['faculty', 'Faculty'], ['staff', staffLabel]] as const).map(([w, label]) => (
          <button
            key={w}
            type="button"
            onClick={() => switchTo(w)}
            aria-pressed={activeWorkspace === w}
            className={`flex-1 text-xs font-medium py-1.5 transition-colors ${
              activeWorkspace === w
                ? 'bg-primary-600 text-white'
                : 'bg-surface-base text-ink-secondary hover:bg-surface-muted'
            }`}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  ) : null;

  const navItems = (
    <>
      {workspaceSwitch}
      {visibleEntries
        .filter(([to]) => !(to === '/final-review' && finalCount > 0))
        .map(([to, label, Icon]) => to === '/reports/department'
          ? <ReportsNavMenu key={to} onNavigate={() => setDrawerOpen(false)} />
          : to === '/analytics'
          ? <AnalyticsNavMenu key={to} onNavigate={() => setDrawerOpen(false)} />
          : navLink(to, label, Icon, to === '/my-red-list' && facultyRedListed))}
      {finalCount > 0 && (!dual || activeWorkspace === 'staff') &&
        navLink('/final-review', `Final Review (${finalCount})`, Gavel)}
    </>
  );

  return (
    <div className="min-h-screen flex flex-col bg-surface-base">
      {/* Mobile hamburger row above BrandHeader */}
      <div className="lg:hidden flex items-center justify-between bg-primary-800 px-3 py-2 border-b border-primary-700">
        <button
          onClick={() => setDrawerOpen(true)}
          className="text-white p-1.5 rounded hover:bg-primary-700"
          aria-label="Open menu"
        >
          <Menu size={20} />
        </button>
        <div className="text-xs font-bold text-accent-400 tracking-wide">VNRVJIET PORTAL</div>
        <div className="w-7" />
      </div>

      <BrandHeader />

      <div className="flex flex-1 relative">
        {/* Desktop sidebar — sticky to the viewport so it stays in view while the
            page scrolls; it grows with its (now click-pinned) dropdowns and
            scrolls internally only when taller than the screen. The footer sits
            after this row in normal flow, so it can never overlap the content. */}
        <aside className="hidden lg:flex w-52 bg-surface-card border-r border-surface-border flex-col shrink-0 sticky top-0 self-start max-h-screen overflow-y-auto">
          <div className="px-4 py-3 border-b border-surface-border">
            <span className="text-xs font-semibold uppercase tracking-wider text-ink-muted">Navigation</span>
          </div>
          <nav className="flex-1 p-2 space-y-0.5">{navItems}</nav>
          <div className="px-3 py-2 border-t border-surface-border">
            <div className="text-[10px] text-ink-subtle">Faculty Appraisal System</div>
          </div>
        </aside>

        {/* Mobile drawer */}
        {drawerOpen && (
          <>
            <div
              className="lg:hidden fixed inset-0 bg-black/50 z-40"
              onClick={() => setDrawerOpen(false)}
              aria-hidden="true"
            />
            <aside className="lg:hidden fixed top-0 left-0 bottom-0 w-64 bg-surface-card border-r border-surface-border flex flex-col z-50 shadow-xl">
              <div className="flex items-center justify-between px-4 py-3 border-b border-surface-border bg-primary-700 text-white">
                <span className="text-xs font-semibold uppercase tracking-wider">Navigation</span>
                <button onClick={() => setDrawerOpen(false)} className="p-1 hover:bg-primary-600 rounded" aria-label="Close menu">
                  <X size={18} />
                </button>
              </div>
              <nav className="flex-1 p-2 space-y-0.5 overflow-y-auto">{navItems}</nav>
              <div className="px-3 py-2 border-t border-surface-border">
                <div className="text-[10px] text-ink-subtle">Faculty Appraisal System</div>
              </div>
            </aside>
          </>
        )}

        {/* Main content — grows with the page; the whole window scrolls (no
            inner scroll trap), so the footer below always clears the content. */}
        <main className="flex-1 min-w-0">
          <div className="p-4 sm:p-6 max-w-7xl mx-auto">{children}</div>
        </main>
      </div>

      <Footer />
    </div>
  );
}
