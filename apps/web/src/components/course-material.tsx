'use client';

import { useEffect, useRef, useState } from 'react';
import { readJsonResponse } from '@/lib/operations-readiness';

type PdfResource = { id: string; title: string };
type PdfDocument = PdfResource & { pageCount: number };
export type CoursePdfResult = { resources?: PdfResource[]; title?: string; pageCount?: number; truncated?: boolean; importedPages?: number };

const button = 'min-h-11 rounded-md border border-slate-300 px-3 text-sm font-semibold hover:bg-slate-50 disabled:opacity-50';

export function CourseMaterial({ helperId, sessionId, courseAvailable, runCourse }: {
  helperId: string;
  sessionId: string;
  courseAvailable: boolean;
  runCourse: (resourceId?: string) => Promise<CoursePdfResult>;
}) {
  const [open, setOpen] = useState(false);
  const [documents, setDocuments] = useState<PdfDocument[]>([]);
  const [resources, setResources] = useState<PdfResource[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [listError, setListError] = useState('');
  const [loading, setLoading] = useState(false);
  const lock = useRef(false);
  const active = useRef(true);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  useEffect(() => {
    if (!open) return;
    const abort = new AbortController();
    const query = new URLSearchParams({ helperId, sessionId });
    fetch('/api/operations/material?' + query, { cache: 'no-store', signal: abort.signal })
      .then(response => readJsonResponse<{ documents: PdfDocument[] }>(response, 'Could not load the saved PDFs.'))
      .then(value => { if (!abort.signal.aborted) setDocuments(value.documents); })
      .catch(reason => { if (!abort.signal.aborted) setListError(reason.message); })
      .finally(() => { if (!abort.signal.aborted) setLoading(false); });
    return () => abort.abort();
  }, [open, helperId, sessionId, revision]);

  function refreshDocuments() {
    setLoading(true);
    setListError('');
    setRevision(n => n + 1);
  }

  async function perform(label: string, action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true); setError(''); setStatus(label);
    try { await action(); }
    catch (reason) { if (active.current) { setError(reason instanceof Error ? reason.message : 'Could not add course material.'); setStatus(''); } }
    finally { lock.current = false; if (active.current) setBusy(false); }
  }

  async function upload(file: File) {
    const { readPdfPages } = await import('@/lib/read-pdf-pages');
    const pages = await readPdfPages(file, (number, total) => {
      if (!active.current) throw new Error('The selected session changed.');
      setStatus(`Reading page ${number} of ${total}…`);
    });
    if (!active.current) return;
    setStatus('Saving extracted text…');
    const title = file.name.slice(0, 200);
    const response = await fetch('/api/operations/material', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ helperId, sessionId, title, pages, source: 'upload' }) });
    await readJsonResponse(response, 'Could not save this PDF.');
    if (active.current) {
      const read = pages.filter(Boolean).length;
      setStatus(`Saved ${title}. Read text on ${read} of ${pages.length} pages.`);
      refreshDocuments();
    }
  }

  async function course(resource?: PdfResource) {
    const result = await runCourse(resource?.id);
    if (!active.current) return;
    if (!resource) {
      if (!Array.isArray(result.resources)) throw new Error('The helper did not return a list of PDFs.');
      setResources(result.resources);
      setStatus(result.resources.length ? 'Choose a PDF to import.' : 'No PDF links were found on this course page. You can upload a PDF from your device.');
    } else {
      if (!result.importedPages) throw new Error('The helper did not confirm any imported pages.');
      setStatus(`Saved ${result.title || resource.title}. Read text on ${result.importedPages} of ${result.pageCount} pages.${result.truncated ? ' Some text exceeded the import limits.' : ''}`);
      refreshDocuments();
    }
  }

  return <details className="border-t border-slate-200" onToggle={e => {
    setOpen(e.currentTarget.open);
    if (e.currentTarget.open) refreshDocuments();
  }}>
    <summary className="min-h-11 cursor-pointer content-center text-sm font-semibold text-slate-800">Add PDF study material</summary>
    <div className="space-y-3 pb-3">
      <div className="flex flex-wrap gap-2">
        <button type="button" className={button} disabled={busy} onClick={() => fileInput.current?.click()}>Upload a PDF</button>
        <input ref={fileInput} type="file" hidden accept=".pdf,application/pdf" onChange={e => {
          const file = e.target.files?.[0]; e.target.value = '';
          if (file) void perform('Opening PDF…', () => upload(file));
        }}/>
        <button type="button" className={button} disabled={busy || !courseAvailable} onClick={() => void perform('Checking the course page for PDFs…', () => course())}>Find PDFs on course page</button>
      </div>
      {resources?.length ? <ul className="divide-y divide-slate-200">{resources.map(resource => <li key={resource.id} className="flex items-center justify-between gap-3 py-1">
        <span className="break-words text-sm">{resource.title}</span><button type="button" aria-label={`Import ${resource.title}`} className={button} disabled={busy || !courseAvailable} onClick={() => void perform('Importing PDF from the course…', () => course(resource))}>Import</button>
      </li>)}</ul> : null}
      {status && <p role="status" className="text-sm text-slate-700">{status}</p>}
      {error && <p role="alert" className="text-sm text-rose-800">{error}</p>}
      {listError ? <p role="alert" className="text-sm text-rose-800">{listError} <button type="button" className="underline" onClick={refreshDocuments}>Retry</button></p>
        : loading ? <p role="status" className="text-sm text-slate-600">Loading saved PDFs…</p>
        : documents.length > 0 && <div><h3 className="font-semibold text-sm">Saved PDFs</h3><ul className="mt-1 space-y-1 text-sm">{documents.map(doc => <li key={doc.id} className="break-words">{doc.title} · {doc.pageCount} {doc.pageCount === 1 ? 'page' : 'pages'}</li>)}</ul></div>}
    </div>
  </details>;
}
