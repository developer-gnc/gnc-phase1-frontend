import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

// The cost audit runs on its own server (the GNC-Audit-Automation project, audit_api.py). This page
// sends it the contractor's bill and backup with the user's gnctools.ca sign-in token; the server
// checks that token with gnctools.ca (@gncgroup.ca accounts only) and sends back GNC's audit workbook.
const AUDIT_URL = (import.meta.env.VITE_AUDIT_URL || 'https://audit.gnctools.ca').replace(/\/$/, '');

const money = (v) =>
  v == null
    ? '–'
    : `${v < 0 ? '−' : ''}$${Math.abs(v).toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const ext = (name) => (name.match(/\.[^.]+$/) || [''])[0].toLowerCase();

// The answers the consultant can give: what they know that isn't on the bills. The audit server
// doesn't guess these; it asks (r.questions) and applies the answers when the audit is run again.
const ANSWERS = [
  { key: 'not_covered', label: 'Not covered by the policy', hint: 'One item per line, using words from the bill. e.g. electrical upgrade', rows: 2 },
  { key: 'already_billed', label: 'Already included in another bill', hint: "One per line: item - where it's billed. e.g. floor prep - NuFloor invoice", rows: 2 },
  { key: 'not_damaged', label: 'Not damaged (rooms)', hint: 'Estimates: one room per line, named as on the estimate. Add (cleaning needed) to keep its cleaning.', rows: 2 },
  { key: 'line_amounts', label: 'Recommended amount for a line', hint: 'One per line: words from the line - amount. e.g. Storefront glazing - 58,005.03', rows: 2 },
  { key: 'not_on_site', label: 'Not on site (per site records)', hint: 'One per line: date - worker, role or equipment. e.g. 2025-09-18 - dehumidifier', rows: 2 },
  { key: 'equipment_on_site', label: 'Equipment on site (from the equipment log)', hint: 'Estimates: machine - units - placed to removed. e.g. Dehumidifier - 10 units - Feb 13, 2026 to Apr 6, 2026', rows: 2 },
];

// Which answer box a question points to (the question's own wording names the box).
const BOXES = [
  [/agreed rate sheet/i, 'rate_sheet_applies'],
  [/'Not covered'|not covered/i, 'not_covered'],
  [/'Not damaged'|didn't damage|did not damage/i, 'not_damaged'],
  [/Equipment on site|equipment log/i, 'equipment_on_site'],
  [/recommended amount/i, 'line_amounts'],
  [/'Already|already (billed|included)/i, 'already_billed'],
  [/not on site|site records/i, 'not_on_site'],
  [/emergency end date|emergency over/i, 'emergency_end'],
  [/site (closed|accessible)|closing time/i, 'site_close'],
  [/after-hours|overtime|OT rate/i, 'ot_approved'],
  [/upload the|ask for the .*invoice|no matching subtrade invoice/i, 'backup'],
];
const boxFor = (q) => (BOXES.find(([re]) => re.test(q)) || [])[1] || null;

// "... enter these under 'Not covered', one per line: A | B." -> fill the box with A and B
function suggestion(q) {
  const m = q.match(/under '([^']+)', one per line: (.+?)\.(\s|$)/);
  if (!m) return null;
  const key = boxFor(`'${m[1]}'`);
  return key && ANSWERS.some((a) => a.key === key)
    ? { key, lines: m[2].split(' | ').map((s) => s.trim()).filter(Boolean) }
    : null;
}

// "...: A ($1.00); B ($2.00); C ($3.00). Rest" -> the list as bullets, easier to read
function QuestionText({ q }) {
  const m = q.match(/^([\s\S]*?:)\s*((?:[^;]+?\(\$[\d,.]+\);\s*){2,}[^;]+?\(\$[\d,.]+\))\.?\s*([\s\S]*)$/);
  if (!m) return <span>{q}</span>;
  return (
    <span>
      {m[1]}
      <ul className="list-disc pl-5 my-1.5 space-y-0.5">
        {m[2].split(/;\s*/).map((item, i) => {
          const a = item.match(/^(.*?)\s*\((\$[\d,.]+)\)$/);
          return (
            <li key={i}>
              {a ? a[1] : item} {a && <span className="text-zinc-400 tabular-nums">{a[2]}</span>}
            </li>
          );
        })}
      </ul>
      {m[3]}
    </span>
  );
}

const UploadIcon = () => (
  <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="mx-auto mb-2 opacity-70" aria-hidden="true">
    <path d="M12 16V4M7 9l5-5 5 5" />
    <path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" />
  </svg>
);

function Step({ n, title, optional, hint, children, innerRef, id }) {
  return (
    <section ref={innerRef} id={id} className="bg-zinc-900 border border-zinc-800 rounded-2xl p-5 sm:p-6 scroll-mt-6">
      <div className="flex gap-4">
        <span className="shrink-0 w-8 h-8 rounded-full bg-sky-500/15 text-sky-300 font-bold grid place-items-center text-sm">{n}</span>
        <div className="flex-1 min-w-0">
          <p className="text-zinc-100 font-semibold">
            {title} {optional && <span className="text-zinc-400 font-normal text-sm">(optional)</span>}
          </p>
          {hint && <p className="text-zinc-400 text-sm mb-4">{hint}</p>}
          {children}
        </div>
      </div>
    </section>
  );
}

function DropZone({ accept, multiple = true, files, setFiles, onReject, flash }) {
  const input = useRef(null);
  const [over, setOver] = useState(false);
  const allowed = accept.split(',');
  const add = (list) => {
    const picked = Array.from(list || []);
    const good = picked.filter((f) => allowed.includes(ext(f.name)));
    const bad = picked.filter((f) => !allowed.includes(ext(f.name)));
    onReject(bad.length ? `Not added (${allowed.join(', ')} only): ${bad.map((f) => f.name).join(', ')}` : '');
    if (!good.length) return;
    if (!multiple) return setFiles(good.slice(0, 1));
    const fresh = good.filter((f) => !files.some((g) => g.name === f.name && g.size === f.size));
    setFiles([...files, ...fresh]);
  };
  return (
    <div>
      <div
        role="button"
        tabIndex={0}
        aria-label={multiple ? 'Add files' : 'Add a file'}
        onClick={() => input.current?.click()}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.current?.click(); }
        }}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); add(e.dataTransfer.files); }}
        className={`border-2 border-dashed rounded-xl px-6 py-7 text-center cursor-pointer transition-colors outline-none focus-visible:border-sky-400 ${
          over ? 'border-sky-400 bg-sky-500/10 text-sky-300'
            : flash ? 'border-sky-400 text-zinc-300'
              : 'border-zinc-700 text-zinc-400 hover:border-zinc-500'
        }`}
      >
        <UploadIcon />
        Drop {multiple ? 'files' : 'a file'} here, or <span className="text-sky-400 font-semibold">choose {multiple ? 'files' : 'a file'}</span>
        <input
          ref={input}
          type="file"
          accept={accept}
          multiple={multiple}
          className="hidden"
          onChange={(e) => { add(e.target.files); e.target.value = ''; }}
        />
      </div>
      {files.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-2">
          {files.map((f, i) => (
            <li key={`${f.name}-${f.size}`} title={f.name} className="flex items-center gap-2 max-w-full bg-zinc-800 border border-zinc-700 rounded-full pl-3 pr-1 py-1 text-sm">
              <span className="text-zinc-200 truncate">{f.name}</span>
              <span className="text-zinc-400 shrink-0">{(f.size / 1048576).toFixed(1)} MB</span>
              <button
                type="button"
                aria-label={`Remove ${f.name}`}
                onClick={() => setFiles(files.filter((_, j) => j !== i))}
                className="w-6 h-6 rounded-full text-zinc-400 hover:bg-red-500/20 hover:text-red-300 shrink-0"
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const inputCls =
  'mt-1 w-full bg-zinc-800 border border-zinc-700 rounded-lg px-3 py-2 text-zinc-100 placeholder-zinc-500 outline-none transition focus:border-sky-400 focus:ring-2 focus:ring-sky-500/30';

function NotChecked({ groups, open }) {
  const lines = groups.reduce((s, g) => s + (g.lines || 0), 0);
  const amount = groups.reduce((s, g) => s + (g.amount || 0), 0);
  return (
    <details open={open} className="group mt-4 border border-zinc-700 rounded-xl">
      <summary className="cursor-pointer list-none px-4 py-3 flex items-center gap-2 text-zinc-100 font-semibold [&::-webkit-details-marker]:hidden">
        Not checked by the tool
        <span className="text-zinc-400 font-normal text-sm">· {lines} line{lines === 1 ? '' : 's'} · {money(amount)}</span>
        <span className="ml-auto text-zinc-400 transition-transform group-open:rotate-90">▸</span>
      </summary>
      <div className="px-4 pb-3">
        <p className="text-zinc-400 text-sm mb-1">
          The tool neither cut nor asked about these lines, because it had nothing to check them against. Review them yourself.
        </p>
        {groups.map((g) => (
          <div key={g.what} className="py-3 border-t border-zinc-800">
            <div className="flex flex-wrap justify-between gap-2">
              <p className="text-zinc-100 font-semibold text-sm">{g.what}</p>
              <p className="text-zinc-100 font-semibold text-sm tabular-nums">
                {g.lines} line{g.lines === 1 ? '' : 's'} · {money(g.amount)}
              </p>
            </div>
            <p className="text-zinc-400 text-sm mb-1">{g.why}</p>
            <ul className="list-disc pl-5 text-sm text-zinc-200 space-y-0.5">
              {(g.examples || []).map((e, i) => (
                <li key={i}>{e.line} <span className="text-zinc-400 tabular-nums">{money(e.amount)}</span></li>
              ))}
            </ul>
            {(g.all || []).length > (g.examples || []).length && (
              <details className="mt-1">
                <summary className="cursor-pointer text-sky-400 text-sm font-semibold">Show all {g.lines} lines</summary>
                <ul className="list-disc pl-5 text-sm text-zinc-200 space-y-0.5 max-h-72 overflow-auto mt-1">
                  {g.all.map((e, i) => (
                    <li key={i}>{e.line} <span className="text-zinc-400 tabular-nums">{money(e.amount)}</span></li>
                  ))}
                  {g.lines > g.all.length && <li className="text-zinc-400">and {g.lines - g.all.length} smaller lines</li>}
                </ul>
              </details>
            )}
          </div>
        ))}
      </div>
    </details>
  );
}

const NOTE_LABEL = {
  not_covered: 'Not covered', already_billed: 'Already billed', line_amounts: 'Recommended amount',
  group_shares: 'Total for a group of lines', not_damaged: 'Not damaged', ot_approved: 'After-hours approved',
  site_close: 'Site closed at', not_on_site: 'Not on site', equipment_on_site: 'Equipment on site',
  _unclear: "Couldn't place on a line",
};

function FromReport({ s, onFill, filled }) {
  const sug = s.fill ? { key: s.fill.box, lines: s.fill.lines } : null;
  const done = sug && filled(sug);
  const lines = s.lines || [];
  return (
    <div className="mt-3 rounded-r-lg border-l-[3px] border-sky-500 bg-sky-500/10 px-3 py-2 text-sm leading-6">
      <span className="mr-2 text-[11px] font-extrabold uppercase tracking-wider text-sky-300">From the report</span>
      <span className="text-zinc-100">{s.text}</span>
      <blockquote className="mt-1.5 italic text-zinc-300 break-words">“{s.quote}”</blockquote>
      <p className="text-zinc-400 break-words">
        {s.report}, page {s.page}{s.checked ? '' : ' (scanned page: check the wording yourself)'}
      </p>
      {lines.length > 0 && (
        <>
          <p className="mt-1 text-zinc-300">
            {s.cuts ? 'Using this answer would cut' : 'About'} {lines.length} line{lines.length === 1 ? '' : 's'}, {money(s.amount)}:
          </p>
          <ul className="list-disc pl-5 text-zinc-200">
            {lines.slice(0, 6).map((l, i) => (
              <li key={i}>{l.line} <span className="text-zinc-400 tabular-nums">{money(l.amount)}</span></li>
            ))}
            {lines.length > 6 && <li className="text-zinc-400">and {lines.length - 6} more</li>}
          </ul>
        </>
      )}
      {sug && (
        <button type="button" disabled={done} onClick={() => onFill(sug)}
          className="mt-1.5 bg-sky-400 hover:bg-sky-300 text-zinc-950 font-semibold text-sm rounded-lg px-3.5 py-1 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-sky-200 disabled:bg-emerald-500/20 disabled:text-emerald-300 disabled:cursor-default">
          {done ? 'Added ✓' : 'Use this answer'}
        </button>
      )}
    </div>
  );
}

function Result({ r, onAnswer, onFill, onSet, otApproved, filled, onDownload, downloading }) {
  const v = r.variance;
  const claimed = r.claimed || 0;
  const rec = r.recommended ?? claimed;
  const cut = v != null && v < -0.005;
  const pct = claimed ? (Math.abs(v || 0) / claimed) * 100 : 0;
  const keep = claimed ? Math.max(0, Math.min(100, (rec / claimed) * 100)) : 100;
  const qs = r.questions || [];
  const nc = r.not_checked || [];
  const needs = r.needs || [];
  const ncLines = nc.reduce((s, g) => s + (g.lines || 0), 0);
  const ncAmount = nc.reduce((s, g) => s + (g.amount || 0), 0);
  const reports = r.from_reports || [];
  const looseReports = reports.filter((s) => !qs.includes(s.question));
  const fromNotes = Object.entries(r.from_notes || {});

  return (
    <section className="mt-6 bg-zinc-900 border border-zinc-800 rounded-2xl p-5 sm:p-6">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-xl font-bold text-zinc-100">{r.contractor || r.file || 'Result'}</h2>
        <span className="text-xs font-semibold text-sky-300 bg-sky-500/15 rounded-full px-3 py-0.5">{r.kind}</span>
      </div>
      <p className="text-zinc-400 text-sm mt-1 break-all">{r.file} · {r.lines} line{r.lines === 1 ? '' : 's'}</p>

      <div className="grid grid-cols-2 sm:grid-cols-[1fr_auto_1fr_auto] items-center gap-3 mt-5">
        <div>
          <p className="text-zinc-400 text-xs uppercase tracking-wide">Claimed</p>
          <p className="text-2xl font-bold text-zinc-100 tabular-nums">{money(r.claimed)}</p>
        </div>
        <span className="hidden sm:block text-zinc-400 text-xl" aria-hidden="true">→</span>
        <div>
          <p className="text-zinc-400 text-xs uppercase tracking-wide">GNC recommendation</p>
          <p className="text-2xl font-bold text-zinc-100 tabular-nums">{money(r.recommended)}</p>
        </div>
        <div className={`col-span-2 sm:col-span-1 sm:justify-self-end rounded-xl px-4 py-2 font-bold tabular-nums sm:text-right ${cut ? 'bg-orange-500/15 text-orange-300' : 'bg-emerald-500/15 text-emerald-300'}`}>
          {cut ? money(v) : 'No cut'}
          <span className="block text-xs font-medium">
            {cut ? `${pct < 0.1 ? 'under 0.1' : pct.toFixed(1)}% of the bill` : 'as billed'}
          </span>
        </div>
      </div>
      <div className="h-2 rounded-full bg-orange-500/20 overflow-hidden mt-4" title="Recommended as a share of claimed">
        <div className="h-full rounded-full bg-emerald-500" style={{ width: `${keep.toFixed(1)}%` }} />
      </div>
      <p className="text-zinc-400 text-xs mt-2">Amounts before O&amp;P and tax.{r.checked ? ` Checked: ${r.checked}` : ''}</p>

      <div className="flex flex-wrap gap-2 mt-3">
        {qs.length ? (
          <span className="text-sm rounded-full px-3 py-0.5 border border-amber-400/70 text-amber-300 bg-amber-400/10 font-semibold">{qs.length} to review</span>
        ) : (
          <span className="text-sm rounded-full px-3 py-0.5 text-emerald-300 bg-emerald-500/15">No questions left</span>
        )}
        {nc.length > 0 && (
          <span className="text-sm rounded-full px-3 py-0.5 border border-zinc-700 text-zinc-300 bg-zinc-800">{ncLines} line{ncLines === 1 ? '' : 's'} not checked · {money(ncAmount)}</span>
        )}
        {needs.length > 0 && (
          <span className="text-sm rounded-full px-3 py-0.5 border border-amber-700 text-amber-300 bg-amber-500/10">{needs.length} to check by hand</span>
        )}
      </div>

      {qs.length > 0 && (
        <div className="mt-5 rounded-xl border-2 border-amber-400 overflow-hidden">
          <div className="bg-amber-400 text-zinc-950 px-4 py-2.5 flex flex-wrap items-center gap-x-3 gap-y-1">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M9 11l3 3 8-8" /><path d="M20 12v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h9" />
            </svg>
            <h3 className="font-extrabold tracking-wider text-sm sm:text-base">REVIEW FOR CONSULTANT</h3>
            <span className="ml-auto text-sm font-bold bg-zinc-950/15 rounded-full px-2.5 py-0.5">
              {qs.length} question{qs.length === 1 ? '' : 's'}
            </span>
          </div>
          <div className="bg-zinc-900 px-4 sm:px-5 pb-2">
            <p className="text-zinc-300 text-sm pt-3">
              The tool can&apos;t see these on the bills. Answer in step 5, then click <b className="text-zinc-100">Run audit again</b>: your answers are applied.
            </p>
            <ol className="mt-1">
              {qs.map((q, j) => {
                const box = boxFor(q);
                const sug = suggestion(q);
                const done = sug && filled(sug);
                const h = (r.history || [])[j];
                const hSug = h?.fill?.lines ? { key: h.box, lines: h.fill.lines } : null;
                const hDone = h?.fill && (hSug ? filled(hSug) : otApproved === h.fill.value);
                return (
                  <li key={j} className="grid grid-cols-[32px_1fr] gap-3 py-4 border-t border-zinc-800 first:border-t-0">
                    <span className="w-7 h-7 rounded-full bg-amber-400 text-zinc-950 text-sm font-bold grid place-items-center">{j + 1}</span>
                    <div className="text-zinc-100 text-[15px] leading-7 max-w-[70ch]">
                      <QuestionText q={q} />
                      {(sug || box) && (
                        <div className="flex flex-wrap gap-2 mt-2.5">
                          {sug && (
                            <button type="button" disabled={done} onClick={() => onFill(sug)}
                              className="bg-amber-400 hover:bg-amber-300 text-zinc-950 font-semibold text-sm rounded-lg px-3.5 py-1.5 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-amber-200 disabled:bg-emerald-500/20 disabled:text-emerald-300 disabled:cursor-default">
                              {done ? 'Added ✓' : 'Use the suggested answer'}
                            </button>
                          )}
                          {box && (
                            <button type="button" onClick={() => onAnswer(box)}
                              className="border border-amber-400/70 text-amber-300 hover:bg-amber-400/10 font-semibold text-sm rounded-lg px-3.5 py-1.5 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-amber-200">
                              {box === 'backup' ? 'Add files →' : 'Answer →'}
                            </button>
                          )}
                        </div>
                      )}
                      {h && (
                        <div className="mt-3 rounded-r-lg border-l-[3px] border-emerald-500 bg-emerald-500/10 px-3 py-2 text-sm leading-6">
                          <span className="mr-2 text-[11px] font-extrabold uppercase tracking-wider text-emerald-400">Decided before</span>
                          <span className="text-zinc-200">{h.text}</span>
                          {h.fill && (
                            <div className="mt-1.5">
                              <button type="button" disabled={hDone}
                                onClick={() => (hSug ? onFill(hSug) : onSet(h.box, h.fill.value))}
                                className="bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-semibold text-sm rounded-lg px-3.5 py-1 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-emerald-200 disabled:bg-emerald-500/20 disabled:text-emerald-300 disabled:cursor-default">
                                {hDone ? 'Added ✓' : h.fill.value ? `Use this (${h.fill.value === 'yes' ? 'Yes' : 'No'})` : 'Use this'}
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                      {reports.filter((s) => s.question === q).map((s, k) => (
                        <FromReport key={k} s={s} onFill={onFill} filled={filled} />
                      ))}
                    </div>
                  </li>
                );
              })}
            </ol>
          </div>
        </div>
      )}

      {!qs.length && (
        <div className="mt-4 rounded-xl bg-emerald-500/10 text-emerald-300 p-4">
          <p className="font-semibold">✓ The tool has nothing more to ask on this bill.</p>
          {nc.length > 0 && <p className="text-sm mt-0.5">What it couldn&apos;t check is listed below: that part is yours to review.</p>}
        </div>
      )}

      {(looseReports.length > 0 || r.report_note) && (
        <div className="mt-4 rounded-xl border border-zinc-700 p-4">
          <p className="text-zinc-100 font-semibold">From the reports you uploaded</p>
          <p className="text-zinc-400 text-sm">Suggestions only: nothing is cut unless you use one. Check the page first.</p>
          {looseReports.map((s, k) => <FromReport key={k} s={s} onFill={onFill} filled={filled} />)}
          {r.report_note && <p className="text-zinc-300 text-sm mt-2">{r.report_note}</p>}
        </div>
      )}

      {fromNotes.length > 0 && (
        <div className="mt-4 rounded-xl border border-zinc-700 p-4">
          <p className="text-zinc-100 font-semibold">Taken from your notes</p>
          <p className="text-zinc-400 text-sm">Check these: the audit above used them.</p>
          <ul className="list-disc pl-5 text-sm text-zinc-200 mt-1 space-y-1">
            {fromNotes.map(([k, val]) => (
              <li key={k}><b>{NOTE_LABEL[k] || k}:</b> {String(val).replace(/\n/g, ' | ')}</li>
            ))}
          </ul>
        </div>
      )}

      {nc.length > 0 && <NotChecked groups={nc} open={!qs.length} />}

      {needs.length > 0 && (
        <div className="mt-4 rounded-xl border border-amber-800 bg-amber-950/60 p-4">
          <p className="text-amber-200 font-semibold">Check by hand</p>
          <ul className="list-disc pl-5 text-amber-100 text-sm mt-1 space-y-1">
            {needs.map((n, j) => <li key={j}>{n}</li>)}
          </ul>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3 mt-5">
        {r.download ? (
          <>
            <button
              onClick={() => onDownload(r)}
              disabled={downloading}
              className="inline-flex items-center gap-2 bg-emerald-500 hover:bg-emerald-400 text-black font-semibold px-5 py-2.5 rounded-lg transition-colors disabled:opacity-60 disabled:cursor-wait"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 4v12M7 11l5 5 5-5" /><path d="M4 20h16" /></svg>
              {downloading ? 'Downloading…' : 'Download audit workbook'}
            </button>
            <span className="text-zinc-400 text-sm break-all">{r.output}</span>
          </>
        ) : (
          <p className="text-zinc-400 text-sm">No workbook was written.</p>
        )}
      </div>
    </section>
  );
}

async function readError(res) {
  try {
    const data = await res.json();
    if (data?.error) return data.error;
  } catch { /* not JSON: nginx or a proxy answered */ }
  if (res.status === 413) return 'The files are too large to upload (300 MB at most). Upload fewer or smaller files.';
  if (res.status === 502 || res.status === 503) return 'The audit server is restarting or busy. Wait a minute and run the audit again.';
  if (res.status === 504) return 'The audit took too long. Try again, or upload the bill with less backup.';
  return `The audit server answered ${res.status}. Try again in a minute.`;
}

function CostAudit({ user, onLogout }) {
  const [bill, setBill] = useState([]);
  const [backup, setBackup] = useState([]);
  const [control, setControl] = useState([]);
  const [claim, setClaim] = useState('');
  const [title, setTitle] = useState('');
  const [emergencyEnd, setEmergencyEnd] = useState('');
  const [siteClose, setSiteClose] = useState('');
  const [otApproved, setOtApproved] = useState('');
  const [rateSheet, setRateSheet] = useState('');
  const [answers, setAnswers] = useState(Object.fromEntries(ANSWERS.map((a) => [a.key, ''])));
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState('');
  const [results, setResults] = useState([]);
  const [downloading, setDownloading] = useState('');
  const [flash, setFlash] = useState('');
  const refs = useRef({});
  const resultsRef = useRef(null);
  const running = useRef(false);

  useEffect(() => {
    if (!busy) return undefined;
    const t0 = Date.now();
    setElapsed(0);
    const id = setInterval(() => setElapsed(Math.round((Date.now() - t0) / 1000)), 1000);
    return () => clearInterval(id);
  }, [busy]);

  useEffect(() => {
    // a file dropped beside a box would otherwise open in the browser and lose the page
    const stop = (e) => e.preventDefault();
    window.addEventListener('dragover', stop);
    window.addEventListener('drop', stop);
    return () => {
      window.removeEventListener('dragover', stop);
      window.removeEventListener('drop', stop);
    };
  }, []);

  useEffect(() => {
    if (!flash) return undefined;
    const id = setTimeout(() => setFlash(''), 1800);
    return () => clearTimeout(id);
  }, [flash]);

  const call = async (path, options = {}) => {
    const token = localStorage.getItem('authToken');
    const res = await fetch(`${AUDIT_URL}${path}`, {
      ...options,
      headers: { ...(options.headers || {}), Authorization: `Bearer ${token || ''}` },
    });
    if (res.status === 401) {
      localStorage.removeItem('authToken');
      window.location.href = '/login?error=session_expired';
      throw new Error('Your sign-in has expired.');
    }
    return res;
  };

  const goTo = (key) => {
    const el = refs.current[key];
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setTimeout(() => el.querySelector?.('textarea,input,select')?.focus({ preventScroll: true }), 350);
    setFlash(key);
  };

  const filled = (sug) => {
    const have = answers[sug.key].split('\n').map((s) => s.trim());
    return sug.lines.every((l) => have.includes(l));
  };
  const fill = (sug) => {
    setAnswers((prev) => {
      const have = prev[sug.key].split('\n').map((s) => s.trim()).filter(Boolean);
      return { ...prev, [sug.key]: have.concat(sug.lines.filter((l) => !have.includes(l))).join('\n') };
    });
    goTo(sug.key);
  };

  const run = async (e) => {
    e.preventDefault();
    if (running.current) return;
    setError('');
    if (!bill.length) {
      setError("Add the contractor's estimate or invoice first (step 1).");
      return;
    }
    const fd = new FormData();
    bill.forEach((f) => fd.append('bill', f, f.name));
    backup.forEach((f) => fd.append('backup', f, f.name));
    control.forEach((f) => fd.append('control', f, f.name));
    fd.append('claim', claim);
    fd.append('title', title);
    fd.append('emergency_end', emergencyEnd);
    fd.append('site_close', siteClose);
    fd.append('ot_approved', otApproved);
    fd.append('rate_sheet_applies', rateSheet);
    ANSWERS.forEach((a) => fd.append(a.key, answers[a.key]));
    fd.append('notes', notes);
    running.current = true;
    setBusy(true);
    try {
      const res = await call('/api/audit', { method: 'POST', body: fd });
      if (!res.ok) throw new Error(await readError(res));
      const data = await res.json().catch(() => ({ error: 'The audit server sent an answer that could not be read. Try again.' }));
      if (data.error) throw new Error(data.error);
      if (!data.results?.length) throw new Error('Nothing could be audited from these files.');
      setResults(data.results);
      setTimeout(() => resultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
    } catch (err) {
      setError(err.message === 'Failed to fetch'
        ? "Couldn't reach the audit server. Check your connection and try again."
        : err.message || "Couldn't reach the audit server.");
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  const download = async (r) => {
    setDownloading(r.download);
    try {
      const res = await call(r.download);
      if (!res.ok) throw new Error(await readError(res));
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = r.output || 'GNC Audit DRAFT.xlsx';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setError(err.message);
    } finally {
      setDownloading('');
    }
  };

  const ring = (key) => (flash === key ? 'ring-2 ring-amber-400 rounded-xl' : '');
  const has = (v) => (v || '').trim().length > 0;

  return (
    <div className="min-h-screen bg-[#121214]">
      {/* Navbar */}
      <nav className="bg-black border-b border-zinc-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4">
          <div className="flex justify-between items-center">
            <div className="flex items-center gap-6">
              <Link to="/dashboard">
                <img
                  src="https://gncgroup.ca/wp-content/uploads/2025/02/gnc-logo.png"
                  alt="GNC Group Logo"
                  className="h-10 sm:h-12 w-auto"
                />
              </Link>
              <div className="hidden md:flex gap-4">
                <Link to="/dashboard" className="text-zinc-400 hover:text-zinc-100 font-medium transition-colors">
                  Dashboard
                </Link>
                <span className="text-zinc-100 font-medium">Cost Audit</span>
              </div>
            </div>
            <div className="flex items-center gap-4">
              <span className="text-sm text-zinc-400 hidden sm:block">{user.email}</span>
              <button
                onClick={onLogout}
                className="bg-zinc-800 hover:bg-zinc-700 text-zinc-100 px-4 py-2 rounded-lg font-medium transition-colors border border-zinc-700"
              >
                Logout
              </button>
            </div>
          </div>
        </div>
      </nav>

      <main className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-10">
        <div className="flex flex-wrap items-start gap-3 mb-8">
          <div className="flex-1 min-w-0">
            <h1 className="text-3xl font-bold text-zinc-100 mb-2">Cost Audit</h1>
            <p className="text-zinc-400">
              Drop in the contractor&apos;s bill and its backup, and get GNC&apos;s audit workbook to review.
            </p>
          </div>
          <span className="text-xs font-semibold tracking-wider text-zinc-300 border border-zinc-700 rounded-full px-3 py-1">DRAFT TOOL</span>
        </div>

        <form onSubmit={run} className="space-y-5" noValidate>
          <Step n={1} title="Contractor's estimate or invoice" hint="Xactimate estimate PDF, or a T&M invoice PDF. The tool works out which.">
            <DropZone accept=".pdf" files={bill} setFiles={setBill} onReject={setError} />
          </Step>
          <Step n={2} title="Backup" optional innerRef={(el) => { refs.current.backup = el; }}
            hint="Subtrade invoices, time sheets, the equipment log (PDF or Excel), daily field reports, an .esx sketch.">
            <DropZone accept=".pdf,.esx,.xls,.xlsx" files={backup} setFiles={setBackup} onReject={setError} flash={flash === 'backup'} />
          </Step>
          <Step n={3} title="GNC control estimate" optional hint="GNC's own estimate for the same job, used to check hours and lump sums.">
            <DropZone accept=".pdf" multiple={false} files={control} setFiles={setControl} onReject={setError} />
          </Step>

          <Step n={4} title="Claim details">
            <div className="grid gap-5 sm:grid-cols-3">
              <label className="block">
                <span className="text-zinc-100 font-semibold text-sm">Claim name</span>
                <input value={claim} onChange={(e) => setClaim(e.target.value)} placeholder="e.g. Jerome Wilson - GNC 2621BA" className={inputCls} />
              </label>
              <label className="block">
                <span className="text-zinc-100 font-semibold text-sm">Sheet title <span className="text-zinc-400 font-normal">(optional)</span></span>
                <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Name - Audit - Claim # - GNC File #" className={inputCls} />
              </label>
              <label ref={(el) => { refs.current.emergency_end = el; }} className={`block p-0.5 -m-0.5 transition ${ring('emergency_end')}`}>
                <span className="text-zinc-100 font-semibold text-sm">Emergency end date <span className="text-zinc-400 font-normal">(T&amp;M)</span></span>
                <input type="date" value={emergencyEnd} onChange={(e) => setEmergencyEnd(e.target.value)} className={`${inputCls} [color-scheme:dark]`} />
              </label>
            </div>
          </Step>

          <Step n={5} title="Answers to the tool's questions" optional id="answers"
            hint="What you know that isn't on the bills: site records, the policy, other bills. The tool doesn't guess these. It asks after the audit, and applies what you enter here when you run it again.">
            <div className="grid gap-5 sm:grid-cols-2">
              <label ref={(el) => { refs.current.site_close = el; }} className={`block p-0.5 -m-0.5 transition ${ring('site_close')}`}>
                <span className="text-zinc-100 font-semibold text-sm">Site accessible until {has(siteClose) && <span className="text-emerald-400">✓</span>}</span>
                <input value={siteClose} onChange={(e) => setSiteClose(e.target.value)} placeholder="e.g. 4:30 PM" className={inputCls} />
                <span className="text-zinc-400 text-xs">Hours on the time sheets after this time are cut.</span>
              </label>
              <label ref={(el) => { refs.current.ot_approved = el; }} className={`block p-0.5 -m-0.5 transition ${ring('ot_approved')}`}>
                <span className="text-zinc-100 font-semibold text-sm">After-hours work approved? {has(otApproved) && <span className="text-emerald-400">✓</span>}</span>
                <select value={otApproved} onChange={(e) => setOtApproved(e.target.value)} className={inputCls}>
                  <option value="">Not known: ask me</option>
                  <option value="yes">Yes: keep OT rates</option>
                  <option value="no">No: pay OT at the regular rate</option>
                </select>
              </label>
              <label ref={(el) => { refs.current.rate_sheet_applies = el; }} className={`block p-0.5 -m-0.5 transition ${ring('rate_sheet_applies')}`}>
                <span className="text-zinc-100 font-semibold text-sm">Agreed rate sheet applies to this claim? {has(rateSheet) && <span className="text-emerald-400">✓</span>}</span>
                <select value={rateSheet} onChange={(e) => setRateSheet(e.target.value)} className={inputCls}>
                  <option value="">Not known: ask me</option>
                  <option value="yes">Yes: use GNC&apos;s agreed rates</option>
                  <option value="no">No: ignore the sheet</option>
                </select>
                <span className="text-zinc-400 text-xs">Upload GNC&apos;s review of the contractor&apos;s rates with the backup files.</span>
              </label>
              {ANSWERS.map((a) => (
                <label key={a.key} ref={(el) => { refs.current[a.key] = el; }} className={`block p-0.5 -m-0.5 transition ${ring(a.key)}`}>
                  <span className="text-zinc-100 font-semibold text-sm">{a.label} {has(answers[a.key]) && <span className="text-emerald-400">✓</span>}</span>
                  <span className="block text-zinc-400 text-xs">{a.hint}</span>
                  <textarea
                    value={answers[a.key]}
                    onChange={(e) => setAnswers((prev) => ({ ...prev, [a.key]: e.target.value }))}
                    rows={a.rows}
                    className={inputCls}
                  />
                </label>
              ))}
            </div>
            <label className="block mt-5">
              <span className="text-zinc-100 font-semibold text-sm">Your notes <span className="text-zinc-400 font-normal">(optional)</span></span>
              <span className="block text-zinc-400 text-xs">
                Paste your site visit notes or the reasons from your emails, in plain English. They&apos;re turned into the
                answers above, and the workbook lists what was taken from them. Works only when bill reading is on.
              </span>
              <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={4} className={inputCls} />
            </label>
          </Step>

          <div className="sticky bottom-0 z-10 -mx-4 px-4 pt-6 pb-4 bg-gradient-to-t from-[#121214] via-[#121214]/95 to-transparent flex flex-wrap items-center gap-4">
            {error && (
              <div role="alert" className="w-full flex items-start gap-3 bg-red-950 border border-red-800 text-red-200 rounded-xl px-4 py-3">
                <span className="flex-1">{error}</span>
                <button type="button" onClick={() => setError('')} aria-label="Dismiss" className="text-red-300 hover:text-zinc-100 text-lg leading-none">×</button>
              </div>
            )}
            <button
              type="submit"
              disabled={busy}
              className="bg-white text-black font-semibold px-7 py-3 rounded-lg hover:bg-gray-200 transition-colors disabled:opacity-60 disabled:cursor-wait"
            >
              {busy ? 'Auditing…' : results.length ? 'Run audit again' : 'Run audit'}
            </button>
            {busy && (
              <div className="flex-1 min-w-[200px] flex items-center gap-3" role="status" aria-live="polite">
                <div className="flex-1 h-1.5 rounded-full bg-zinc-800 overflow-hidden">
                  <div className="h-full w-1/3 rounded-full bg-sky-400 animate-[audit-slide_1.3s_ease-in-out_infinite] motion-reduce:animate-none motion-reduce:w-full motion-reduce:opacity-50" />
                </div>
                <span className="text-zinc-400 text-sm tabular-nums">
                  {elapsed}s{elapsed > 20 ? ' · scanned pages can take a minute' : ''}
                </span>
              </div>
            )}
          </div>
        </form>

        <div ref={resultsRef} className={`scroll-mt-6 transition-opacity ${busy ? 'opacity-50' : ''}`} aria-live="polite">
          {results.map((r, i) => (
            <Result
              key={`${r.file}-${i}`}
              r={r}
              onAnswer={goTo}
              onFill={fill}
              onSet={(key, value) => { if (key === 'ot_approved') setOtApproved(value); goTo(key); }}
              otApproved={otApproved}
              filled={filled}
              onDownload={download}
              downloading={downloading === r.download}
            />
          ))}
        </div>

        <p className="text-gray-600 text-xs mt-10 text-center">
          Uploaded files are deleted as soon as the audit is done. Workbooks can be downloaded for an hour. Every result is a draft for the consultant.
        </p>
      </main>
      <style>{'@keyframes audit-slide{0%{transform:translateX(-100%)}100%{transform:translateX(300%)}}'}</style>
    </div>
  );
}

export default CostAudit;
