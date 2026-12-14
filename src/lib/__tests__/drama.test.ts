import { describe, expect, it } from 'vitest';
import { LABEL_BEAT_MS, castList, detectSpeakers, displayName, labelAt, labelEnd, openingWords } from '../drama';
import { frameDelay, spanMs, tokenize, weightPrefix, weight, type Tokenized } from '../rsvp';
import { finalize, textBook } from '../importers';
import type { Chapter } from '../types';

const o = { removeLineNumbers: true, removeFootnoteMarkers: true };
const fromText = (text: string) => tokenize(finalize(textBook(text, 'Test'), 'txt', o).chapters);

const MACBETH = `ACT I

SCENE I. An open Place.

 Thunder and Lightning. Enter three Witches.

FIRST WITCH.
When shall we three meet again
In thunder, lightning, or in rain?

SECOND WITCH.
When the hurlyburly’s done,
When the battle’s lost and won.

THIRD WITCH.
That will be ere the set of sun.

FIRST WITCH.
Where the place?

SECOND WITCH.
Upon the heath.

THIRD WITCH.
There to meet with Macbeth.

FIRST WITCH.
I come, Graymalkin!

SECOND WITCH.
Paddock calls.

THIRD WITCH.
Anon.

ALL.
Fair is foul, and foul is fair:
Hover through the fog and filthy air.

 [Exeunt.]


SCENE III. A heath.

 Enter Macbeth and Banquo.

MACBETH.
So foul and fair a day I have not seen.

BANQUO.
How far is’t call’d to Forres? What are these,
So wither’d and so wild in their attire,
That look not like th’ inhabitants o’ th’ earth,
And yet are on’t?

MACBETH.
Speak, if you can;—what are you?

FIRST WITCH.
All hail, Macbeth! hail to thee, Thane of Glamis!

MACBETH.
Stay, you imperfect speakers, tell me more.

LADY MACBETH: Only look up clear;
To alter favour ever is to fear.
`;

// Pride and Prejudice, chapter 1 (public domain): plenty of dialogue, no speaker labels.
const NOVEL = `CHAPTER I.

It is a truth universally acknowledged, that a single man in possession
of a good fortune, must be in want of a wife.

However little known the feelings or views of such a man may be on his
first entering a neighbourhood, this truth is so well fixed in the minds
of the surrounding families, that he is considered as the rightful
property of some one or other of their daughters.

“My dear Mr. Bennet,” said his lady to him one day, “have you heard that
Netherfield Park is let at last?”

Mr. Bennet replied that he had not.

“But it is,” returned she; “for Mrs. Long has just been here, and she
told me all about it.”

Mr. Bennet made no answer.

“Do you not want to know who has taken it?” cried his wife impatiently.

“_You_ want to tell me, and I have no objection to hearing it.”

This was invitation enough.

Yes. It was.

Mr. Bennet was so odd a mixture of quick parts, sarcastic humour,
reserve, and caprice.

Yes.

Mrs. Bennet said nothing.

Yes.

Well.

CHAPTER II.

Mr. Bennet was among the earliest of those who waited on Mr. Bingley.

Yes.

Certainly. She would go.

Nonsense. He laughed.

Certainly. It was so.

Nonsense. Not at all.

Certainly. They went.

Nonsense. She smiled.

“I hope Mr. Bingley will like it, Lizzy.”
`;

describe('speaker labels', () => {
  it('reads labels in capitals and in ordinary type', () => {
    expect(labelAt(['HAMLET.', 'To', 'be'])).toMatchObject({ key: 'HAMLET', len: 1, caps: true });
    expect(labelAt(['LADY', 'MACBETH:', 'Only'])).toMatchObject({ key: 'LADY MACBETH', len: 2, caps: true });
    expect(labelAt(['First', 'Witch.'])).toMatchObject({ key: 'FIRST WITCH', len: 2, caps: false });
    expect(labelAt(['Barnardo'])).toMatchObject({ key: 'BARNARDO', len: 1 });
    expect(labelAt(['ALL.'])).toMatchObject({ key: 'ALL' });
  });
  it('refuses headings, directions and ordinary words', () => {
    for (const w of [
      ['ACT', 'I.'],
      ['SCENE', 'II.'],
      ['Exeunt.'],
      ['Enter', 'Ghost.'],
      ['Yes.'],
      ['Mr.', 'Bennet'],
      ['IV.'],
      ['I.'],
      ['Who’s', 'there?'],
      ['the', 'man.'],
    ])
      expect(labelAt(w)).toBeNull();
  });
  it('tidies names for display', () => {
    expect(displayName('LADY MACBETH')).toBe('Lady Macbeth');
    expect(displayName('DUKE OF YORK')).toBe('Duke of York');
    expect(displayName('BARNARDO', 'Barnardo')).toBe('Barnardo');
  });
});

describe('detectSpeakers', () => {
  it('finds who speaks in a play text', () => {
    const tk = fromText(MACBETH);
    const s = detectSpeakers(tk)!;
    expect(s).not.toBeNull();
    expect(s.names).toEqual(['First Witch', 'Second Witch', 'Third Witch', 'All', 'Macbeth', 'Banquo', 'Lady Macbeth']);
    const at = (w: string) => tk.tokens.findIndex((t) => t.text === w);
    const name = (i: number) => s.names[s.who[i]];
    expect(name(at('hurlyburly’s'))).toBe('Second Witch');
    expect(name(at('Graymalkin!'))).toBe('First Witch');
    expect(name(at('Hover'))).toBe('All');
    expect(name(at('Forres?'))).toBe('Banquo');
    expect(name(at('favour'))).toBe('Lady Macbeth');
    // Labels are marked, the speech is not.
    const lady = at('LADY');
    expect([s.label[lady], s.label[lady + 1], s.label[lady + 2]]).toEqual([1, 2, 0]);
    expect(labelEnd(s.label, lady)).toBe(lady + 2);
    // Headings and stage directions belong to no one.
    expect(s.who[tk.tokens.findLastIndex((t) => t.text === 'SCENE')]).toBe(-1);
    expect(s.who[at('Banquo.')]).toBe(-1);
    expect(s.who[at('[Exeunt.]')]).toBe(-1);
  });
  it('counts speeches and words', () => {
    const tk = fromText(MACBETH);
    const s = detectSpeakers(tk)!;
    const cast = castList(s);
    const mac = cast.find((c) => c.name === 'Macbeth')!;
    expect(mac.speeches).toBe(3);
    expect(mac.words).toBe(10 + 6 + 7);
    expect(cast.find((c) => c.name === 'First Witch')!.speeches).toBe(4);
    const first = s.speeches.find((sp) => s.names[sp.who] === 'Banquo')!;
    expect(openingWords(tk.tokens, first, 5)).toBe('How far is’t call’d to…');
  });
  it('never changes the tokens', () => {
    const chapters = finalize(textBook(MACBETH, 'Test'), 'txt', o).chapters;
    const before = JSON.stringify(tokenize(chapters));
    detectSpeakers(tokenize(chapters));
    expect(JSON.stringify(tokenize(chapters))).toBe(before);
  });
  it('finds names in ordinary type on their own line (small capitals in a web page)', () => {
    const speech = (who: string, ...lines: string[]) => ({ text: [who, ...lines].join('\n'), verse: true });
    const chapters: Chapter[] = [
      {
        title: 'Scene 1',
        paras: [
          { text: 'Scene 1. Elsinore. A platform before the castle.', heading: true },
          { text: '[Francisco at his post. Enter to him Barnardo.]' },
          speech('Barnardo', 'Who’s there?'),
          speech('Francisco', 'Nay, answer me. Stand and unfold yourself.'),
          speech('Barnardo', 'Long live the King!'),
          speech('Francisco', 'Barnardo?'),
          speech('Barnardo', 'He.'),
          speech('Francisco', 'You come most carefully upon your hour.'),
          { text: '[Enter Horatio and Marcellus.]' },
          speech('Horatio', 'Friends to this ground.'),
          speech('Marcellus', 'And liegemen to the Dane.'),
          speech('Horatio', 'A piece of him.'),
          speech('Marcellus', 'What, has this thing appear’d again tonight?'),
          speech('Horatio', 'Tush, tush, ’twill not appear.'),
          speech('Marcellus', 'Peace, break thee off. Look where it comes again.'),
        ],
      },
    ];
    const tk = tokenize(chapters);
    const s = detectSpeakers(tk)!;
    expect(s.names).toEqual(['Barnardo', 'Francisco', 'Horatio', 'Marcellus']);
    expect(castList(s).find((c) => c.name === 'Barnardo')!.speeches).toBe(3);
    const he = tk.tokens.findIndex((t) => t.text === 'He.');
    expect(s.names[s.who[he]]).toBe('Barnardo');
    expect(s.label[he]).toBe(0);
  });
  it('finds names in ordinary type before the speech (“Ham. To be”)', () => {
    const lines = [
      'Ham. Hail to your lordship!',
      'Hor. The same, my lord, and your poor servant ever.',
      'Ham. Sir, my good friend, I’ll change that name with you.',
      'Hor. A truant disposition, good my lord.',
      'Ham. I would not hear your enemy say so.',
      'Hor. My lord, I came to see your father’s funeral.',
      'Ham. I pray thee do not mock me, fellow-student.',
      'Hor. Indeed, my lord, it followed hard upon.',
    ];
    const tk = fromText(lines.join('\n\n'));
    const s = detectSpeakers(tk)!;
    expect(s.names).toEqual(['Ham', 'Hor']);
    expect(castList(s).map((c) => c.speeches)).toEqual([4, 4]);
    expect(s.names[s.who[tk.tokens.findIndex((t) => t.text === 'truant')]]).toBe('Hor');
  });
  it('ends the speech at a two-sentence scene heading, and starts a new scene there (QA6 #1)', () => {
    const text = MACBETH.replace(
      'LADY MACBETH: Only look up clear;',
      'SCENE V. Inverness. A Room in Macbeth’s Castle.\n\n Enter Lady Macbeth.\n\nLADY MACBETH: Only look up clear;',
    );
    const chapters = finalize(textBook(text, 'Test'), 'txt', o).chapters;
    expect(chapters.map((c) => c.title)).toContain('SCENE V. Inverness. A Room in Macbeth’s Castle.');
    const tk = tokenize(chapters);
    const s = detectSpeakers(tk)!;
    const inv = tk.tokens.findIndex((t) => t.text === 'Inverness.');
    expect(s.who[inv]).toBe(-1);
    const mac = castList(s).find((c) => c.name === 'Macbeth')!;
    expect(mac.words).toBe(10 + 6 + 7);
    // Even if the importer missed it, the scene line belongs to no one.
    const flat: Chapter[] = [{ title: 'All', paras: chapters.flatMap((c) => c.paras.map((p) => ({ ...p, heading: false }))) }];
    const tk2 = tokenize(flat);
    const s2 = detectSpeakers(tk2)!;
    expect(s2.who[tk2.tokens.findIndex((t) => t.text === 'Inverness.')]).toBe(-1);
    expect(castList(s2).find((c) => c.name === 'Macbeth')!.words).toBe(10 + 6 + 7);
  });
  it('does not take a novel for a play', () => {
    expect(detectSpeakers(fromText(NOVEL))).toBeNull();
  });
  it('does not take a few capitalised lines for a play', () => {
    const tk = fromText(`NOTE. This report covers the year.\n\nSUMMARY. Costs rose.\n\nNOTE. See below.\n\n${NOVEL}\n\nNOTE. The end.`);
    expect(detectSpeakers(tk)).toBeNull();
  });
  it('with the switch on, finds the play after a long introduction', () => {
    const intro = Array.from({ length: 30 }, (_, i) => `The play was first printed in 1623, and this is note ${i + 1} on it.`).join('\n\n');
    const scene = 'MACBETH. Is this a dagger?\n\nBANQUO. It is.\n\nMACBETH. I see it.\n\nBANQUO. Good.\n\nMACBETH. Come.\n\nBANQUO. I go.';
    const tk = fromText(`${intro}\n\n${scene}`);
    expect(detectSpeakers(tk)).toBeNull();
    expect(detectSpeakers(tk, { force: true })?.names).toEqual(['Macbeth', 'Banquo']);
    // A name that recurs only twice is never enough.
    expect(
      detectSpeakers(fromText(`${intro}\n\nMACBETH. Is this a dagger?\n\nBANQUO. It is.\n\nMACBETH. I see it.\n\nBANQUO. Good.`), { force: true }),
    ).toBeNull();
  });
});

describe('label timing', () => {
  it('a label is one short beat, not one word per name', () => {
    const tk: Tokenized = fromText(MACBETH);
    const s = detectSpeakers(tk)!;
    const lady = tk.tokens.findIndex((t) => t.text === 'LADY');
    // Unchanged for ordinary words.
    expect(frameDelay(tk.tokens, lady, lady + 2, { wpm: 300, pauseStrength: 1 })).toBeGreaterThan(400);
    expect(labelEnd(s.label, lady)).toBe(lady + 2);
  });
});

describe('time left in a play', () => {
  it('costs each speaker label one beat, with no pause or blink gap after it', () => {
    const tk: Tokenized = fromText(MACBETH);
    const s = detectSpeakers(tk)!;
    const wpm = 400;
    const labelUnits = (LABEL_BEAT_MS * wpm) / 60000;
    const pace = { gap: 0.5, labels: s.label, labelUnits };
    const prefix = weightPrefix(tk.tokens, 1, pace);
    const lady = tk.tokens.findIndex((t) => t.text === 'LADY');
    // "LADY MACBETH." passes in one beat, however many words and whatever its stop.
    expect(spanMs(prefix, lady, lady + 2, wpm)).toBeCloseTo(LABEL_BEAT_MS, 5);
    // The words of the speech are costed as before.
    const plain = weightPrefix(tk.tokens, 1, { gap: 0.5 });
    expect(prefix[lady + 3] - prefix[lady + 2]).toBeCloseTo(plain[lady + 3] - plain[lady + 2], 10);
    // The whole text: the player's time (beats for labels, frame time and gap for the rest).
    let played = 0;
    for (let i = 0; i < tk.tokens.length; i++) {
      if (s.label[i] === 1) played += LABEL_BEAT_MS;
      else if (!s.label[i]) played += (60000 / wpm) * (weight(tk.tokens[i], 1) + (tk.tokens[i].stop >= 2 ? 0.5 : 0));
    }
    expect(spanMs(prefix, 0, tk.tokens.length, wpm)).toBeCloseTo(played, 5);
    expect(spanMs(plain, 0, tk.tokens.length, wpm)).toBeGreaterThan(played * 1.05);
  });
});
