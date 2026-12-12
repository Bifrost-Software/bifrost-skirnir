// Which of an agent's items the chat shows. What is hidden is only left out of the list, never removed.
(function () {
  /** The choices, as T3's own page words them. */
  const MODES = [
    { value: 'all', label: 'Show all activity' },
    { value: 'successful', label: 'Hide successful calls' },
    { value: 'calls', label: 'Hide all calls' },
    { value: 'zen', label: 'Zen: answers only' },
  ];

  const CALLS = ['command_execution', 'dynamic_tool', 'file_change'];

  /**
   * Whether a command, tool call or file change went well, or is still going: those stay in view longer.
   * @param {{ status?: string | null }} item
   */
  function isSuccessful(item) {
    return item.status === 'completed' || item.status == null;
  }

  /**
   * The items to show. Approvals, questions, notices and failures are always kept.
   * @param {{ id: string, type: string, status?: string | null }[]} items Oldest first.
   * @param {string} mode One of MODES' values; anything else shows everything.
   */
  function visible(items, mode) {
    if (mode === 'successful') return items.filter((i) => !(CALLS.includes(i.type) && isSuccessful(i)));
    if (mode !== 'calls' && mode !== 'zen') return items;
    const isZen = mode === 'zen';
    const kept = items.filter((i) => {
      if (CALLS.includes(i.type)) return i.status === 'failed';
      return !(isZen && i.type === 'reasoning');
    });
    return isZen ? lastAnswers(kept) : kept;
  }

  /** Of each turn's replies, only the last: what the agent said along the way is left out. */
  function lastAnswers(items) {
    const last = new Map();
    let turn = 0;
    for (const [index, item] of items.entries()) {
      if (item.type === 'user_message') turn += 1;
      if (item.type === 'assistant_message') last.set(turn, index);
    }
    turn = 0;
    return items.filter((item, index) => {
      if (item.type === 'user_message') turn += 1;
      return item.type !== 'assistant_message' || last.get(turn) === index;
    });
  }

  window.skirnirActivity = { MODES, visible };
})();
