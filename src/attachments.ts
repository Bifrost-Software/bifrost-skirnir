// What goes with the chat's next message: files, pasted images and quoted code.
import * as vscode from 'vscode';
import { randomUUID } from 'crypto';
import { isString, listOf } from './guards';
import { pastedImages } from './images';
import { Attachment, describeFile, LiveConnection, MAX_ATTACHMENTS, MAX_FILE_BYTES, MAX_IMAGE_BYTES } from './live';

/** A file or image to upload, or selected code to quote. */
type Pending = { readonly id: string; readonly label: string } & (
  | { readonly file: vscode.Uri }
  | { readonly image: Uint8Array }
  | { readonly quote: string }
);

export interface Upload {
  readonly quotes: readonly string[];
  readonly attachments: readonly Attachment[];
  /** Drops what was uploaded, once the message is on its way. */
  readonly sent: () => void;
}

export class Attachments {
  private items: readonly Pending[] = [];

  constructor(private readonly handleChange: () => void) {}

  /** What the page shows of each. */
  get list(): { id: string; label: string }[] {
    return this.items.map(({ id, label }) => ({ id, label }));
  }

  get isEmpty(): boolean {
    return !this.items.length;
  }

  clear(): void {
    this.items = [];
  }

  remove(id: string | undefined): void {
    this.items = this.items.filter((item) => item.id !== id);
    this.handleChange();
  }

  /** From the editor or explorer menu: the selected code, or whole files. */
  async addFromMenu(uri?: vscode.Uri, uris?: readonly vscode.Uri[]): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    const hasSelection =
      editor && !editor.selection.isEmpty && (!uri || uri.toString() === editor.document.uri.toString());
    if (hasSelection && (uris?.length ?? 0) < 2) {
      this.addSelection();
      return;
    }
    const files = uris?.length ? uris : [uri ?? editor?.document.uri].filter((u) => u !== undefined);
    if (!files.length) {
      throw new Error('Open a file or select some code first.');
    }
    await this.addFiles(files);
  }

  addSelection(): void {
    const editor = vscode.window.activeTextEditor;
    if (!editor || editor.selection.isEmpty) {
      throw new Error('Select some code in the editor first.');
    }
    const path = vscode.workspace.asRelativePath(editor.document.uri, false);
    const { start, end } = editor.selection;
    // A selection ending at the start of a line doesn't include that line.
    const last = end.character === 0 && end.line > start.line ? end.line : end.line + 1;
    const text = editor.document.getText(editor.selection).replace(/\r?\n$/, '');
    const isOneLine = last === start.line + 1;
    const lines = isOneLine ? `${last}` : `${start.line + 1}-${last}`;
    // A fence longer than any in the selection, so the code can't close it early.
    const fence = '`'.repeat(Math.max(3, ...(text.match(/`+/g) ?? []).map((run) => run.length + 1)));
    this.keep({
      id: randomUUID(),
      label: `${path}:${lines}`,
      quote: `From ${path}, line${isOneLine ? '' : 's'} ${lines}:\n${fence}\n${text}\n${fence}`,
    });
  }

  async addFiles(files: readonly vscode.Uri[]): Promise<void> {
    for (const file of files) {
      const name = file.path.slice(file.path.lastIndexOf('/') + 1);
      const { type, size } = await vscode.workspace.fs.stat(file);
      const limit = describeFile(name).type === 'image' ? MAX_IMAGE_BYTES : MAX_FILE_BYTES;
      if (type & vscode.FileType.Directory) {
        throw new Error(`${name} is a folder. Attach files one by one.`);
      }
      if (!size || size > limit) {
        throw new Error(size ? `${name} is over T3's limit of ${limit / 1024 / 1024} MB.` : `${name} is empty.`);
      }
      if (!this.items.some((p) => 'file' in p && p.file.toString() === file.toString())) {
        this.keep({ id: randomUUID(), label: name, file });
      }
    }
  }

  /** Images pasted or dropped on the page. */
  addImages(sent: unknown): void {
    const taken = this.items.map((item) => item.label);
    for (const { name, bytes } of pastedImages(sent, taken)) {
      this.keep({ id: randomUUID(), label: name, image: bytes });
    }
  }

  /** Images dragged from VS Code, which arrive as addresses of files. */
  async addDropped(sent: unknown): Promise<void> {
    const files = listOf(sent, isString).map((address) => vscode.Uri.parse(address, true));
    const isImageFile = (file: vscode.Uri): boolean =>
      ['file', 'vscode-remote'].includes(file.scheme) && describeFile(file.path).type === 'image';
    if (!files.length || !files.every(isImageFile)) {
      throw new Error('Only PNG, JPEG, GIF and WebP images can be dropped. Use ＋ File for other files.');
    }
    await this.addFiles(files);
  }

  /** The first label, to name a thread started without any text. */
  get firstLabel(): string | undefined {
    return this.items[0]?.label;
  }

  /** Uploads the files and images, and gathers the quotes. */
  async upload(connection: LiveConnection): Promise<Upload> {
    const going = [...this.items];
    const quotes = going.flatMap((p) => ('quote' in p ? [p.quote] : []));
    const attachments: Attachment[] = [];
    for (const item of going) {
      if ('file' in item) {
        attachments.push(await connection.upload(item.label, await vscode.workspace.fs.readFile(item.file)));
      } else if ('image' in item) {
        attachments.push(await connection.upload(item.label, item.image));
      }
    }
    const sent = (): void => {
      this.items = this.items.filter((p) => !going.includes(p));
    };
    return { quotes, attachments, sent };
  }

  private keep(item: Pending): void {
    if (this.items.length >= MAX_ATTACHMENTS) {
      throw new Error(`A message can carry ${MAX_ATTACHMENTS} attachments at most.`);
    }
    this.items = [...this.items, item];
    this.handleChange();
  }
}
