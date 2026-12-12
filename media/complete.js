// Completion in the message box: "/" commands at the start of a message, "$" skills anywhere.
// What is offered comes from T3, so it is only ever added as text.
(function () {
  const LIMIT = 8;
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

  /**
   * What to offer at the caret, or nothing. A command only counts as the first word of the message.
   * @param {string} text The message so far.
   * @param {number} caret Where the cursor is.
   * @param {{ commands?: { name: string, description?: string, hint?: string }[], skills?: { name: string, label?: string, description?: string }[] }} [tools]
   * @returns {{ from: number, items: { insert: string, label: string, detail: string }[] } | null}
   */
  function suggest(text, caret, tools = {}) {
    const before = text.slice(0, caret);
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

  window.skirnirComplete = { suggest, apply };
})();
