// Turning file bytes into text: character encodings, and RTF.

function decoder(label: string, fatal = false): TextDecoder | null {
  try {
    return new TextDecoder(label, { fatal });
  } catch {
    return null;
  }
}

/** The encoding a file declares for itself: an XML declaration or an HTML meta charset. */
function declared(bytes: Uint8Array): string | undefined {
  const head = new TextDecoder('windows-1252').decode(bytes.subarray(0, 2048));
  return (head.match(/^\s*<\?xml[^>]*\bencoding\s*=\s*["']([\w.:-]+)["']/i)?.[1] ?? head.match(/<meta[^>]+charset\s*=\s*["']?([\w.:-]+)/i)?.[1])?.toLowerCase();
}

/**
 * Decode a text file whatever its encoding: a byte order mark (UTF-8,
 * UTF-16), the encoding the file declares, else UTF-8, falling back to
 * Windows-1252 when the bytes aren't valid UTF-8.
 */
export function decodeText(data: ArrayBuffer | Uint8Array): string {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return new TextDecoder('utf-8').decode(bytes.subarray(3));
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  // UTF-16 without a mark: every other byte of plain text is zero.
  const sample = bytes.subarray(0, 4000);
  if (sample.length >= 4) {
    let evenZero = 0;
    let oddZero = 0;
    for (let i = 0; i < sample.length; i++) if (sample[i] === 0) i % 2 ? oddZero++ : evenZero++;
    if (oddZero > sample.length * 0.3 && evenZero < sample.length * 0.05) return new TextDecoder('utf-16le').decode(bytes);
    if (evenZero > sample.length * 0.3 && oddZero < sample.length * 0.05) return new TextDecoder('utf-16be').decode(bytes);
  }
  const label = declared(bytes);
  if (label && !/^(utf-?8|utf-?16.*|unicode)$/.test(label)) {
    const d = decoder(label);
    if (d) return d.decode(bytes);
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

const CODEPAGES: Record<number, string> = {
  437: 'ibm866',
  708: 'iso-8859-6',
  850: 'windows-1252',
  874: 'windows-874',
  932: 'shift_jis',
  936: 'gbk',
  949: 'euc-kr',
  950: 'big5',
  10000: 'macintosh',
  65001: 'utf-8',
};

function codepageDecoder(cp: number): TextDecoder {
  return decoder(CODEPAGES[cp] ?? `windows-${cp}`) ?? new TextDecoder('windows-1252');
}

const SYMBOLS: Record<string, string> = {
  lquote: '‘',
  rquote: '’',
  ldblquote: '“',
  rdblquote: '”',
  emdash: '—',
  endash: '–',
  bullet: '•',
  emspace: ' ',
  enspace: ' ',
  qmspace: ' ',
  tab: ' ',
  line: '\n',
  par: '\n\n',
  sect: '\n\n',
  page: '\n\n',
  row: '\n\n',
  cell: ' ',
  zwj: '',
  zwnj: '',
  zwbo: '',
  zwnbo: '',
  ltrmark: '',
  rtlmark: '',
};

/** Groups whose text is not part of the document. */
const SKIP_GROUPS = new Set([
  'fonttbl',
  'colortbl',
  'stylesheet',
  'info',
  'pict',
  'header',
  'headerl',
  'headerr',
  'headerf',
  'footer',
  'footerl',
  'footerr',
  'footerf',
  'footnote',
  'fldinst',
  'object',
  'themedata',
  'colorschememapping',
  'latentstyles',
  'datastore',
  'xmlnstbl',
  'listtable',
  'listoverridetable',
  'rsidtbl',
  'generator',
  'revtbl',
  'filetbl',
  'nonshppict',
  'bkmkstart',
  'bkmkend',
  'xe',
  'tc',
  'pn',
  'mmathPr',
  'expandedcolortbl',
  'pgdsctbl',
  'userprops',
  'docvar',
  'shpinst',
  'sp',
  'sn',
  'sv',
  'fchars',
  'lchars',
  'operator',
  'author',
  'title',
  'company',
  'comment',
]);

/**
 * RTF to plain text: paragraphs become blank-line breaks, quotes and dashes
 * written as control words or code-page bytes come out as the real
 * characters, and font tables, styles and pictures are left out.
 */
export function rtfToText(rtf: string): string {
  let out = '';
  let cp = 1252;
  let dec = codepageDecoder(cp);
  let bytes: number[] = [];
  let state = { skip: false, uc: 1 };
  const stack: (typeof state)[] = [];
  let skipChars = 0; // fallback characters after \uN
  let groupStart = false; // just after "{": the next control word names the group
  const flush = () => {
    if (bytes.length) out += dec.decode(new Uint8Array(bytes));
    bytes = [];
  };
  const emit = (t: string) => {
    if (state.skip) return;
    flush();
    out += t;
  };
  const n = rtf.length;
  let i = 0;
  while (i < n) {
    const c = rtf[i];
    if (c === '{') {
      flush();
      stack.push(state);
      state = { ...state };
      skipChars = 0;
      groupStart = true;
      i++;
      continue;
    }
    if (c === '}') {
      flush();
      state = stack.pop() ?? state;
      skipChars = 0;
      groupStart = false;
      i++;
      continue;
    }
    const atStart = groupStart;
    groupStart = false;
    if (c === '\\') {
      const nx = rtf[i + 1];
      if (nx === "'") {
        const v = parseInt(rtf.substr(i + 2, 2), 16);
        i += 4;
        if (skipChars > 0) skipChars--;
        else if (!state.skip && !Number.isNaN(v)) bytes.push(v);
        continue;
      }
      if (nx === '\\' || nx === '{' || nx === '}') {
        if (skipChars > 0) skipChars--;
        else emit(nx);
        i += 2;
        continue;
      }
      if (nx === '\n' || nx === '\r') {
        // TextEdit ends each paragraph with a backslash at the end of the line.
        emit('\n\n');
        i += nx === '\r' && rtf[i + 2] === '\n' ? 3 : 2;
        continue;
      }
      if (nx === '*') {
        state.skip = true;
        i += 2;
        continue;
      }
      if (nx === '~') {
        emit(' ');
        i += 2;
        continue;
      }
      if (nx === '_') {
        emit('-');
        i += 2;
        continue;
      }
      const m = /^([a-zA-Z]{1,32})(-?\d{1,10})? ?/.exec(rtf.slice(i + 1, i + 46));
      if (!m) {
        i += 2;
        continue;
      }
      i += 1 + m[0].length;
      const word = m[1];
      const param = m[2] === undefined ? undefined : Number(m[2]);
      if (skipChars > 0) {
        skipChars--;
        continue;
      }
      if (SKIP_GROUPS.has(word) && (atStart || word === 'fonttbl' || word === 'colortbl' || word === 'stylesheet' || word === 'info' || word === 'pict')) {
        state.skip = true;
        continue;
      }
      if (word === 'ansicpg' && param !== undefined) {
        flush();
        cp = param;
        dec = codepageDecoder(cp);
        continue;
      }
      if (word === 'uc' && param !== undefined) {
        state.uc = Math.max(0, param);
        continue;
      }
      if (word === 'u' && param !== undefined) {
        emit(String.fromCharCode(param < 0 ? param + 65536 : param));
        skipChars = state.uc;
        continue;
      }
      if (word in SYMBOLS) emit(SYMBOLS[word]);
      continue;
    }
    if (c === '\n' || c === '\r') {
      i++;
      continue;
    }
    if (skipChars > 0) {
      skipChars--;
      i++;
      continue;
    }
    emit(c);
    i++;
  }
  flush();
  return out;
}
