// Completion in the message box: "/" commands at the start of a message, "$" skills anywhere.
// What is offered comes from T3, so it is only ever added as text.
(function () {
  const LIMIT = 8;
  // At most this many of the offer are threads, so files stay in it.
  const THREADS = 4;
  const NAME = '[\\w:.-]*';

  /**
   * The entries whose name starts with what was typed, then those that only contain it.
   * @param {{ name: string, label?: string }[]} list
   * @param {string} query
   */
  function filtered(list, query) {
    const wanted = query.toLowerCase();
    const text = (entry) => `${entry.name} ${entry.label ?? ''}`.toLowerCase();
    const starts = list.filter((e) => e.name.toLowerCase().startsWith(wanted));
    const rest = list.filter((e) => !starts.includes(e) && text(e).includes(wanted));
    return [...starts, ...rest].slice(0, LIMIT);
  }

  const FILE = /(?:^|\s)@([^\s@]*)$/;

  /**
   * What was typed after an "@" ending at the caret, or null: the page asks the extension for files matching it.
   * @param {string} text
   * @param {number} caret
   * @returns {string | null}
   */
  function fileQuery(text, caret) {
    const found = FILE.exec(text.slice(0, caret));
    return found ? found[1] : null;
  }

  /**
   * What to offer at the caret, or nothing. A command only counts as the first word of the message.
   * @param {string} text The message so far.
   * @param {number} caret Where the cursor is.
   * @param {{ commands?: { name: string, description?: string, hint?: string }[], skills?: { name: string, label?: string, description?: string }[] }} [tools]
   * @param {{ query: string, files: string[] }} [found] Files the extension found for a query after "@".
   * @param {{ id: string, title: string }[]} [threads] Threads that can be mentioned.
   * @returns {{ from: number, items: { insert: string, label: string, detail: string }[] } | null}
   */
  function suggest(text, caret, tools = {}, found, threads = []) {
    const before = text.slice(0, caret);
    const mention = FILE.exec(before);
    if (mention) {
      const files = found && found.query === mention[1] ? found.files : [];
      const wanted = mention[1].toLowerCase();
      const chats = !wanted ? [] : threads.filter((t) => t.title.toLowerCase().includes(wanted)).slice(0, THREADS);
      const items = [
        ...chats.map((t) => ({ insert: `@${t.title} `, label: t.title, detail: 'thread', threadId: t.id })),
        ...files.map((path) => ({ insert: `@${path} `, label: path.slice(path.lastIndexOf('/') + 1), detail: path })),
      ].slice(0, LIMIT);
      return items.length ? { from: caret - mention[1].length - 1, items } : null;
    }
    const command = new RegExp(`^/(${NAME})$`).exec(before);
    if (command) {
      const items = filtered(tools.commands ?? [], command[1]).map((c) => ({
        insert: `/${c.name} `,
        label: `/${c.name}`,
        detail: [c.hint, c.description].filter(Boolean).join(' · '),
      }));
      return items.length ? { from: 0, items } : null;
    }
    const skill = new RegExp(`(?:^|\\s)\\$(${NAME})$`).exec(before);
    if (!skill) return null;
    const items = filtered(tools.skills ?? [], skill[1]).map((s) => ({
      insert: `$${s.name} `,
      label: `$${s.label ?? s.name}`,
      detail: s.description ?? '',
    }));
    return items.length ? { from: caret - skill[1].length - 1, items } : null;
  }

  /**
   * The message with the chosen entry in place of what was typed.
   * @param {string} text
   * @param {number} caret
   * @param {number} from Where what was typed begins.
   * @param {string} insert
   * @returns {{ text: string, caret: number }}
   */
  function apply(text, caret, from, insert) {
    const tail = text.slice(caret);
    // No second space when one follows already.
    const added = /^\s/.test(tail) ? insert.trimEnd() : insert;
    return { text: text.slice(0, from) + added + tail, caret: from + added.length };
  }

  window.skirnirComplete = { suggest, apply, fileQuery };
})();
