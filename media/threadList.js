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

  /**
   * What a choice in the project list shows: '' is this folder, 'all' every folder, anything else one folder.
   * @param {object[]} threads This folder's threads.
   * @param {{ projectId: string }[]} elsewhere Threads of other folders.
   * @param {string} scope
   * @returns {{ here: object[], there: object[] }}
   */
  function scoped(threads, elsewhere, scope) {
    if (!scope) return { here: threads, there: [] };
    if (scope === 'all') return { here: threads, there: elsewhere };
    return { here: [], there: elsewhere.filter((t) => t.projectId === scope) };
  }

  /**
   * The project list's choices, each other folder with how many of its threads wait for you.
   * @param {{ id: string, name: string }[]} projects
   * @param {{ projectId: string, hasRequest: boolean }[]} elsewhere
   * @param {string} [folder] The name of this folder.
   * @returns {{ value: string, label: string }[]}
   */
  function scopeChoices(projects, elsewhere, folder) {
    const waiting = (list) => list.filter((t) => t.hasRequest).length;
    const mark = (n) => (n ? ` ● ${n} waiting` : '');
    return [
      { value: '', label: folder ? `This folder (${folder})` : 'This folder' },
      { value: 'all', label: `All projects (${elsewhere.length})${mark(waiting(elsewhere))}` },
      ...projects.map((p) => {
        const own = elsewhere.filter((t) => t.projectId === p.id);
        return { value: p.id, label: `${p.name} (${own.length})${mark(waiting(own))}` };
      }),
    ];
  }

  function node(tag, className, text) {
    const made = document.createElement(tag);
    if (className) made.className = className;
    if (text !== undefined) made.textContent = text;
    return made;
  }

  function action(label, title, onClick) {
    const made = node('button', 'quiet');
    made.append(node('span', `codicon codicon-${label}`));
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
    const status = thread.hasRequest
      ? '● needs you'
      : thread.isWorking
        ? '… working'
        : thread.snoozedUntil
          ? 'snoozed'
          : thread.isSettled
            ? 'settled'
            : '';
    main.append(node('span', thread.hasRequest ? 'thread-meta needs' : 'thread-meta', [status, ago(thread.updatedAt)].filter(Boolean).join(' · ')));
    main.addEventListener('click', () => act('select', thread.id));
    const actions = node('span', 'thread-actions');
    actions.append(
      action(thread.isPinned ? 'star-full' : 'star-empty', thread.isPinned ? 'Unpin' : 'Pin', () => act(thread.isPinned ? 'unpin' : 'pin', thread.id)),
      action('edit', 'Rename', () => act('rename', thread.id)),
      action('repo-forked', 'Fork: continue from here in a new thread', () => act('fork', thread.id)),
      thread.snoozedUntil
        ? action('bell', 'Wake now', () => act('unsnooze', thread.id))
        : action('bell-slash', 'Snooze…', () => act('snooze', thread.id)),
      thread.isSettled
        ? action('discard', 'Reopen', () => act('unsettle', thread.id))
        : action('check', 'Settle: put it away as finished', () => act('settle', thread.id)),
      action('archive', 'Archive', () => act('archive', thread.id))
    );
    const made = node('div', isOpen ? 'thread-row open' : 'thread-row');
    made.append(main, actions);
    return made;
  }

  /**
   * The sections of a list: pinned threads, the rest, then snoozed and settled ones, as T3's own list has them.
   * @param {{ isPinned: boolean, isSettled?: boolean, snoozedUntil?: string | null }[]} threads
   */
  function sections(threads) {
    const loose = threads.filter((t) => !t.isPinned);
    return [
      ['Pinned', threads.filter((t) => t.isPinned)],
      ['Recent', loose.filter((t) => !t.snoozedUntil && !t.isSettled)],
      ['Snoozed', loose.filter((t) => t.snoozedUntil)],
      ['Settled', loose.filter((t) => !t.snoozedUntil && t.isSettled)],
    ];
  }

  /** This folder's threads under a heading for each section, the first section needing none. */
  function hereRows(shown, openId, act) {
    const parts = [];
    for (const [heading, list] of sections(shown)) {
      if (!list.length) continue;
      const isPlainRecent = heading === 'Recent' && !shown.some((t) => t.isPinned);
      if (!isPlainRecent) parts.push(node('h2', 'thread-heading', heading));
      parts.push(...list.map((t) => row(t, t.id === openId, act)));
    }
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

  window.skirnirThreadList = { ago, matching, scoped, scopeChoices, sections, draw };
})();
