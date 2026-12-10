// Images pasted or dropped on the chat page, which arrive as bytes rather than as files on disk.
// No VS Code imports, so it can be run and tested with plain Node.
import { hasStrings, listOf } from './guards';
import { MAX_IMAGE_BYTES } from './live';

/** The image types T3 takes, and the extension each is named with. */
const EXTENSIONS: Readonly<Record<string, string>> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
};

export interface PastedImage {
  readonly name: string;
  readonly bytes: Uint8Array;
}

interface SentImage {
  readonly name: string;
  readonly mimeType: string;
  readonly bytes: Uint8Array;
}

function isSentImage(value: unknown): value is SentImage {
  return hasStrings(value, 'name', 'mimeType') && value.bytes instanceof Uint8Array;
}

/**
 * The images the page sent. Each gets a name of its own, with the extension of its type, because
 * T3 is told the type by the name. Throws for an image T3 won't take, so none are half added.
 */
export function pastedImages(value: unknown, taken: readonly string[]): PastedImage[] {
  const sent = listOf(value, isSentImage);
  if (!sent.length) {
    throw new Error("That image couldn't be read.");
  }
  const names = new Set(taken);
  return sent.map(({ name, mimeType, bytes }) => {
    const extension = EXTENSIONS[mimeType];
    if (!extension) {
      throw new Error('Only PNG, JPEG, GIF and WebP images can be pasted or dropped. Use ＋ File for other files.');
    }
    if (!bytes.byteLength || bytes.byteLength > MAX_IMAGE_BYTES) {
      const limit = MAX_IMAGE_BYTES / 1024 / 1024;
      throw new Error(bytes.byteLength ? `${name} is over T3's limit of ${limit} MB.` : `${name} is empty.`);
    }
    const unique = freeName(name, extension, names);
    names.add(unique);
    return { name: unique, bytes };
  });
}

function freeName(name: string, extension: string, taken: ReadonlySet<string>): string {
  const stem = name.replace(/\.[^.]*$/, '').replace(/[\\/]/g, '_') || 'image';
  let candidate = `${stem}.${extension}`;
  for (let number = 2; taken.has(candidate); number++) {
    candidate = `${stem}-${number}.${extension}`;
  }
  return candidate;
}
