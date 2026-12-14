import { keys } from 'idb-keyval';
import type { Allusion, ContextCard, Gloss, SeminarBrief, Tracker } from './ai';
import type { Quote } from './types';
import { getAi, getJournal, getPeople, getProgress, getQuizScores, getSummary, getTimeline, listQuotes, rawGet, type QuizScores } from './storage';
import type { PersonPoint, People } from './people';
import type { TimelineEvent } from './timeline';
import { wholePeople, wholeTimeline } from './spoilers';

/**
 * A revision pack: everything already saved for one book, gathered into one
 * document. No AI calls; sections with nothing in them are left out.
 */

export interface PackData {
  title: string;
  author?: string;
  chapters: string[];
  context?: ContextCard;
  summaries: (string | undefined)[];
  trackers: (Tracker | undefined)[];
  quotes: Quote[];
  glossary: Gloss[];
  allusions: Allusion[];
  seminars: { chapter: number; brief: SeminarBrief }[];
  scores: QuizScores;
  /** The reader's own chapter journal entries, by chapter. */
  journal?: Record<number, string>;
  /** Timeline events in book order: the reader's own and ones found by AI. */
  timeline?: { chapter: number; page?: string; text: string; mine: boolean }[];
  /** AI timeline events after the reader's place, left out so nothing is spoiled. */
  timelineHidden?: number;
  /** Character profiles: the reader's notes and AI profiles, by name. */
  people?: { name: string; note?: string; points?: PersonPoint[] }[];
  /** AI profiles written from further on than the reader's place, left out so nothing is spoiled. */
  peopleHidden?: number;
}

/**
 * Spoiler safety, as on screen: AI timeline events after the reader's place are left out unless they chose to see
 * the whole book; their own events always go in.
 */
export function packTimeline(events: TimelineEvent[], place: number, whole: boolean): { timeline: NonNullable<PackData['timeline']>; hidden: number } {
  const shown = whole ? events : events.filter((e) => e.source !== 'ai' || e.at <= place);
  return {
    timeline: shown.map((e) => ({ chapter: e.chapter, page: e.page, text: e.text, mine: e.source === 'mine' })),
    hidden: events.length - shown.length,
  };
}

/** Character notes for the pack: an AI profile written from further on than the reader's place is left out unless they chose the whole book. */
export function packPeople(people: People, place: number, whole: boolean): { people: NonNullable<PackData['people']>; hidden: number } {
  let hidden = 0;
  const out = Object.values(people.people)
    .map((x) => {
      const ahead = !!x.ai && !whole && x.ai.upTo > place + 1;
      if (ahead) hidden++;
      return { name: x.name, note: x.note, points: ahead ? undefined : x.ai?.points };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
  return { people: out, hidden };
}

export type Block =
  | { kind: 'h3'; text: string }
  | { kind: 'p'; text: string }
  | { kind: 'quote'; text: string; cite: string; note?: string }
  | { kind: 'li'; text: string }
  | { kind: 'term'; term: string; text: string };

export interface Section {
  heading: string;
  /** Written by AI: labelled as such in the pack. */
  ai: boolean;
  blocks: Block[];
}

export const AI_LABEL = 'Written by AI from the text. Check anything you quote or rely on.';

const byScope = (k: string) => {
  const [a, b] = k.split(':').map(Number);
  return a * 1e6 + (b || 0);
};

/** Read everything saved for a book on this device. */
export async function loadPackData(book: { id: string; title: string; author?: string; chapters: { title: string }[] }): Promise<PackData> {
  const all = (await keys()).map(String);
  const scoped = (kind: string) =>
    all
      .filter((k) => k.startsWith(`ai:${kind}:${book.id}:`))
      .map((k) => k.slice(`ai:${kind}:${book.id}:`.length))
      .sort((a, b) => byScope(a) - byScope(b));
  const n = book.chapters.length;
  const [context, summaries, trackers, quotes, glossLists, alluLists, seminars, scores, journal, timeline, people] = await Promise.all([
    getAi<ContextCard>('context', book.id, 'book'),
    Promise.all(Array.from({ length: n }, (_, i) => getSummary(book.id, i))),
    Promise.all(Array.from({ length: n }, (_, i) => getAi<Tracker>('tracker', book.id, i))),
    listQuotes().then((l) => l.filter((q) => q.bookId === book.id)),
    Promise.all(scoped('glossary').map((s) => rawGet<Gloss[]>(`ai:glossary:${book.id}:${s}`))),
    Promise.all(scoped('allusions').map((s) => rawGet<Allusion[]>(`ai:allusions:${book.id}:${s}`))),
    Promise.all(scoped('seminar').map(async (s) => ({ chapter: Number(s), brief: await rawGet<SeminarBrief>(`ai:seminar:${book.id}:${s}`) }))),
    getQuizScores(book.id),
    getJournal(book.id),
    getTimeline(book.id),
    getPeople(book.id),
  ]);
  const progress = await getProgress(book.id);
  const place = progress?.finishedAt ? Infinity : (progress?.index ?? 0);
  const tl = packTimeline(timeline.events, place, wholeTimeline.has(book.id));
  const ppl = packPeople(people, place, wholePeople.has(book.id));
  return {
    title: book.title,
    author: book.author,
    chapters: book.chapters.map((c) => c.title),
    context,
    summaries,
    trackers,
    quotes,
    glossary: glossLists.flatMap((g) => (Array.isArray(g) ? g : [])),
    allusions: alluLists.flatMap((a) => (Array.isArray(a) ? a : [])),
    seminars: seminars.filter((s): s is { chapter: number; brief: SeminarBrief } => !!s.brief && Number.isFinite(s.chapter)),
    scores,
    journal: journal.entries,
    timeline: tl.timeline,
    timelineHidden: tl.hidden,
    people: ppl.people,
    peopleHidden: ppl.hidden,
  };
}

const timelineNote = (n: number) =>
  `${n === 1 ? '1 later event found by AI is' : `${n} later events found by AI are`} left out, so nothing is spoiled. To include ${n === 1 ? 'it' : 'them'}, choose Show the whole book in the timeline.`;
const peopleNote = (n: number) =>
  `${n === 1 ? '1 AI profile was' : `${n} AI profiles were`} written from further on than your place, so ${n === 1 ? 'it’s' : 'they’re'} left out. To include ${n === 1 ? 'it' : 'them'}, tick Use the whole book on the character’s profile.`;

/** The pack's sections, in revision order. */
export function revisionPack(d: PackData): Section[] {
  const out: Section[] = [];

  if (d.context) {
    const c = d.context;
    out.push({
      heading: 'Critical context',
      ai: true,
      blocks: [
        { kind: 'h3', text: 'The author' },
        { kind: 'p', text: c.author },
        { kind: 'h3', text: 'The period' },
        { kind: 'p', text: c.period },
        { kind: 'h3', text: 'Reception' },
        { kind: 'p', text: c.reception },
        ...(c.schools?.length
          ? [{ kind: 'h3' as const, text: 'Critical approaches' }, ...c.schools.map((s) => ({ kind: 'term' as const, term: s.school, text: s.angle }))]
          : []),
      ],
    });
  }

  const chapterBlocks: Block[] = [];
  d.chapters.forEach((title, i) => {
    const s = d.summaries[i];
    const t = d.trackers[i];
    const people = t?.characters ?? [];
    const motifs = t?.motifs ?? [];
    if (!s && !people.length && !motifs.length) return;
    chapterBlocks.push({ kind: 'h3', text: title });
    if (s) chapterBlocks.push({ kind: 'p', text: s });
    if (people.length) chapterBlocks.push({ kind: 'p', text: `People: ${people.map((x) => `${x.name} (${x.note.replace(/\.$/, '')})`).join('; ')}.` });
    if (motifs.length)
      chapterBlocks.push({ kind: 'p', text: `Themes and motifs: ${motifs.map((x) => `${x.motif} (${x.note.replace(/\.$/, '')})`).join('; ')}.` });
  });
  if (chapterBlocks.length) out.push({ heading: 'Chapter by chapter', ai: true, blocks: chapterBlocks });

  const journalBlocks: Block[] = [];
  d.chapters.forEach((title, i) => {
    const j = d.journal?.[i]?.trim();
    if (!j) return;
    journalBlocks.push({ kind: 'h3', text: title }, ...j.split(/\n+/).map((t) => ({ kind: 'p' as const, text: t })));
  });
  if (journalBlocks.length) out.push({ heading: 'Your chapter journal', ai: false, blocks: journalBlocks });

  if (d.timeline?.length || d.timelineHidden) {
    const blocks: Block[] = [];
    const ai = (d.timeline ?? []).some((e) => !e.mine);
    let last = -1;
    for (const e of d.timeline ?? []) {
      if (e.chapter !== last) blocks.push({ kind: 'h3', text: d.chapters[e.chapter] ?? `Chapter ${e.chapter + 1}` });
      last = e.chapter;
      blocks.push({ kind: 'li', text: `${e.page ? `p. ${e.page}: ` : ''}${e.text}${ai && e.mine ? ' (yours)' : ''}` });
    }
    if (d.timelineHidden) blocks.push({ kind: 'p', text: timelineNote(d.timelineHidden) });
    out.push({ heading: 'Timeline of events', ai, blocks });
  }

  const people = (d.people ?? []).filter((x) => x.note?.trim() || x.points?.length);
  if (people.length || d.peopleHidden) {
    const blocks: Block[] = [];
    const LABEL = { role: 'Role', trait: 'Trait', change: 'How they change' };
    for (const x of people) {
      blocks.push({ kind: 'h3', text: x.name });
      for (const pt of x.points ?? []) {
        const where = [pt.chapter !== undefined ? d.chapters[pt.chapter] : '', pt.page ? `p. ${pt.page}` : ''].filter(Boolean).join(', ');
        blocks.push({ kind: 'li', text: `${LABEL[pt.kind]}: ${pt.text} “${pt.quote}”${where ? ` (${where})` : ''}` });
      }
      const note = x.note?.trim();
      if (note) note.split(/\n+/).forEach((t, i) => blocks.push({ kind: 'p', text: i ? t : `Your notes: ${t}` }));
    }
    if (d.peopleHidden) blocks.push({ kind: 'p', text: peopleNote(d.peopleHidden) });
    out.push({ heading: 'Characters', ai: people.some((x) => x.points?.length), blocks });
  }

  if (d.quotes.length) {
    // Oldest first within a theme reads in book order more often than not; a quote with several themes appears under each.
    const qs = [...d.quotes].sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity) || a.createdAt - b.createdAt);
    const tags = [...new Set(qs.flatMap((q) => q.tags ?? []))].sort((a, b) => a.localeCompare(b));
    const blocks: Block[] = [];
    const cite = (q: Quote) => [q.chapterTitle, q.page ? `p. ${q.page}` : '', q.lines ? `lines ${q.lines}` : ''].filter(Boolean).join(', ');
    const add = (q: Quote) => blocks.push({ kind: 'quote', text: q.text, cite: cite(q), note: q.note });
    for (const t of tags) {
      blocks.push({ kind: 'h3', text: t.charAt(0).toUpperCase() + t.slice(1) });
      qs.filter((q) => q.tags?.includes(t)).forEach(add);
    }
    const untagged = qs.filter((q) => !q.tags?.length);
    if (untagged.length) {
      if (tags.length) blocks.push({ kind: 'h3', text: 'Other quotations' });
      untagged.forEach(add);
    }
    out.push({ heading: 'Themes and quotations', ai: false, blocks });
  }

  if (d.glossary.length) {
    const seen = new Map<string, Gloss>();
    for (const g of d.glossary) {
      const k = g.term.trim().toLowerCase();
      if (k && !seen.has(k)) seen.set(k, g);
    }
    const sorted = [...seen.values()].sort((a, b) => a.term.localeCompare(b.term, undefined, { sensitivity: 'base' }));
    out.push({ heading: 'Glossary', ai: true, blocks: sorted.map((g) => ({ kind: 'term', term: g.term.trim(), text: g.meaning })) });
  }

  if (d.allusions.length) {
    const seen = new Set<string>();
    const blocks: Block[] = [];
    for (const a of d.allusions) {
      const k = a.quote.trim().toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k);
      blocks.push({ kind: 'term', term: `“${a.quote.trim()}”`, text: `${a.source}. ${a.explanation}` });
    }
    out.push({ heading: 'Allusions', ai: true, blocks });
  }

  const seminar = [...d.seminars].sort((a, b) => a.chapter - b.chapter).filter((s) => s.brief.questions?.length);
  if (seminar.length) {
    const blocks: Block[] = [];
    for (const s of seminar) {
      blocks.push({ kind: 'h3', text: d.chapters[s.chapter] ?? `Chapter ${s.chapter + 1}` });
      s.brief.questions.forEach((q) => blocks.push({ kind: 'li', text: q }));
    }
    out.push({ heading: 'Seminar questions', ai: true, blocks });
  }

  const low = Object.entries(d.scores)
    .map(([c, s]) => ({ c: Number(c), ...s }))
    .filter((s) => s.total > 0 && s.score / s.total < 0.67 && d.chapters[s.c] !== undefined)
    .sort((a, b) => a.c - b.c);
  if (low.length)
    out.push({
      heading: 'Chapters to revisit',
      ai: false,
      blocks: [
        { kind: 'p', text: 'Your last quiz score on these was low.' },
        ...low.map((s) => ({ kind: 'li' as const, text: `${d.chapters[s.c]}: ${s.score} of ${s.total}` })),
      ],
    });

  return out;
}

export function packMarkdown(d: PackData, sections = revisionPack(d)): string {
  const out = [`# ${d.title}${d.author ? `, ${d.author}` : ''}: revision pack`, ''];
  for (const s of sections) {
    out.push(`## ${s.heading}`, '');
    if (s.ai) out.push(`_${AI_LABEL}_`, '');
    let inList = false;
    for (const b of s.blocks) {
      if (inList && b.kind !== 'li') out.push('');
      inList = b.kind === 'li';
      if (b.kind === 'h3') out.push(`### ${b.text}`, '');
      else if (b.kind === 'p') out.push(b.text, '');
      else if (b.kind === 'li') out.push(`- ${b.text}`);
      else if (b.kind === 'term') out.push(`**${b.term}**: ${b.text}`, '');
      else {
        out.push(...b.text.split('\n').map((l) => `> ${l}`), '', b.cite, '');
        if (b.note) out.push(`Note: ${b.note}`, '');
      }
    }
    if (inList) out.push('');
  }
  return out.join('\n');
}

export async function packDocx(d: PackData, sections = revisionPack(d)): Promise<Blob> {
  const { Document, Packer, Paragraph, TextRun, HeadingLevel } = await import('docx');
  const children = [
    new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun({ text: d.title, italics: true }), new TextRun(d.author ? `, ${d.author}` : '')] }),
    new Paragraph({ children: [new TextRun({ text: 'Revision pack', size: 28 })] }),
  ];
  for (const s of sections) {
    children.push(new Paragraph({ text: s.heading, heading: HeadingLevel.HEADING_1 }));
    if (s.ai) children.push(new Paragraph({ children: [new TextRun({ text: AI_LABEL, italics: true, size: 18, color: '777777' })] }));
    for (const b of s.blocks) {
      if (b.kind === 'h3') children.push(new Paragraph({ text: b.text, heading: HeadingLevel.HEADING_2 }));
      else if (b.kind === 'p') children.push(new Paragraph({ spacing: { after: 160 }, children: [new TextRun(b.text)] }));
      else if (b.kind === 'li') children.push(new Paragraph({ bullet: { level: 0 }, children: [new TextRun(b.text)] }));
      else if (b.kind === 'term')
        children.push(new Paragraph({ spacing: { after: 120 }, children: [new TextRun({ text: `${b.term}: `, bold: true }), new TextRun(b.text)] }));
      else
        children.push(
          new Paragraph({ indent: { left: 720 }, spacing: { before: 160 }, children: [new TextRun(`“${b.text}”`)] }),
          new Paragraph({ indent: { left: 720 }, spacing: { after: b.note ? 60 : 160 }, children: [new TextRun({ text: `(${b.cite})`, size: 20 })] }),
          ...(b.note
            ? [new Paragraph({ indent: { left: 720 }, spacing: { after: 160 }, children: [new TextRun({ text: b.note, italics: true, size: 22 })] })]
            : []),
        );
    }
  }
  const doc = new Document({ styles: { default: { document: { run: { font: 'Calisto MT', size: 24 } } } }, sections: [{ children }] });
  return Packer.toBlob(doc);
}
