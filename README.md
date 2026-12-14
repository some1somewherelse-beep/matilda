# Matilda

A fast reader for books, set texts and documents, named after Roald Dahl's Matilda, who read everything in sight. Matilda shows text one word at a time (rapid serial visual presentation, or RSVP) at 200 to 1,000 words a minute, with the eye held on one fixed letter so it never has to travel across a line.

It runs entirely in the browser. Books, progress and quotes are stored on your device in IndexedDB; nothing is uploaded unless you ask for an AI chapter summary.

## What it does

- **Reads well, not just fast.** A highlighted focus letter at a fixed point, natural pauses at commas, sentence ends and paragraph breaks, extra time for long words and names, an easing-in when you press read, and a short automatic step back when you resume.
- **Lets you look back.** Tap or press ← to go back a sentence. Pause to see the whole paragraph with your place marked, tap any word to restart from there, or select a word to look it up in the dictionary. Speed reading research is clear that losing the ability to re-read is what costs comprehension, so this is built into every control.
- **Set-text friendly.** Verse keeps its line breaks with a short rest at each line end. Imports strip margin line numbers (as in Emily Wilson's *Odyssey*), page numbers, running headers, footnote markers, ligatures and words split across lines.
- **Chapters everywhere.** Chapters come from the EPUB contents, PDF bookmarks or headings in the text. Jump to any chapter from the chapters panel, the library or the scrubber under the page, without reloading the book. Search the full text and jump to any match.
- **Notebook and essay export.** Press Q to save the current sentence with its book, chapter and printed page. Copy quotes with citations in MLA, Harvard or Chicago style, or export them to Word or Markdown.
- **AI help, free by default.** Five-sentence chapter summaries (one at a time or every chapter you've read in one go, exportable as revision notes), a character and theme tracker, a passage finder for essay themes (every quotation is checked word for word against the book), a three-question quiz, and a recap when you come back to a book. Choose Google Gemini with a free key (default), a free open-source Qwen model that runs entirely in your browser (WebGPU, works offline once downloaded), a model in the Ollama app on your computer, or Claude with your own key. Keys stay in your browser, and Settings can check a key works before you need it.
- **Skim, time boxes and sittings.** Skim headings and first sentences, set a time to finish a chapter or document and Matilda sets the speed, read for a set number of minutes, or jump back 15 seconds when your mind wanders. Each book remembers its own speed.
- **Look-up that knows the book.** Names show their earlier mentions, acronyms and defined terms show the document’s own definition, hard sentences can be said plainly, and any word can be traced through the whole book.
- **Ask the document.** Questions are answered from the document’s own words, and every reference is checked against the text.
- **Library that keeps track.** Finished books, a date slip for each book, today’s reading across every finish date, one line a day from your notebook, find anything across all your books, and a chapter journal.
- **Briefings, pasting and privacy for work.** Brief me gives the bottom line, actions and risks with checked quotations; Ctrl V on the shelf reads whatever you copied; any book can be kept on this device only, away from sync and cloud AI.
- **References done properly.** Edition details (translator, publisher, year) feed a Works Cited, reference list or bibliography, and quotes can be shared as image cards.
- **Essay help without AI.** Paste an essay to check every quotation against your copy of the book and add page references; your edition’s own footnotes are kept and shown on the page.
- **Key figures.** Every sum of money, percentage, date and count in a report, listed with its sentence and page.
- **Covers and shelves.** EPUB covers on the shelf and the book page, any picture as a cover, and shelves you name yourself.
- **Accessible.** Screen readers hear where you are and can read sentence by sentence; clickers, pedals and game controllers drive the reader.
- **Goals and a year in reading.** A kind weekly goal with calendar reminders, reading plans in your calendar, and a year-in-reading page.
- **Plays, first steps and chapter previews.** Speaker names above the word in plays with a Who speaks list, a self-ticking First steps card, and a look at the names and rare words before each chapter.
- **Essays and comparisons.** Plan an essay from saved quotes, compare two passages side by side, keep a want-to-read list, and see what changed between two versions of a document.
- **Pacing.** Rare words get a little longer, and an optional blink gap between sentences.
- **Words and exams.** A list of every word you look up with flashcard review and Anki export, and exam countdowns with a revision timetable.
- **Timeline of events.** Your own events and AI-built ones, each tied to the text, spoiler-free up to your place.
- **Character profiles.** First appearance, mentions by chapter, who they appear with, your notes and quotes, and an optional AI profile with every point quoted from the book.
- **Timed essay practice.** Exam-style questions, a quiet timer, quotation checks against the text, and AI feedback against AO1–AO3.
- **Email threads.** Pasted threads and .eml files are tidied into one section per message, oldest first.
- **Find my speed.** A one-minute reading test with three questions suggests a starting speed.
- **Reading plan.** Set a finish date and Matilda gives you a daily target in minutes at your speed, with today's progress on the page.
- **Listen along.** Your device's voice reads aloud while the words show, sentence by sentence.
- **Works offline, installs as an app, syncs.** Add Matilda to your home screen or dock and read with no connection. Sign in by emailed link to sync books, places and quotes across devices (Supabase), or move them with a backup file.
- **Study page (optional).** Switch it on in Settings for close-reading notes, an inline glossary, allusions, a metre view with stresses marked, two translations side by side, critical context, seminar briefs, theme tags for quotes, and spaced-repetition flashcards.
- **Your page, your way.** Twelve themes (two of them high contrast, chosen automatically when your device asks for more contrast), roomy spacing or left-aligned text, Calisto MT plus 20 popular typefaces, text size, one to three words at a time or a guided page that highlights words in place, adjustable pauses, rest reminders, hold-to-read on touch screens.
- **Imports** PDF, EPUB, Word (.docx), plain text (including Project Gutenberg files, with their licence text removed), Markdown, HTML, RTF, OpenDocument (.odt) and FB2, or pasted text. Kindle files need converting to EPUB first (Calibre does this for free).

## Keyboard

| Key | Action |
| --- | --- |
| Space | Read or pause |
| ← → | Back or forward a sentence |
| Shift ← → | Back or forward a word |
| R | Back 15 seconds |
| G | Skim: headings and first sentences |
| T | Finish in a set time |
| A | Ask a question about the document |
| P | Say the current sentence plainly |
| 1 2 3 4 | Save the sentence with a quick tag |
| I | Where am I (also read out by screen readers) |
| Page Down / Page Up | Read or pause / back a sentence (clickers and pedals) |
| ↑ ↓ | Faster or slower, by preset |
| [ ] | Previous or next chapter |
| F or / | Search the book, or go to a page |
| D | Look up the current word |
| C | Chapters and search |
| Q | Save the current sentence |
| B | Bookmark this place |
| L | Listen along on or off |
| S | Study this passage (study page on) |
| ? | Show shortcuts |
| Esc | Pause, close or go back |

On phones: tap the page to read or pause, swipe right to go back a sentence, swipe left to skip one.

## About the default font

Calisto MT is a Monotype typeface. Its licence doesn't allow serving it from a website, so Matilda asks the browser for the copy installed on your device (it ships with Microsoft Office on Windows and Mac) and falls back to Crimson Pro, a free old-style serif, if it isn't there.

## Development

```sh
npm install
npm run dev      # http://localhost:5173
npm test         # unit tests for the reading engine and text clean-up
npm run build    # static site in dist/
```

Built with Vite, React and TypeScript. PDF parsing uses pdf.js, EPUB and OpenDocument use JSZip, Word files use mammoth, summaries call Gemini's REST API, WebLLM, Ollama or the Anthropic TypeScript SDK, and definitions come from the free Dictionary API. The build is a static site, so it can be hosted free on GitHub Pages, Netlify, Vercel or Cloudflare Pages.

See [docs/RESEARCH.md](docs/RESEARCH.md) for the research behind the reading engine.
