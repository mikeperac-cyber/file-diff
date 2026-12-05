export interface DecodedText {
  text: string;
  encodingName: string;
  lineEnding: string | null;
  lines: string[];
}

export function looksBinary(sample: Uint8Array): boolean {
  if (sample.length === 0) return false;
  const limit = Math.min(sample.length, 8000);
  let controlCount = 0;

  for (let i = 0; i < limit; i++) {
    const b = sample[i];
    if (b === 0) return true;
    if (b < 7 || (b > 13 && b < 32 && b !== 27)) {
      controlCount++;
    }
  }

  return controlCount / limit > 0.1;
}

function startsWithBytes(content: Uint8Array, prefix: number[]): boolean {
  if (content.length < prefix.length) return false;
  for (let i = 0; i < prefix.length; i++) {
    if (content[i] !== prefix[i]) return false;
  }
  return true;
}

function decodeRaw(content: Uint8Array): { text: string; encodingName: string } {
  if (startsWithBytes(content, [0xef, 0xbb, 0xbf])) {
    return {
      text: new TextDecoder('utf-8').decode(content.subarray(3)),
      encodingName: 'UTF-8 (BOM)',
    };
  }

  if (startsWithBytes(content, [0xff, 0xfe])) {
    return {
      text: new TextDecoder('utf-16le').decode(content.subarray(2)),
      encodingName: 'UTF-16 LE',
    };
  }

  if (startsWithBytes(content, [0xfe, 0xff])) {
    return {
      text: new TextDecoder('utf-16be').decode(content.subarray(2)),
      encodingName: 'UTF-16 BE',
    };
  }

  try {
    return {
      text: new TextDecoder('utf-8', { fatal: true }).decode(content),
      encodingName: 'UTF-8',
    };
  } catch {
    return {
      text: new TextDecoder('iso-8859-1').decode(content),
      encodingName: 'non-UTF-8 (shown as Latin-1)',
    };
  }
}

export function detectLineEnding(text: string): string | null {
  let crlf = 0;
  let lf = 0;
  let cr = 0;

  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\r') {
      if (i + 1 < text.length && text[i + 1] === '\n') {
        crlf++;
        i++;
      } else {
        cr++;
      }
    } else if (text[i] === '\n') {
      lf++;
    }
  }

  const kinds = (crlf > 0 ? 1 : 0) + (lf > 0 ? 1 : 0) + (cr > 0 ? 1 : 0);
  if (kinds === 0) return null;
  if (kinds === 1) {
    if (crlf > 0) return 'CRLF';
    if (lf > 0) return 'LF';
    return 'CR';
  }
  return 'Mixed';
}

export function splitLines(text: string): string[] {
  if (text.length === 0) return [];

  const lines: string[] = [];
  let start = 0;

  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '\r') {
      lines.push(text.slice(start, i));
      if (i + 1 < text.length && text[i + 1] === '\n') {
        i++;
      }
      start = i + 1;
    } else if (c === '\n') {
      lines.push(text.slice(start, i));
      start = i + 1;
    }
  }

  if (start < text.length) {
    lines.push(text.slice(start));
  }

  return lines;
}

export function decodeTextBuffer(content: Uint8Array): DecodedText {
  const { text, encodingName } = decodeRaw(content);
  const lineEnding = detectLineEnding(text);
  return {
    text,
    encodingName,
    lineEnding,
    lines: splitLines(text),
  };
}
