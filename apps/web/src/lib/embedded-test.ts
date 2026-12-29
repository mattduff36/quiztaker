import { createHash } from 'node:crypto';
import type { LearnerSnapshot } from '@quiztaker/core';

// Cornerstone can put several numbered questions inside one curriculum page.
// Scope the model to controls the helper actually observed, before adding memory.
export function focusEmbeddedTest(view: LearnerSnapshot, mode: string): LearnerSnapshot {
  if (mode !== 'quiz' || !view.url || !view.text || view.fields?.length || view.playback) return view;
  try {
    if (new URL(view.url).origin !== 'https://ipeople.csod.com') return view;
  } catch { return view; }
  const headings = [...view.text.matchAll(/\bQuestion\s+(\d{1,4})\s+of\s+(\d{1,4})\b/gi)];
  const first = headings[0];
  if (!first || (!view.choices?.length && !/mark for follow[- ]?up/i.test(view.text))) return view;
  const total = Number(first[2]);
  if (headings.some((h,i) => Number(h[2]) !== total || Number(h[1]) < 1 ||
      Number(h[1]) > total || Number(h[1]) !== Number(first[1]) + i)) return view;

  const normalize = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();
  const choices = (view.choices ?? []).filter(c => !/^(?:Q\d+:\s*)?mark for follow[- ]?up\b/i.test(c.name.trim()));
  const blocks = headings.map((h,i) => {
    const number = Number(h[1]);
    const body = view.text!.slice(h.index! + h[0].length, headings[i+1]?.index)
      .split(/\[Source:|Mark for follow[- ]?up/i)[0]!.trim();
    const lines = body.split('\n').map(normalize);
    const options = choices.filter(c => {
      const tag = /^Q(\d+):\s*/i.exec(c.name);
      if (tag) return Number(tag[1]) === number;
      // An unnumbered label is usable only when unique on the whole form.
      const label = normalize(c.name);
      return label && lines.slice(1).includes(label) && choices.filter(x => normalize(x.name) === label).length === 1;
    });
    return { number, body, options };
  });
  // The same bare label can appear under more than one heading.
  const ids = blocks.flatMap(b => b.options.map(c => c.id));
  for (const block of blocks) block.options = block.options.filter(c => ids.indexOf(c.id) === ids.lastIndexOf(c.id));
  const unresolved = blocks.some(b => !b.body || !b.options.length);
  const active = blocks.find(b => b.body && b.options.length && !b.options.some(c => c.checked));
  const lastVisible = blocks.at(-1)?.number === total;
  const buttons = (view.buttons ?? []).filter(b =>
    (lastVisible || !/^(?:submit|finish|end test)/i.test(b.name.trim())) &&
    /^(?:next(?: page| question)?|previous(?: page| question)?|save and continue|submit(?: test| answers)?|finish(?: test)?|end test|review(?: answers)?)$/i.test(b.name.trim()));
  if (!active) {
    // Do not invent a question from an orphan heading or an inaccessible frame.
    return { ...view, buttons: unresolved ? [] : buttons, choices: blocks.flatMap(b => b.options),
      text: 'Embedded test. Review checked answers and scroll within the test to see remaining questions. If controls are missing, use capture or report the blocker.\n' + view.text };
  }
  const stem = active.body.split('\n')[0]!.trim().slice(0,1000);
  const id = view.question?.id ?? createHash('sha256').update(JSON.stringify([view.url,active.number,total,stem])).digest('hex');
  return { ...view, buttons: [], choices: active.options,
    question: view.question ?? { id, number: active.number, total, stem },
    text: 'Embedded test. Work on the current question only. Check all applicable options together before moving on. Scroll if the prompt is incomplete.\nQuestion ' +
      active.number + ' of ' + total + '\n' + active.body + '\n' + view.text };
}
