// Draws the Markdown agents write: headings, lists, tables, quotes, code, bold, italic.
// Everything is added as text, and links are not clickable, so an answer can't load or run anything.
(function () {
  const FENCE = /^[ \t]*```/;
  const HEADING = /^(#{1,6})\s+(.+)$/;
  const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
  const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
  const QUOTE = /^\s*>\s?/;
  const DIVIDER = /^\s*\|?(\s*:?-+:?\s*\|)+(\s*:?-+:?\s*)?$/;
  const INLINE = /(`[^`\n]+`|\*\*[^\n]+?\*\*|(?<![\w*])\*[^*\s](?:[^*\n]*[^*\s])?\*(?![\w*])|\[[^\]\n]+\]\([^)\s]+\))/;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  /** Adds one line of text, with its code, bold, italic and links, to a node. */
  function inline(node, text) {
    // Splitting on a captured pattern puts the matches at the odd places.
    text.split(INLINE).forEach((piece, i) => {
      if (i % 2 === 0) node.append(piece);
      else if (piece.startsWith('`')) node.append(el('code', undefined, piece.slice(1, -1)));
      else if (piece.startsWith('**')) node.append(inline(el('strong'), piece.slice(2, -2)));
      else if (piece.startsWith('*')) node.append(inline(el('em'), piece.slice(1, -1)));
      else node.append(link(piece));
    });
    return node;
  }

  function link(piece) {
    const [, label, address] = /^\[(.+)\]\((.+)\)$/.exec(piece);
    const node = inline(el('span', 'link'), label);
    node.title = address;
    // A web address is shown, so a label can't pass for somewhere else; a file's label says enough.
    if (/^[a-z][a-z+.-]+:/i.test(address) && address !== label) node.append(el('span', 'address', ` (${address})`));
    return node;
  }

  const isTable = (lines, i) => lines[i].includes('|') && DIVIDER.test(lines[i + 1] ?? '');

  const startsBlock = (lines, i) =>
    [FENCE, HEADING, RULE, ITEM, QUOTE].some((pattern) => pattern.test(lines[i])) || isTable(lines, i);

  /** The lines from `start` that `belongs` accepts. */
  function run(lines, start, belongs) {
    let end = start;
    while (end < lines.length && belongs(lines[end], end)) end++;
    return lines.slice(start, end);
  }

  function code(lines, i) {
    const body = run(lines, i + 1, (line) => !FENCE.test(line));
    // Past the closing fence; one still being written has none.
    const language = lines[i].replace(FENCE, '').trim().split(/\s+/)[0];
    const pre = el('pre');
    const pieces = window.skirnirHighlight ? window.skirnirHighlight.tokens(body.join('\n'), language) : [{ type: null, text: body.join('\n') }];
    for (const piece of pieces) pre.append(piece.type ? el('span', `tok-${piece.type}`, piece.text) : piece.text);
    return [pre, i + body.length + 2];
  }

  const cells = (line) => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((cell) => cell.trim().replace(/\\\|/g, '|'));

  function tableRow(line, tag) {
    const row = el('tr');
    for (const cell of cells(line)) row.append(inline(el(tag), cell));
    return row;
  }

  function table(lines, i) {
    const body = run(lines, i + 2, (line) => line.includes('|'));
    const node = el('table');
    node.append(tableRow(lines[i], 'th'), ...body.map((line) => tableRow(line, 'td')));
    // Its own box, so a wide table scrolls without moving the rest.
    const box = el('div', 'table');
    box.append(node);
    return [box, i + 2 + body.length];
  }

  /** A list, with the lists indented under its entries. */
  function list(lines, i) {
    const [, indent, marker] = ITEM.exec(lines[i]);
    const node = el(/\d/.test(marker) ? 'ol' : 'ul');
    if (node.tagName === 'OL') node.start = parseInt(marker, 10);
    let at = i;
    while (at < lines.length) {
      const found = ITEM.exec(lines[at]);
      if (found && found[1].length === indent.length) node.append(inline(el('li'), found[3]));
      else if (found && found[1].length > indent.length) {
        const [nested, next] = list(lines, at);
        node.lastChild.append(nested);
        at = next;
        continue;
      } else if (!found && /^\s+\S/.test(lines[at]) && !FENCE.test(lines[at])) inline(node.lastChild, ` ${lines[at].trim()}`);
      else break;
      at++;
    }
    return [node, at];
  }

  function quote(lines, i) {
    const body = run(lines, i, (line) => QUOTE.test(line));
    const node = el('blockquote');
    node.append(...blocks(body.map((line) => line.replace(QUOTE, ''))));
    return [node, i + body.length];
  }

  /** The block that starts at line `i`, and the line after it. */
  function block(lines, i) {
    const line = lines[i];
    const heading = HEADING.exec(line);
    if (FENCE.test(line)) return code(lines, i);
    if (heading) return [inline(el(`h${Math.min(heading[1].length + 2, 6)}`), heading[2]), i + 1];
    if (RULE.test(line)) return [el('hr'), i + 1];
    if (isTable(lines, i)) return table(lines, i);
    if (ITEM.test(line)) return list(lines, i);
    if (QUOTE.test(line)) return quote(lines, i);
    const body = run(lines, i, (next, at) => next.trim() !== '' && (at === i || !startsBlock(lines, at)));
    return [inline(el('div', 'text'), body.join('\n')), i + body.length];
  }

  function blocks(lines) {
    const nodes = [];
    let i = 0;
    while (i < lines.length) {
      if (!lines[i].trim()) {
        i++;
        continue;
      }
      const [node, next] = block(lines, i);
      nodes.push(node);
      i = next;
    }
    return nodes;
  }

  /**
   * @param {string} text Markdown.
   * @returns {HTMLElement} What to show for it.
   */
  window.skirnirMarkdown = (text) => {
    const root = el('div', 'md');
    root.append(...blocks(String(text).split(/\r?\n/)));
    return root;
  };
})();
