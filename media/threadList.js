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
   * @param {{ title: string }[]} threads
   * @param {string} query
   */
  function matching(threads, query) {
    const wanted = String(query).trim().toLowerCase();
    return wanted ? threads.filter((t) => t.title.toLowerCase().includes(wanted)) : threads;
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

  /**
   * Fills the list, pinned threads under their own heading.
   * @param {HTMLElement} into
   * @param {object[]} threads
   * @param {{ query: string, openId?: string, act: (type: string, threadId: string) => void }} options
   */
  function draw(into, threads, { query, openId, act }) {
    const shown = matching(threads, query);
    const pinned = shown.filter((t) => t.isPinned);
    const others = shown.filter((t) => !t.isPinned);
    const parts = [];
    if (pinned.length) parts.push(node('h2', 'thread-heading', 'Pinned'), ...pinned.map((t) => row(t, t.id === openId, act)));
    if (others.length && pinned.length) parts.push(node('h2', 'thread-heading', 'Recent'));
    parts.push(...others.map((t) => row(t, t.id === openId, act)));
    if (!shown.length) parts.push(node('p', 'muted', threads.length ? 'No thread matches.' : 'No threads for this folder yet.'));
    into.replaceChildren(...parts);
  }

  window.skirnirThreadList = { ago, matching, draw };
})();
