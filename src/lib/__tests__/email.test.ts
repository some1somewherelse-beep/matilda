import { describe, expect, it } from 'vitest';
import {
  cleanSubject,
  cutSignature,
  detectThread,
  emlBook,
  formatWhen,
  htmlToText,
  parseEmailDate,
  parseEml,
  personName,
  splitThread,
  threadBook,
  zoneOffset,
} from '../email';
import { importFile, pastedBook } from '../importers';

const NOW = new Date(2024, 11, 14).getTime();

const OUTLOOK = `Hi Priya,

Thursday at 2 works for me. I'll book a room and send the agenda round.

Kind regards
Tom

Tom Baker
Senior Analyst | Northwind Ltd
T: 020 7946 0000 | M: 07700 900123
www.northwind.example

This email and any attachments are confidential and may be privileged. If you are not the intended recipient, please notify the sender immediately and delete it from your system.

From: Priya Shah <priya.shah@contoso.example>
Sent: Tuesday, 3 December 2024 09:14
To: Tom Baker <tom.baker@northwind.example>
Cc: Ann Lee <ann.lee@northwind.example>
Subject: RE: Quarterly report

CAUTION: This email originated from outside of the organisation. Do not click links or open attachments unless you recognise the sender and know the content is safe.

Hi Tom,

Thanks for the draft. Could we go through section 4 together? I have questions about the regional figures.

Best,
Priya

Sent from my iPhone

-----Original Message-----
From: Tom Baker <tom.baker@northwind.example>
Sent: Monday, 2 December 2024 17:02
To: Priya Shah <priya.shah@contoso.example>
Subject: Quarterly report

Hi Priya,

Please find the draft quarterly report attached. The summary is on page 2.

Many thanks,
Tom
`;

const GMAIL = `Lovely, see you on Friday then.

Sam

On Wed, 4 Dec 2024 at 18:30, Jo Rivers <jo.rivers@example.org> wrote:

> Friday at the Crown suits me. Shall we say seven?
>
> Cheers,
> Jo
>
> On Wed, 4 Dec 2024 at 10:05, Sam Field <sam.field@example.org> wrote:
>
>> Are you free for a drink this week? Thursday or Friday would be best for
>> me.
>>
>> Sam
>>
`;

const APPLE = `Yes, that's the one I meant. The second edition has the better notes.

Sent from my iPhone

> On 5 Dec 2024, at 21:47, Alex Moore <alex.moore@example.net> wrote:
>
> Do you mean the Penguin edition? The one with the blue cover?
>
>> On 5 Dec 2024, at 20:12, Kim Lowe <kim.lowe@example.net> wrote:
>>
>> Which edition of Middlemarch should I buy for the seminar?
>>
>> Sent from my iPad
`;

const US_GMAIL = `Great, thanks.

On Tue, Dec 3, 2024 at 9:14 AM Priya Shah <priya.shah@example.com>
wrote:

> Here are the slides.
>
> On Mon, Dec 2, 2024 at 4:45 PM Tom Baker <tom@example.com> wrote:
>
>> Could you send me the slides?
`;

describe('splitThread: Outlook', () => {
  const t = splitThread(OUTLOOK)!;
  it('finds every message, oldest first', () => {
    expect(t.messages.map((m) => m.from)).toEqual(['Tom Baker', 'Priya Shah', 'Tom Baker']);
    expect(t.messages[2].latest).toBe(true);
  });
  it('takes the subject without RE:', () => expect(t.subject).toBe('Quarterly report'));
  it('removes signatures, disclaimers, banners and "Sent from my iPhone"', () => {
    const all = t.messages.map((m) => m.body).join('\n');
    expect(all).not.toMatch(/Senior Analyst|020 7946|intended recipient|originated from outside|Sent from my iPhone|Original Message|Subject:/);
    expect(t.messages[2].body).toBe("Hi Priya,\n\nThursday at 2 works for me. I'll book a room and send the agenda round.\n\nKind regards\nTom");
    expect(t.messages[1].body).toMatch(/^Hi Tom,\n\nThanks for the draft.*\n\nBest,\nPriya$/s);
  });
  it('titles sections with the sender and time', () => {
    const b = threadBook(t, undefined, NOW);
    expect(b.title).toBe('Quarterly report');
    expect(b.chapters.map((c) => c.title)).toEqual(['Tom Baker, Mon 2 Dec, 17:02', 'Priya Shah, Tue 3 Dec, 09:14', 'Tom Baker, latest message']);
  });
  it('counts the messages', () => expect(detectThread(OUTLOOK)).toBe(3));
});

describe('splitThread: Gmail and Apple Mail quoting', () => {
  it('unpicks nested ">" quotes from Gmail', () => {
    const t = splitThread(GMAIL)!;
    expect(t.messages.map((m) => m.from)).toEqual(['Sam Field', 'Jo Rivers', 'Sam Field']);
    expect(t.messages[0].body).toBe('Are you free for a drink this week? Thursday or Friday would be best for\nme.\n\nSam');
    expect(t.messages[1].body).toBe('Friday at the Crown suits me. Shall we say seven?\n\nCheers,\nJo');
    expect(t.subject).toBe('');
    expect(threadBook(t, undefined, NOW).title).toBe('Emails with Sam Field and Jo Rivers');
  });
  it('reads Apple Mail, where the "wrote:" line is quoted too', () => {
    const t = splitThread(APPLE)!;
    expect(t.messages.map((m) => m.from)).toEqual(['Kim Lowe', 'Alex Moore', '']);
    expect(t.messages[0].body).toBe('Which edition of Middlemarch should I buy for the seminar?');
    expect(t.messages[2].body).not.toMatch(/Sent from/);
    expect(threadBook(t, undefined, NOW).chapters.map((c) => c.title)).toEqual([
      'Kim Lowe, Thu 5 Dec, 20:12',
      'Alex Moore, Thu 5 Dec, 21:47',
      'Latest message',
    ]);
  });
  it('reads a "wrote:" line wrapped over two lines, with American dates', () => {
    const t = splitThread(US_GMAIL)!;
    expect(t.messages.map((m) => [m.from, m.body])).toEqual([
      ['Tom Baker', 'Could you send me the slides?'],
      ['Priya Shah', 'Here are the slides.'],
      ['', 'Great, thanks.'],
    ]);
    expect(formatWhen(t.messages[1].when!, NOW)).toBe('Tue 3 Dec, 09:14');
  });
  it('reads Gmail copied from the page, where quotes lose their ">"', () => {
    const text = GMAIL.replace(/^>+ ?/gm, '');
    expect(splitThread(text)!.messages.map((m) => m.from)).toEqual(['Sam Field', 'Jo Rivers', 'Sam Field']);
  });
});

describe('splitThread: forwards and ordering', () => {
  it('reads a Gmail forward, with a note above it', () => {
    const text = `Priya, see below. Can you pick this up?

---------- Forwarded message ---------
From: Facilities <facilities@example.com>
Date: Mon, 9 Dec 2024 at 08:00
Subject: Office closure over Christmas
To: All staff <staff@example.com>

The office will close on 24 December and reopen on 2 January.
`;
    const t = splitThread(text)!;
    expect(t.subject).toBe('Office closure over Christmas');
    expect(t.messages.map((m) => m.from)).toEqual(['Facilities', '']);
  });
  it('reads an Apple Mail forward, with seconds and a zone in the date', () => {
    const text = `FYI

Begin forwarded message:

From: Kim Lowe <kim.lowe@example.net>
Subject: Fwd: FW: Reading list
Date: 3 December 2024 at 09:14:22 GMT
To: Alex Moore <alex.moore@example.net>

Here’s the reading list for next term.`;
    const t = splitThread(text)!;
    expect(t.subject).toBe('Reading list');
    expect(t.messages[0].when).toBe(Date.UTC(2024, 11, 3, 9, 14, 22));
  });
  it('sorts by date when every date can be read, even out of order', () => {
    const text = `From: B <b@example.com>
Sent: 05 December 2024 10:00
To: A <a@example.com>
Subject: Plan

Second.

From: C <c@example.com>
Sent: 06 December 2024 10:00
To: A <a@example.com>
Subject: Plan

Third.

From: A <a@example.com>
Sent: 04 December 2024 10:00
To: B <b@example.com>
Subject: Plan

First.`;
    expect(splitThread(text)!.messages.map((m) => m.body)).toEqual(['First.', 'Second.', 'Third.']);
  });
  it('reverses the order found when a date can’t be read', () => {
    const text = `From: B <b@example.com>
Sent: Yesterday 10:00
To: A <a@example.com>
Subject: Plan

Second.

From: A <a@example.com>
Sent: Monday 09:00
To: B <b@example.com>
Subject: Plan

First.`;
    expect(splitThread(text)!.messages.map((m) => m.body)).toEqual(['First.', 'Second.']);
    expect(threadBook(splitThread(text)!, undefined, NOW).chapters[0].title).toBe('A, Monday 09:00');
  });
  it('keeps one copy of a message repeated in the thread', () => {
    const msg = `From: A <a@example.com>\nSent: 04 December 2024 10:00\nTo: B <b@example.com>\nSubject: Plan\n\nFirst.\n\n`;
    const text = `Reply.\n\n${msg}${msg}`;
    expect(splitThread(text)!.messages.map((m) => m.body)).toEqual(['First.', 'Reply.']);
  });
  it('drops an inline quote that repeats an earlier message, but keeps one that doesn’t', () => {
    const text = `> Could we meet on Thursday?

Yes, Thursday is fine.

> Bring the minutes

Will do.

From: A <a@example.com>
Sent: 04 December 2024 10:00
To: B <b@example.com>
Subject: Meeting

Could we meet on Thursday?`;
    const t = splitThread(text)!;
    expect(t.messages[1].body).toBe('Yes, Thursday is fine.\n\nBring the minutes\n\nWill do.');
  });
});

describe('splitThread: leaves other text alone', () => {
  it('needs at least two messages', () => {
    expect(splitThread('Just a note.\n\nWith two paragraphs.')).toBeNull();
    expect(splitThread('From: A <a@example.com>\nSent: 04 December 2024 10:00\nTo: B <b@example.com>\nSubject: Plan\n\nOnly one message.')).toBeNull();
    expect(detectThread('Hello')).toBe(0);
  });
  it('ignores a story with "wrote:" in it', () => {
    const text = 'On the 3rd of May, 1850, my father wrote:\n\nDear son, the harvest has failed.\n\nOn Tuesday, she wrote:\n\nNothing more.';
    expect(splitThread(text)).toBeNull();
  });
  it('ignores a letter with a "Date:" line', () => {
    expect(splitThread('Date: 4 May\n\nDear Sir,\n\nFrom: the committee\n\nWe write to say…')).toBeNull();
  });
});

describe('signatures', () => {
  it('cuts the block after a sign-off, keeping the name', () => {
    expect(cutSignature(['Text.', '', 'Best regards,', '', 'Jane Doe', 'Head of Policy', 'Example Trust', '+44 20 7946 0001'])).toEqual([
      'Text.',
      '',
      'Best regards,',
      'Jane Doe',
    ]);
    expect(cutSignature(['Text.', 'Cheers, Jo', 'Jo Rivers | Designer'])).toEqual(['Text.', 'Cheers, Jo']);
    expect(cutSignature(['Text.', '-- ', 'Jo Rivers', 'jo@example.org'])).toEqual(['Text.']);
  });
  it('cuts nothing when a lot, or real writing, follows', () => {
    const many = ['Thanks,', ...Array.from({ length: 9 }, (_, i) => `Line ${i}`)];
    expect(cutSignature(many)).toEqual(many);
    const prose = ['Hi Tom,', '', 'Thanks!', '', 'Can you send the report by Friday? I need it for the board.', '', 'Priya'];
    expect(cutSignature(prose)).toEqual(prose);
    const thanksFor = ['Thanks for the update', 'Jo Rivers', 'Designer'];
    expect(cutSignature(thanksFor)).toEqual(thanksFor);
  });
});

describe('names, subjects and dates', () => {
  it('reads sender names', () => {
    expect(personName('Priya Shah <priya@example.com>')).toBe('Priya Shah');
    expect(personName('"Shah, Priya" <priya@example.com>')).toBe('Priya Shah');
    expect(personName('Priya Shah [mailto:priya@example.com]')).toBe('Priya Shah');
    expect(personName('priya@example.com')).toBe('priya@example.com');
  });
  it('cleans subjects', () => {
    expect(cleanSubject('RE: FW: Fwd: Quarterly report')).toBe('Quarterly report');
    expect(cleanSubject('[EXTERNAL] RE: Budget')).toBe('Budget');
    expect(cleanSubject('Re[2]: Budget')).toBe('Budget');
  });
  it('reads dates as mail apps write them', () => {
    const at = new Date(2024, 11, 3, 9, 14).getTime();
    for (const s of [
      'Tuesday, 3 December 2024 09:14',
      'Tuesday, December 3, 2024 9:14 AM',
      'Tue, 3 Dec 2024 at 09:14',
      'Tue, Dec 3, 2024 at 9:14 AM',
      '3 Dec 2024, at 09:14',
      '03/12/2024 09:14',
      '2024-12-03 09:14',
      '3rd December 2024 9.14am',
    ])
      expect(parseEmailDate(s), s).toBe(at);
    expect(parseEmailDate('Tue, 3 Dec 2024 09:14:00 +0100')).toBe(Date.UTC(2024, 11, 3, 8, 14));
    expect(parseEmailDate('12/25/2024 2:30 PM')).toBe(new Date(2024, 11, 25, 14, 30).getTime());
    expect(parseEmailDate('Yesterday')).toBeUndefined();
  });
  it('adds the year only when it isn’t this year', () => {
    expect(formatWhen(new Date(2023, 0, 9, 7, 5).getTime(), NOW)).toBe('Mon 9 Jan 2023, 07:05');
  });
});

describe('pasting and importing', () => {
  const o = { removeLineNumbers: true, removeFootnoteMarkers: true };
  it('tidies a pasted thread into sections', () => {
    const b = pastedBook(OUTLOOK, '<p>whatever the mail app put here</p>', o);
    expect(b.title).toBe('Quarterly report');
    expect(b.chapters.length).toBe(3);
    expect(b.chapters[0].title).toMatch(/^Tom Baker, Mon 2 Dec/);
  });
  it('leaves a thread as it is when asked', () => {
    const b = pastedBook(OUTLOOK, undefined, o, '', false);
    expect(b.chapters.length).toBe(1);
    expect(b.chapters[0].paras.map((p) => p.text).join(' ')).toMatch(/Senior Analyst/);
  });
  it('keeps a typed title', () => expect(pastedBook(OUTLOOK, undefined, o, 'Report emails').title).toBe('Report emails'));
  it('tidies a thread saved as a text file', async () => {
    const b = await importFile(new File([GMAIL], 'drinks.txt'), o);
    expect(b.title).toBe('drinks');
    expect(b.chapters.map((c) => c.title.split(',')[0])).toEqual(['Sam Field', 'Jo Rivers', 'Sam Field']);
  });
});

const EML_PLAIN = `Return-Path: <tom.baker@northwind.example>
From: =?UTF-8?Q?Tom_Baker?= <tom.baker@northwind.example>
To: Priya Shah <priya.shah@contoso.example>
Subject: =?UTF-8?B?UmU6IENhZsOpIG1lZXRpbmc=?=
Date: Tue, 3 Dec 2024 09:14:00 +0000
MIME-Version: 1.0
Content-Type: text/plain; charset="utf-8"
Content-Transfer-Encoding: quoted-printable

Hi Priya,

The caf=C3=A9 on the corner is fine. See you at ten.

Kind regards
Tom

Tom Baker | Northwind Ltd
`;

const EML_MULTI = `From: Kim Lowe <kim.lowe@example.net>
To: Alex Moore <alex.moore@example.net>
Subject: Seminar notes
Date: Thu, 5 Dec 2024 20:12:00 +0000
MIME-Version: 1.0
Content-Type: multipart/mixed; boundary="outer"

--outer
Content-Type: multipart/alternative; boundary="inner"

--inner
Content-Type: text/html; charset=utf-8
Content-Transfer-Encoding: base64

${btoa('<html><body><p>Notes for <b>Thursday</b> &amp; Friday.</p><p>Chapter one<br>Chapter two</p></body></html>')}
--inner--
--outer
Content-Type: application/pdf; name="notes.pdf"
Content-Disposition: attachment; filename="notes.pdf"
Content-Transfer-Encoding: base64

JVBERi0xLjQK
--outer--
`;

describe('.eml files', () => {
  it('reads a single message with its headers', () => {
    const { headers, text } = parseEml(EML_PLAIN);
    expect(headers.subject).toBe('Re: Café meeting');
    expect(text).toMatch(/café on the corner/);
    const b = emlBook(EML_PLAIN, 'message', NOW);
    expect(b.title).toBe('Café meeting');
    expect(b.author).toBe('Tom Baker');
    expect(b.chapters.length).toBe(1);
    expect(b.chapters[0].title).toBe(`Tom Baker, ${formatWhen(Date.UTC(2024, 11, 3, 9, 14), NOW)}`);
    expect(b.chapters[0].paras.map((p) => p.text)).toEqual(['Hi Priya,', 'The café on the corner is fine. See you at ten.', 'Kind regards Tom']);
  });
  it('reads an HTML body inside multipart, skipping attachments', () => {
    const b = emlBook(EML_MULTI, 'message', NOW);
    expect(b.title).toBe('Seminar notes');
    expect(b.chapters[0].paras.map((p) => p.text)).toEqual(['Notes for Thursday & Friday.', 'Chapter one Chapter two']);
  });
  it('splits a saved reply into its thread, the file’s own header giving the newest message', () => {
    const raw = `From: Sam Field <sam.field@example.org>\nSubject: Re: Drinks\nDate: Thu, 5 Dec 2024 08:00:00 +0000\n\n${GMAIL}`;
    const b = emlBook(raw, 'message', NOW);
    expect(b.title).toBe('Drinks');
    expect(b.chapters.map((c) => c.title.split(',')[0])).toEqual(['Sam Field', 'Jo Rivers', 'Sam Field']);
  });
  it('imports through importFile', async () => {
    const o = { removeLineNumbers: true, removeFootnoteMarkers: true };
    const b = await importFile(new File([EML_PLAIN], 'cafe.eml'), o);
    expect(b.format).toBe('eml');
    expect(b.title).toBe('Café meeting');
  });
  it('turns simple HTML into text with quotes marked', () => {
    expect(htmlToText('<div>Hi&nbsp;there</div><blockquote><p>Earlier</p><p>words</p></blockquote>')).toBe('Hi there\n\n> Earlier\n>\n> words');
  });
});

describe('more mail apps and false alarms', () => {
  it('leaves a memo alone', () => {
    expect(splitThread('MEMORANDUM\n\nTo: All staff\nFrom: Head of HR\nDate: 3 December 2024\nSubject: Leave\n\nPlease book your leave by Friday.')).toBeNull();
    expect(splitThread('MEMO\n\nFrom: Head of HR\nDate: 3 December 2024\nTo: All staff\n\nPlease book your leave by Friday.')).toBeNull();
  });
  it('reads Outlook on the web, with a line of underscores and a two-part disclaimer', () => {
    const text = `Done, thanks.

________________________________
From: Shah, Priya <priya.shah@contoso.example>
Sent: 03 December 2024 09:14
To: Baker, Tom <tom.baker@northwind.example>; Lee, Ann <ann.lee@northwind.example>;
Okafor, Chidi <chidi@northwind.example>
Subject: [EXTERNAL] RE: Budget

[EXTERNAL]

You don't often get email from priya.shah@contoso.example. Learn why this is important

Please sign the attached form.

Thanks,
Priya

CONFIDENTIALITY NOTICE:

This message is confidential and intended solely for the addressee. If you have received it in error, please tell us and delete it.`;
    const t = splitThread(text)!;
    expect(t.subject).toBe('Budget');
    expect(t.messages.map((m) => [m.from, m.body])).toEqual([
      ['Priya Shah', 'Please sign the attached form.\n\nThanks,\nPriya'],
      ['', 'Done, thanks.'],
    ]);
  });
  it('reads Outlook for iOS dates with seconds', () => {
    const text = `Fine by me.\n\nGet Outlook for iOS\n\nFrom: Jo Rivers <jo@example.org>\nSent: Wednesday, December 4, 2024 6:30:05 PM\nTo: Sam Field <sam@example.org>\nSubject: Re: Drinks\n\nSeven at the Crown?`;
    const t = splitThread(text)!;
    expect(t.messages[0].when).toBe(new Date(2024, 11, 4, 18, 30).getTime());
    expect(t.messages[1].body).toBe('Fine by me.');
  });
  it('turns a reversed name in a "wrote:" line round', () => {
    const t = splitThread('Yes.\n\nOn Tue, 3 Dec 2024 at 09:14, Shah, Priya <priya@example.com> wrote:\n> Shall we?')!;
    expect(t.messages[0].from).toBe('Priya Shah');
  });
  it('is quick on a long text that isn’t a thread', () => {
    const para = 'It is a truth universally acknowledged, that a single man in possession of a good fortune, must be in want of a wife. She wrote: no.\n\n';
    const text = para.repeat(5000);
    const start = performance.now();
    expect(splitThread(text)).toBeNull();
    expect(performance.now() - start).toBeLessThan(1000);
  });
});

describe('time zones in saved emails', () => {
  // Lucía, in Madrid (+0100), replies to Devendra; her mail app wrote the quoted line in her own time.
  const raw = `From: =?iso-8859-1?Q?Luc=EDa_Montes?= <lucia.montes@example.com>
To: Devendra Rao <dev.rao@example.net>
Subject: Re: Proof-reading
Date: Sat, 12 Dec 2026 12:02:44 +0100

Hi Dev,

Yes, the 3pm slot is fine. I'll bring the printed proofs.

Cheers,
Lucía

On Sat, 12 Dec 2026 at 11:20, Devendra Rao <dev.rao@example.net> wrote:

> Hello Lucía,
>
> Can we move Monday's proof-reading session to 3pm?
>
> Thanks,
> Dev
`;
  it('reads quoted dates in the zone of the email’s own date, so the reply comes after the question', () => {
    const b = emlBook(raw, 'message', NOW);
    expect(b.chapters.map((c) => c.title.split(',')[0])).toEqual(['Devendra Rao', 'Lucía Montes']);
    expect(b.chapters[0].title).toBe(`Devendra Rao, ${formatWhen(Date.UTC(2026, 11, 12, 10, 20), NOW)}`);
    expect(b.chapters[1].title).toBe(`Lucía Montes, ${formatWhen(Date.UTC(2026, 11, 12, 11, 2), NOW)}`);
  });
  it('keeps the saved message last even when a quoted date says otherwise', () => {
    const odd = raw.replace('at 11:20', 'at 14:20');
    expect(emlBook(odd, 'message', NOW).chapters.map((c) => c.title.split(',')[0])).toEqual(['Devendra Rao', 'Lucía Montes']);
  });
  it('reads zone offsets', () => {
    expect(zoneOffset('Sat, 12 Dec 2026 12:02:44 +0100')).toBe(60);
    expect(zoneOffset('Tue, 1 Dec 2026 09:00:00 -0500 (EST)')).toBe(-300);
    expect(zoneOffset('Tue, 1 Dec 2026 09:00:00 GMT')).toBe(0);
    expect(zoneOffset('Tuesday, 1 December 2026 09:00')).toBeUndefined();
    expect(parseEmailDate('Sat, 12 Dec 2026 at 11:20', 60)).toBe(Date.UTC(2026, 11, 12, 10, 20));
    expect(parseEmailDate('Sat, 12 Dec 2026 11:20:00 +0000', 60)).toBe(Date.UTC(2026, 11, 12, 11, 20));
  });
});

describe('prose with header-like lines', () => {
  const novel = `Chapter One

On 3 May, my father wrote: "The garden is a ruin and I am content." He was a man of few letters and fewer words, and the letter sat on the mantelpiece for a month.

On the morning of the funeral, at 9:30, my aunt wrote: nothing at all. She came instead, carrying a cake.

From: the window of the train, I watched the fields go by.
Date: unknown to me, though my mother said it was a Tuesday.
Subject: my own childhood, which I have tried to set down here as truthfully as I can.

The rest of this chapter is about the house.`;
  it('is not taken for an email thread', () => {
    expect(splitThread(novel)).toBeNull();
    expect(detectThread(novel)).toBe(0);
    const b = pastedBook(novel, undefined, { removeLineNumbers: true, removeFootnoteMarkers: true });
    expect(b.chapters[0].paras.some((p) => p.text.startsWith('From: the window'))).toBe(true);
  });
  it('still finds a forward pasted with a name and no address', () => {
    const text = `Have a look at this.

Begin forwarded message:

From: Kim Lowe
Date: 5 December 2024 at 20:12:09 GMT
To: Alex Moore
Subject: Middlemarch

Which edition should I buy for the seminar?`;
    expect(detectThread(text)).toBe(2);
    const plain = `Have a look at this, it came this morning.

From: Kim Lowe
Date: 5 December 2024 at 20:12
Subject: Middlemarch

Which edition should I buy for the seminar?`;
    expect(detectThread(plain)).toBe(2);
  });
  it('ignores prose whose From line is a sentence even with a real date', () => {
    const text = `It began years ago, as these things do, with a letter.

From: my mother, who never wrote to anyone, I had a card.
Date: 3 May 1972
Subject: nothing that she would name.

I kept it in a drawer.`;
    expect(splitThread(text)).toBeNull();
  });
});
