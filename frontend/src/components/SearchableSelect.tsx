import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Search, Check } from 'lucide-react';

export interface SearchableOption {
  value: string;
  label: string;
  /** Optional sub-label shown dimmed after the label (designation, counts…). */
  hint?: string;
  /** Optional group heading; options sharing a group are shown under it. */
  group?: string;
}

interface Props {
  value: string;
  onChange: (value: string) => void;
  options: SearchableOption[];
  placeholder?: string;
  /** Shown when the filter matches nothing. */
  emptyText?: string;
  disabled?: boolean;
  /** Extra classes for the trigger button (width, text size…). */
  className?: string;
  'aria-label'?: string;
}

// A select with a built-in search box. Drop-in replacement for a native
// <select> wherever the list of faculty / reviewers / entities is long enough
// that scanning it is painful. Filters on both the label and the hint.
export default function SearchableSelect({
  value, onChange, options, placeholder = 'Select…', emptyText = 'No matches', disabled, className = '', ...rest
}: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const selected = options.find((o) => o.value === value) ?? null;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((o) =>
      o.label.toLowerCase().includes(q) || (o.hint ?? '').toLowerCase().includes(q) || (o.group ?? '').toLowerCase().includes(q),
    );
  }, [options, query]);

  // Close on outside click or Escape.
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDoc); document.removeEventListener('keydown', onKey); };
  }, [open]);

  // Focus the search box when the panel opens; clear the query when it closes.
  useEffect(() => {
    if (open) inputRef.current?.focus();
    else setQuery('');
  }, [open]);

  const choose = (v: string) => { onChange(v); setOpen(false); };

  // Group the filtered options in first-seen order so headings keep the caller's
  // ordering (e.g. current reviewers before new candidates).
  const groups: { name: string | undefined; items: SearchableOption[] }[] = [];
  for (const o of filtered) {
    const g = groups.find((x) => x.name === o.group);
    if (g) g.items.push(o);
    else groups.push({ name: o.group, items: [o] });
  }

  const base = 'border border-surface-border rounded px-3 py-2 text-sm bg-surface-base focus:outline-none focus:ring-2 focus:ring-primary-500';

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        disabled={disabled}
        aria-label={rest['aria-label']}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => !disabled && setOpen((v) => !v)}
        className={`flex items-center justify-between gap-2 text-left ${base} disabled:bg-surface-muted disabled:text-ink-muted disabled:cursor-not-allowed ${className}`}
      >
        <span className={`truncate ${selected ? 'text-ink-primary' : 'text-ink-muted'}`}>
          {selected ? selected.label : placeholder}
        </span>
        <ChevronDown size={15} className="shrink-0 text-ink-muted" />
      </button>

      {open && (
        <div className="absolute z-50 mt-1 w-full min-w-[240px] rounded-md border border-surface-border bg-surface-card shadow-lg">
          <div className="flex items-center gap-2 border-b border-surface-border px-2.5 py-2">
            <Search size={14} className="shrink-0 text-ink-muted" />
            <input
              ref={inputRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search…"
              className="w-full bg-transparent text-sm focus:outline-none"
            />
          </div>
          <ul role="listbox" className="max-h-64 overflow-y-auto py-1">
            {filtered.length === 0 ? (
              <li className="px-3 py-2 text-xs text-ink-muted">{emptyText}</li>
            ) : (
              groups.map((grp) => (
                <li key={grp.name ?? '__ungrouped'}>
                  {grp.name && (
                    <div className="px-3 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-wide text-ink-muted">{grp.name}</div>
                  )}
                  {grp.items.map((o) => (
                    <button
                      key={o.value}
                      type="button"
                      role="option"
                      aria-selected={o.value === value}
                      onClick={() => choose(o.value)}
                      className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-surface-muted ${o.value === value ? 'bg-primary-50 text-primary-700' : 'text-ink-primary'}`}
                    >
                      <span className="flex-1 truncate">
                        {o.label}
                        {o.hint && <span className="text-ink-muted"> {o.hint}</span>}
                      </span>
                      {o.value === value && <Check size={14} className="shrink-0 text-primary-600" />}
                    </button>
                  ))}
                </li>
              ))
            )}
          </ul>
        </div>
      )}
    </div>
  );
}
