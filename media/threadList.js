// The list of the folder's threads in the chat tab's header. Titles are only ever added as text.
(function () {
  /**
   * How long ago, in the shortest form: now, 5m, 3h, 2d, 4w, 6mo.
   * @param {string} iso When the thread was last active.
   * @param {number} [now] The time to compare with.
   * @returns {string} Empty when the time can't be read.
   */
  function ago(iso, now = Date.now()) {
    const then = Date.parse(iso);
    if (Number.isNaN(then)) return '';
    const minutes = Math.max(0, Math.floor((now - then) / 60000));
    if (minutes < 1) return 'now';
    if (minutes < 60) return `${minutes}m`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}h`;
    const days = Math.floor(hours / 24);
    if (days < 7) return `${days}d`;
    return days < 30 ? `${Math.floor(days / 7)}w` : `${Math.floor(days / 30)}mo`;
  }

  /**
   * The threads whose title holds what was typed, in the same order.
   * @param {{ title: string, folder?: string }[]} threads
   * @param {string} query
   * @param {boolean} [hasFolders] Whether the folder's name counts too.
   */
  function matching(threads, query, hasFolders = false) {
    const wanted = String(query).trim().toLowerCase();
    const text = (t) => (hasFolders ? `${t.title} ${t.folder ?? ''}` : t.title).toLowerCase();
    return wanted ? threads.filter((t) => text(t).includes(wanted)) : threads;
  }

  function node(tag, className, text) {
    const made = document.createElement(tag);
    if (className) made.className = className;
    if (text !== undefined) made.textContent = text;
    return made;
  }

  function action(label, title, onClick) {
    const made = node('button', 'quiet', label);
    made.title = title;
    made.setAttribute('aria-label', title);
    made.addEventListener('click', (event) => {
      event.stopPropagation();
      onClick();
    });
    return made;
  }

  /**
   * One row: the title with how long ago and whether it waits, and what can be done to it.
   * @param {object} thread
   * @param {boolean} isOpen Whether it is the thread shown.
   * @param {(type: string, threadId: string) => void} act
   */
  function row(thread, isOpen, act) {
    const main = node('button', 'thread-main');
    main.append(node('span', 'thread-title', thread.title || 'Untitled'));
    const status = thread.hasRequest ? '● needs you' : thread.isWorking ? '… working' : '';
    main.append(node('span', thread.hasRequest ? 'thread-meta needs' : 'thread-meta', [status, ago(thread.updatedAt)].filter(Boolean).join(' · ')));
    main.addEventListener('click', () => act('select', thread.id));
    const actions = node('span', 'thread-actions');
    actions.append(
      action(thread.isPinned ? '★' : '☆', thread.isPinned ? 'Unpin' : 'Pin', () => act(thread.isPinned ? 'unpin' : 'pin', thread.id)),
      action('✎', 'Rename', () => act('rename', thread.id)),
      action('▣', 'Archive', () => act('archive', thread.id))
    );
    const made = node('div', isOpen ? 'thread-row open' : 'thread-row');
    made.append(main, actions);
    return made;
  }

  /** This folder's threads: pinned ones under their own heading. */
  function hereRows(shown, openId, act) {
    const pinned = shown.filter((t) => t.isPinned);
    const recent = shown.filter((t) => !t.isPinned);
    const parts = [];
    if (pinned.length) parts.push(node('h2', 'thread-heading', 'Pinned'), ...pinned.map((t) => row(t, t.id === openId, act)));
    if (recent.length && pinned.length) parts.push(node('h2', 'thread-heading', 'Recent'));
    parts.push(...recent.map((t) => row(t, t.id === openId, act)));
    return parts;
  }

  /** Threads of other folders, a heading for each folder in the order its newest thread comes. */
  function folderRows(shown, openId, act) {
    const byFolder = new Map();
    for (const t of shown) byFolder.set(t.folder, [...(byFolder.get(t.folder) ?? []), t]);
    return [...byFolder].flatMap(([folder, list]) => [
      node('h2', 'thread-heading folder', folder),
      ...list.map((t) => row(t, t.id === openId, act)),
    ]);
  }

  /**
   * Fills the list: this folder's threads, then those of other folders when they are given.
   * @param {HTMLElement} into
   * @param {object[]} threads This folder's threads.
   * @param {{ query: string, openId?: string, act: (type: string, threadId: string) => void, elsewhere?: object[] }} options
   */
  function draw(into, threads, { query, openId, act, elsewhere = [] }) {
    const here = matching(threads, query);
    const there = matching(elsewhere, query, true);
    const parts = [...hereRows(here, openId, act), ...folderRows(there, openId, act)];
    if (!parts.length) {
      const isEmpty = !threads.length && !elsewhere.length;
      parts.push(node('p', 'muted', isEmpty ? 'No threads for this folder yet.' : 'No thread matches.'));
    }
    into.replaceChildren(...parts);
  }

  window.skirnirThreadList = { ago, matching, draw };
})();
