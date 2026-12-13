// The chat page. Agent output is only ever added as text, never as HTML.
(function () {
  const vscode = acquireVsCodeApi();
  const byId = (id) => document.getElementById(id);
  const bar = byId('bar');
  const panel = byId('threadPanel');
  const search = byId('search');
  byId('addFolder').addEventListener('click', () => post('addFolder'));
  let threads = [];
  /** Threads of other folders, listed when asked for. */
  let elsewhere = [];
  let projects = [];
  let folder = '';
  let activity = String(vscode.getState()?.activity ?? 'all');
  // The last list drawn, to draw again when the choice of activity changes.
  let lastItems = { items: [], earlier: 0 };
  // Set when earlier items were asked for, so the page stays where it was when they appear above.
  let isKeepingPlace = false;
  // Which folders the list shows survives the page being hidden and shown again.
  let scope = String(vscode.getState()?.scope ?? '');
  const log = byId('log');
  const composer = byId('composer');
  const input = byId('input');
  const model = byId('model');
  const access = byId('access');
  const where = byId('where');
  const mode = byId('mode');
  const suggestBox = byId('suggest');
  // The "/" commands and "$" skills of each agent, and what the message box offers right now.
  let tools = {};
  let suggestion;
  // The files found for the last "@" typed, and what was last asked for.
  let foundFiles;
  let askedFiles;
  // Threads picked with "@" for the message being written.
  let mentions = [];
  let threadsToMention = [];
  const options = byId('options');
  /** The latest picker state, for redrawing the settings when another model is chosen. */
  let choices;
  const problem = byId('problem');
  /** Drawn items by id, so unchanged ones keep their place, selection and open state. */
  const drawn = new Map();
  /** Requests already answered here, so a button can't be pressed twice. */
  const answered = new Set();
  /** What is filled in per question, so a redraw doesn't lose it. */
  const drafts = new Map();
  let threadId;
  let isSending = false;
  /** Whether the last drawing was the chat, not a screen such as "Connect". */
  let isChatShown = false;
  /** Pasted or dropped images still being read, so Send waits for them. */
  let reading = Promise.resolve();
  /** T3's limit, checked here so a huge file isn't read at all. */
  const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
  let hasPending = false;

  const post = (type, more) => vscode.postMessage({ type, ...more });

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function button(text, onClick, className) {
    const node = el('button', className, text);
    node.addEventListener('click', onClick);
    return node;
  }

  /** Makes hidden characters visible, so a command can't be made to look like another one. */
  const plain = (text) =>
    String(text).replace(
      // eslint-disable-next-line no-control-regex -- finding control characters is the point
      /[\u0000-\u0008\u000b-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g,
      (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')
    );

  function fold(summary, body, status) {
    const node = el('details', 'tool ' + status);
    node.append(el('summary', undefined, summary));
    if (body) node.append(el('pre', undefined, body));
    return node;
  }

  /** The command inside a shell wrapper, for one-line summaries. Approvals show everything. */
  function inner(command) {
    const first = command.split('\n')[0];
    return /(?:pwsh|powershell|bash|zsh|sh|cmd)(?:\.exe)?"?\s+(?:-Command|-lc|-c|\/c)\s+(['"]?)(.+)\1$/i.exec(first)?.[2] ?? first;
  }

  /** One button per choice; approving once is the main one. */
  function choiceRow(item) {
    const row = el('div', 'row');
    const handleDecision = (decision) => () => {
      answered.add(item.requestId);
      row.querySelectorAll('button').forEach((b) => (b.disabled = true));
      post('decide', { threadId, requestId: item.requestId, decision });
    };
    for (const { decision, label, warning } of item.choices) {
      const node = button(plain(label), handleDecision(decision), decision === 'accept' ? undefined : 'quiet');
      if (warning) node.title = plain(warning);
      row.append(node);
    }
    return row;
  }

  function approval(item) {
    if (!item.isPending) {
      const outcome = item.status === 'completed' ? 'approved' : item.status === 'cancelled' ? 'not approved' : item.status;
      return fold(`Approval ${outcome}: ${inner(plain(item.prompt ?? item.requestKind ?? ''))}`, plain(item.prompt ?? ''), item.status);
    }
    const card = el('section', 'approval');
    card.append(el('strong', undefined, `Approval needed: ${item.requestKind ?? 'action'}`));
    if (item.reason) card.append(el('div', 'text', plain(item.reason)));
    if (item.prompt) card.append(el('pre', undefined, plain(item.prompt)));
    if (answered.has(item.requestId)) {
      card.append(el('div', 'muted', 'Answer sent…'));
      return card;
    }
    // Warnings are shown, not only on hover.
    for (const { label, warning } of item.choices) {
      if (warning) card.append(el('div', 'warning', plain(`${label}: ${warning}`)));
    }
    card.append(choiceRow(item));
    return card;
  }

  /** What would be sent for one question: the chosen options and any typed text. */
  function chosen(question, draft) {
    const text = draft.text.trim();
    const values = [...draft.picked, ...(text ? [text] : [])];
    return question.multiSelect ? values : values[0];
  }

  /** A listener that submits on Enter; Shift+Enter still starts a new line. */
  const handleEnter = (submit) => (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      submit();
    }
  };

  function draftFor(requestId, question) {
    const key = `${requestId}\n${question.id}`;
    if (!drafts.has(key)) drafts.set(key, { picked: new Set(), text: question.initialAnswer ?? '' });
    return drafts.get(key);
  }

  /** Questions that are no longer open, with what was answered. */
  function answeredQuestions(item) {
    const node = el('div', 'asked');
    for (const question of item.questions ?? []) {
      node.append(el('div', 'text', plain(question.question)));
      const value = [item.answers?.[question.id] ?? []].flat().join(', ');
      node.append(el('div', 'muted', value ? `Answer: ${plain(value)}` : 'Not answered'));
    }
    return node;
  }

  function optionRow(question, option, name, draft) {
    const value = option.value ?? option.label;
    const box = el('input');
    box.type = question.multiSelect ? 'checkbox' : 'radio';
    box.name = name;
    box.checked = draft.picked.has(value);
    const words = el('span', undefined, plain(option.label));
    if (option.description && option.description !== option.label) words.append(el('span', 'muted', plain(option.description)));
    const label = el('label', 'option');
    label.append(box, words);
    return { label, box, value };
  }

  function answerField(hasOptions, text) {
    const field = el('textarea');
    field.rows = hasOptions ? 1 : 3;
    field.placeholder = hasOptions ? 'Or type your own answer' : 'Type your answer';
    field.value = text;
    return field;
  }

  /** Keeps the draft up to date. With one answer only, an option and typed text replace each other. */
  function followDraft(question, draft, rows, other, handleChange) {
    for (const { box, value } of rows) {
      box.addEventListener('change', () => {
        if (!question.multiSelect) {
          draft.picked.clear();
          draft.text = '';
          if (other) other.value = '';
        }
        if (box.checked) draft.picked.add(value);
        else draft.picked.delete(value);
        handleChange();
      });
    }
    other?.addEventListener('input', () => {
      draft.text = other.value;
      if (!question.multiSelect && other.value) {
        draft.picked.clear();
        rows.forEach(({ box }) => (box.checked = false));
      }
      handleChange();
    });
  }

  /** One question: its options, and room to type another answer. */
  function questionGroup(question, name, draft, { handleChange, handleSubmit }) {
    const group = el('fieldset');
    group.append(el('legend', 'text', plain(question.question)));
    const rows = (question.options ?? []).map((option) => optionRow(question, option, name, draft));
    group.append(...rows.map((row) => row.label));
    const hasField = question.allowCustomAnswer !== false || !rows.length;
    const other = hasField ? answerField(rows.length > 0, draft.text) : undefined;
    if (other) {
      other.addEventListener('keydown', handleEnter(handleSubmit));
      group.append(other);
    }
    followDraft(question, draft, rows, other, handleChange);
    return group;
  }

  function questionCard(item) {
    if (!item.isPending) return answeredQuestions(item);
    const questions = item.questions ?? [];
    const card = el('section', 'approval');
    card.append(el('strong', undefined, 'The agent asks'));
    const isSent = answered.has(item.requestId);
    const answers = () => Object.fromEntries(questions.map((q) => [q.id, chosen(q, draftFor(item.requestId, q))]));
    const isComplete = () => questions.every((q) => q.required === false || answers()[q.id]?.length);
    const handleSubmit = () => {
      if (answered.has(item.requestId) || !isComplete()) return;
      answered.add(item.requestId);
      card.querySelectorAll('input, textarea, button').forEach((node) => (node.disabled = true));
      post('answer', { threadId, requestId: item.requestId, answers: answers() });
    };
    const answerButton = button('Answer', handleSubmit);
    const handleChange = () => (answerButton.disabled = isSent || !isComplete());
    questions.forEach((question, index) => {
      const draft = draftFor(item.requestId, question);
      const group = questionGroup(question, `${item.requestId}-${index}`, draft, { handleChange, handleSubmit });
      group.disabled = isSent;
      card.append(group);
    });
    handleChange();
    const row = el('div', 'row');
    row.append(button('Open in T3', () => post('openInT3'), 'quiet'), answerButton);
    card.append(row);
    if (isSent) card.append(el('div', 'muted', 'Answer sent…'));
    return card;
  }

  function userMessage(item) {
    const node = el('div', 'user');
    node.append(el('div', 'text', item.text ?? ''));
    for (const name of item.files ?? []) node.append(el('div', 'muted', `Attached: ${name}`));
    return node;
  }

  /** A fold that asks for output T3 left out, when it is opened. */
  function askingForOutput(node, item) {
    if (item.outputOmitted) {
      node.addEventListener('toggle', () => node.open && post('output', { itemId: item.id }));
    }
    return node;
  }

  function commandRun(item) {
    const command = item.input ?? item.title ?? 'command';
    const body = item.output ? `${command}\n\n${item.output}` : command;
    const verb = { completed: 'Ran', running: 'Running', waiting: 'Waiting', cancelled: 'Not run', failed: 'Failed' };
    // T3 titles its own steps, such as preparing the workspace.
    const summary = item.title ?? `${verb[item.status] ?? item.status}: ${inner(command)}`;
    return askingForOutput(fold(summary, body, item.status), item);
  }

  function toolCall(item) {
    const summary = `Tool: ${item.toolName ?? item.title ?? 'unnamed'}`;
    const body = [item.input, item.output].filter(Boolean).join('\n\n');
    return askingForOutput(fold(summary, body, item.status), item);
  }

  /** Sign-in notices come by the dozen: say what they are, and list the names by plugin. */
  function noticeFold(lines) {
    const byPlugin = new Map();
    const others = [];
    for (const line of lines) {
      const name = /^MCP server (\S+) needs a sign-in$/.exec(line)?.[1];
      if (!name) {
        others.push(line);
        continue;
      }
      const parts = name.replace(/^plugin:/, '').split(':');
      const server = parts.pop();
      const plugin = parts.join(':') || 'other';
      byPlugin.set(plugin, [...(byPlugin.get(plugin) ?? []), server]);
    }
    const signIns = lines.length - others.length;
    if (!signIns) return fold(`${lines.length} notices`, lines.join('\n'), '');
    const summary = others.length ? `${lines.length} notices, ${signIns} about sign-in` : `${signIns} connectors need a sign-in`;
    const names = [...byPlugin].map(([plugin, servers]) => `${plugin}: ${servers.join(', ')}`);
    return fold(summary, [...others, ...names].join('\n'), '');
  }

  /** A changed file; a click shows what changed in VS Code's own diff view. */
  function changedFile(item) {
    const line = el('button', 'muted linklike', `Changed ${item.fileName} +${item.additions ?? 0} −${item.deletions ?? 0}`);
    line.title = 'Show the changes';
    line.addEventListener('click', () => post('openDiff', { itemId: item.id }));
    return line;
  }

  function draw(item) {
    switch (item.type) {
      case 'user_message':
        return userMessage(item);
      case 'assistant_message':
        return window.skirnirMarkdown(item.text ?? '');
      case 'reasoning':
        return item.text ? fold('Thinking', item.text, item.status) : null;
      case 'command_execution':
        return commandRun(item);
      case 'file_change':
        return changedFile(item);
      case 'dynamic_tool':
        return toolCall(item);
      case 'proposed_plan':
        return window.skirnirMarkdown(item.text ?? '');
      case 'todo_list':
        return fold('Plan', item.steps ?? '', item.status);
      case 'approval_request':
        return approval(item);
      case 'user_input_request':
        return questionCard(item);
      case 'checkpoint':
        return null;
      case 'notices':
        return noticeFold(item.lines);
      default:
        return el('div', 'muted', item.title || item.note || item.type.replace(/_/g, ' '));
    }
  }

  /** Agents can report dozens of notices at once, which would bury the answer. */
  function group(items) {
    const grouped = [];
    for (const item of items) {
      const last = grouped[grouped.length - 1];
      const line = item.title || item.note || '';
      if (item.type !== 'system_notice') grouped.push(item);
      else if (last?.type === 'notices') last.lines.push(line);
      else if (last?.type === 'system_notice') {
        grouped[grouped.length - 1] = { id: `notices:${last.id}`, type: 'notices', lines: [last.title || last.note || '', line] };
      } else grouped.push(item);
    }
    return grouped;
  }

  /** The row above the items: how many are not shown, with a way to show more or read them in T3. */
  function earlierRow(earlier) {
    const row = el('div', 'muted earlier');
    row.append(el('span', undefined, `${earlier} earlier item${earlier === 1 ? '' : 's'} not shown. `));
    row.append(
      button('Show more', () => {
        isKeepingPlace = true;
        post('showEarlier');
      }, 'quiet'),
      button('Open in T3', () => post('openInT3'), 'quiet')
    );
    return row;
  }

  function drawItems(all, earlier) {
    lastItems = { items: all, earlier };
    const fromBottom = log.scrollHeight - log.scrollTop;
    const items = window.skirnirActivity.visible(all, activity);
    const isAtBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
    const nodes = [];
    if (earlier) nodes.push(earlierRow(earlier));
    for (const item of group(items)) {
      const key = JSON.stringify(item) + answered.has(item.requestId);
      let entry = drawn.get(item.id);
      if (!entry || entry.key !== key) {
        const node = draw(item);
        // Keep an opened fold open while its text grows.
        if (node && entry?.node?.open) node.open = true;
        entry = { key, node };
        drawn.set(item.id, entry);
      }
      if (entry.node) nodes.push(entry.node);
    }
    // Only move what changed, so reading and selecting aren't disturbed.
    nodes.forEach((node, i) => {
      if (log.children[i] !== node) log.insertBefore(node, log.children[i] ?? null);
    });
    while (log.children.length > nodes.length) log.lastChild.remove();
    if (isAtBottom) {
      log.scrollTop = log.scrollHeight;
    } else if (isKeepingPlace) {
      // Items were added above what is being read: keep the same distance from the bottom.
      log.scrollTop = log.scrollHeight - fromBottom;
      isKeepingPlace = false;
    }
  }

  function notice(text, label, type) {
    const node = el('div', 'notice');
    node.append(el('p', undefined, text));
    if (label) node.append(button(label, () => post(type)));
    return node;
  }

  const NOTICES = {
    stopped: () => notice('T3 is not running.', 'Start T3', 'start'),
    connect: () =>
      notice(
        'Connect once to chat with T3 here. Skírnir asks to read and operate threads, which includes approving what an agent wants to do. It only approves when you click.',
        'Connect',
        'connect'
      ),
    noProject: () => notice("This folder isn't a T3 project yet.", 'Add It', 'addProject'),
    connecting: () => notice('Connecting to T3…'),
    error: (screen) => {
      // The chat uses an undocumented part of T3. T3's own page doesn't depend on it.
      const fallback = button("Open T3's Page", () => post('openInT3'));
      fallback.className = 'quiet';
      const report = button('Report a Problem', () => post('reportProblem'));
      report.className = 'quiet';
      const node = notice(screen.message, 'Try Again', 'retry');
      node.append(' ', fallback, ' ', report);
      return node;
    },
  };

  /**
   * Fills the pickers. A list is only rebuilt and a value only set when what the extension says
   * changes, so an update doesn't close an open list or undo a choice for a new thread.
   */
  function drawChoices(picker, key) {
    const signature = JSON.stringify(picker.models);
    if (model.dataset.signature !== signature) {
      const groups = new Map();
      for (const item of picker.models) {
        if (!groups.has(item.group)) {
          const group = el('optgroup');
          group.label = item.group;
          groups.set(item.group, group);
        }
        groups.get(item.group).append(new Option(item.label, item.value));
      }
      model.replaceChildren(...(groups.size ? groups.values() : [new Option('Loading models…', '')]));
      model.dataset.signature = signature;
      delete model.dataset.applied;
    }
    if (!access.options.length) {
      access.replaceChildren(...picker.access.map((a) => new Option(a.label, a.value)));
    }
    apply(model, picker.model, key);
    apply(access, picker.chosenAccess, key);
    if (!mode.options.length) {
      mode.replaceChildren(...picker.modes.map((m) => new Option(m.label, m.value)));
    }
    apply(mode, picker.chosenMode, key);
    model.disabled = access.disabled = mode.disabled = picker.isLocked;
    choices = { ...picker, key };
    drawSettings();
  }

  /** One list per setting of the selected model, such as reasoning effort. */
  function drawSettings() {
    const settings = choices.models.find((m) => m.value === model.value)?.settings ?? [];
    // Only an agent that has a Plan mode gets the switch.
    mode.hidden = !choices.models.find((m) => m.value === model.value)?.canPlan;
    // Another model starts on its own defaults.
    const values = model.value === choices.model ? choices.values : {};
    const signature = JSON.stringify([choices.key, model.value, settings, values]);
    if (options.dataset.signature !== signature) {
      options.dataset.signature = signature;
      options.replaceChildren(...settings.map((setting) => settingList(setting, values[setting.id])));
    }
    options.hidden = !settings.length;
    options.querySelectorAll('select').forEach((list) => (list.disabled = choices.isLocked));
  }

  function settingList(setting, value) {
    const list = el('select');
    list.dataset.setting = setting.id;
    list.setAttribute('aria-label', setting.label);
    const named = (text) => `${setting.label}: ${text}`;
    if (setting.type === 'boolean') {
      list.dataset.boolean = 'true';
      list.append(new Option(named('Off'), 'false'), new Option(named('On'), 'true'));
      list.value = String(value ?? setting.currentValue ?? false);
    } else {
      const standard = setting.currentValue ?? setting.options?.find((o) => o.isDefault)?.id;
      // Without a default of its own, leaving it unset is a choice too.
      if (!standard) list.append(new Option(named('Default'), ''));
      for (const option of setting.options ?? []) list.append(new Option(named(option.label), option.id));
      list.value = value ?? standard ?? '';
    }
    list.addEventListener('change', () => {
      if (threadId) post('change', { threadId, model: model.value, options: settingValues() });
    });
    return list;
  }

  function settingValues() {
    return Object.fromEntries(
      [...options.querySelectorAll('select')].map((list) => [
        list.dataset.setting,
        list.dataset.boolean ? list.value === 'true' : list.value,
      ])
    );
  }

  function apply(select, value, key) {
    const applied = `${key}\n${value}`;
    if (value && select.dataset.applied !== applied) {
      select.value = value;
      select.dataset.applied = applied;
    }
  }

  function closeSuggestions() {
    suggestion = undefined;
    suggestBox.hidden = true;
    suggestBox.replaceChildren();
  }

  function drawSuggestions() {
    const agent = model.value.split('\n')[0];
    const query = window.skirnirComplete.fileQuery(input.value, input.selectionStart);
    if (query !== null && query !== askedFiles) {
      askedFiles = query;
      post('findFiles', { text: query });
    } else if (query === null) {
      askedFiles = undefined;
    }
    const found = window.skirnirComplete.suggest(input.value, input.selectionStart, tools[agent], foundFiles, threadsToMention);
    if (!found) return closeSuggestions();
    suggestion = { ...found, selected: 0 };
    showSuggestions();
  }

  function showSuggestions() {
    suggestBox.replaceChildren(
      ...suggestion.items.map((item, index) => {
        const row = button('', () => undefined, index === suggestion.selected ? 'suggestion selected' : 'suggestion');
        row.setAttribute('role', 'option');
        row.append(el('span', 'suggestion-name', item.label), el('span', 'suggestion-detail', item.detail));
        // Mouse down, not click, so the message box keeps its focus and caret.
        row.addEventListener('mousedown', (event) => {
          event.preventDefault();
          chooseSuggestion(index);
        });
        return row;
      })
    );
    suggestBox.hidden = false;
  }

  function chooseSuggestion(index) {
    const { threadId } = suggestion.items[index];
    if (threadId && !mentions.includes(threadId)) mentions.push(threadId);
    const done = window.skirnirComplete.apply(input.value, input.selectionStart, suggestion.from, suggestion.items[index].insert);
    input.value = done.text;
    input.setSelectionRange(done.caret, done.caret);
    closeSuggestions();
    input.focus();
  }

  /** Arrow keys move through the offer, Enter or Tab take it, Escape drops it. Returns whether the key was used. */
  function handleSuggestionKey(event) {
    const last = suggestion.items.length - 1;
    const moves = { ArrowDown: 1, ArrowUp: -1 };
    if (event.key in moves) {
      const next = suggestion.selected + moves[event.key];
      suggestion.selected = next < 0 ? last : next > last ? 0 : next;
      showSuggestions();
    } else if ((event.key === 'Enter' && !event.shiftKey && !event.ctrlKey && !event.metaKey) || event.key === 'Tab') {
      chooseSuggestion(suggestion.selected);
    } else if (event.key === 'Escape') {
      closeSuggestions();
    } else {
      return false;
    }
    event.preventDefault();
    return true;
  }

  /** What goes with the next message, each removable. */
  function drawChips(pending) {
    const chips = byId('chips');
    chips.hidden = !pending.length;
    chips.replaceChildren(
      ...pending.map((item) => {
        const chip = button(item.label, () => post('detach', { itemId: item.id }), 'quiet chip');
        chip.append(' ', el('span', 'codicon codicon-close'));
        chip.title = `Remove ${item.label}`;
        return chip;
      })
    );
    hasPending = pending.length > 0;
  }

  function render(state) {
    const isChat = state.screen.name === 'chat';
    bar.hidden = !isChat;
    composer.hidden = !isChat;
    threadsToMention = isChat
      ? [...(state.threads ?? []), ...(state.elsewhere ?? [])].filter((t) => t.id !== state.threadId).map(({ id, title }) => ({ id, title }))
      : [];
    const wasChatShown = isChatShown;
    isChatShown = isChat;
    if (!isChat) {
      setPanel(false);
      threadId = undefined;
      drawn.clear();
      log.replaceChildren(NOTICES[state.screen.name](state.screen));
      return;
    }
    // Only on arriving at a thread: a redraw must keep what is typed and any error message.
    if (state.threadId !== threadId || !wasChatShown) {
      threadId = state.threadId;
      drawn.clear();
      log.replaceChildren();
      input.value = '';
      isSending = false;
      problem.hidden = true;
    }
    drawHeader(state);
    drawComposer(state);
    drawLog(state);
  }

  /** Asks the extension to change a thread; choosing one also closes the list. */
  function act(type, id) {
    post(type, { threadId: id });
    if (type === 'select') setPanel(false);
  }

  function setPanel(isOpen) {
    panel.hidden = !isOpen;
    byId('history').setAttribute('aria-expanded', String(isOpen));
    if (isOpen) {
      drawEntries();
      search.focus();
    }
  }

  function drawEntries() {
    const { here, there } = window.skirnirThreadList.scoped(threads, elsewhere, scope);
    window.skirnirThreadList.draw(byId('entries'), here, {
      query: search.value,
      openId: threadId,
      act,
      elsewhere: there,
    });
  }

  /** The choice of folders to list, with a mark when threads of other folders wait for you. */
  function drawScope() {
    const picker = byId('scope');
    const choices = window.skirnirThreadList.scopeChoices(projects, elsewhere, folder);
    // A folder that has no threads left can't stay chosen.
    if (!choices.some((c) => c.value === scope)) scope = '';
    picker.hidden = !projects.length;
    picker.replaceChildren(...choices.map((c) => new Option(c.label, c.value)));
    picker.value = scope;
  }

  function drawHeader(state) {
    threads = state.threads;
    elsewhere = state.elsewhere;
    projects = state.projects;
    folder = state.folder ?? '';
    const open = [...threads, ...elsewhere].find((t) => t.id === state.threadId);
    drawScope();
    byId('title').textContent = open ? open.title : 'New thread';
    const pin = byId('pin');
    pin.hidden = !open;
    pin.replaceChildren(el('span', `codicon codicon-${open?.isPinned ? 'star-full' : 'star-empty'}`));
    pin.title = open?.isPinned ? 'Unpin this thread' : 'Pin this thread';
    // A thread that waits for you is flagged even while the list is closed.
    byId('history').classList.toggle('needs', [...threads, ...elsewhere].some((t) => t.hasRequest));
    if (!panel.hidden) drawEntries();
  }

  /** Messages waiting for the agent, each with edit, send now and remove; a held queue can be resumed. */
  function drawQueue(queue) {
    const box = byId('queue');
    box.hidden = !queue.length;
    const held = queue.some((q) => q.isHeld);
    const rows = queue.map((q) => {
      const row = el('div', 'row queued');
      row.append(el('span', 'queued-text', q.text || '(message)'));
      for (const [name, type] of [['edit', 'queueEdit'], ['play', 'queueStart'], ['close', 'queueRemove']]) {
        const made = button('', () => post(type, { itemId: q.runId }), 'quiet');
        made.append(el('span', `codicon codicon-${name}`));
        row.append(made);
      }
      const [edit, start, remove] = [...row.querySelectorAll('button')];
      edit.title = 'Edit this message';
      start.title = 'Send it now, ahead of the others';
      remove.title = 'Remove it from the queue';
      return row;
    });
    if (held) {
      const resume = button('Resume queue', () => post('queueResume', {}), 'quiet');
      resume.title = 'The queue stopped when the run was stopped; send the queued messages now';
      rows.unshift(resume);
    }
    box.replaceChildren(...rows);
  }

  /** For a new thread in a repository: work in the folder, or in a worktree made from a branch. */
  function drawWhere(branches) {
    where.hidden = !branches;
    if (!branches) return;
    const key = JSON.stringify(branches);
    if (where.dataset.key === key) return;
    where.dataset.key = key;
    const kept = where.value;
    const current = branches.current ? ` (${branches.current})` : '';
    where.replaceChildren(
      new Option(`In the folder${current}`, 'folder'),
      ...branches.names.map((name) => new Option(`New worktree from ${name}`, `worktree:${name}`))
    );
    if ([...where.options].some((o) => o.value === kept)) where.value = kept;
  }

  function drawComposer(state) {
    drawWhere(state.where);
    drawQueue(state.queue ?? []);
    byId('working').hidden = !state.isWorking;
    byId('stop').hidden = !state.isWorking;
    const sendLabel = !state.threadId ? 'Start the thread' : state.isWorking ? 'Queue: send this after the turn that is running' : 'Send';
    byId('send').title = `${sendLabel} (Enter)`;
    byId('send').setAttribute('aria-label', sendLabel);
    byId('steer').hidden = !(state.threadId && state.isWorking);
    byId('picker').hidden = !state.picker;
    if (!state.picker) options.hidden = true;
    input.placeholder = state.threadId
      ? 'Reply (Enter to send, Shift+Enter for a new line)'
      : 'What should the agent do? (Enter to start)';
    drawChips(state.pending);
    tools = state.tools ?? {};
    if (state.picker) drawChoices(state.picker, state.threadId ?? '');
  }

  function drawLog(state) {
    if (!state.threadId) {
      const list = el('div', 'notice');
      for (const thread of state.threads.slice(0, 10)) {
        const label = (thread.hasRequest ? '● ' : '') + thread.title;
        list.append(button(label, () => post('select', { threadId: thread.id }), 'quiet row-button'));
      }
      if (!state.threads.length) list.append(el('p', 'muted', 'No threads for this folder yet. Type below to start one.'));
      log.replaceChildren(list);
    } else if (state.isLoading) {
      log.replaceChildren(el('div', 'muted', 'Loading…'));
      drawn.clear();
    } else {
      drawItems(state.items, state.earlier);
    }
  }

  function showProblem(text) {
    problem.textContent = text;
    problem.hidden = false;
  }

  /** @param {string} [delivery] 'steer' adds the message to the running turn; otherwise it waits for it. */
  function handleSend(delivery) {
    void reading.then(() => {
      if (isSending || (!input.value.trim() && !hasPending)) return;
      isSending = true;
      problem.hidden = true;
      post('send', { text: input.value, model: model.value, access: access.value, mode: mode.value, where: where.value, mentions: mentions.map((threadId) => ({ threadId })), options: settingValues(), delivery });
    });
  }

  /** @param {File[]} files Pasted or dropped images, handed to the extension as bytes. */
  function addImages(files) {
    reading = reading
      .then(async () => {
        const large = files.find((file) => file.size > MAX_IMAGE_BYTES);
        if (large) {
          showProblem(`${large.name} is over T3's limit of 10 MB.`);
          return;
        }
        const images = await Promise.all(
          files.map(async (file) => ({
            name: file.name,
            mimeType: file.type,
            bytes: new Uint8Array(await file.arrayBuffer()),
          }))
        );
        post('addImages', { images });
      })
      .catch(() => showProblem("That image couldn't be read."));
  }

  function handlePaste(event) {
    const { clipboardData } = event;
    const images = [...clipboardData.files].filter((file) => file.type.startsWith('image/'));
    // Text copied along with a picture, as from a document, is pasted as text.
    if (!images.length || clipboardData.getData('text/plain')) return;
    event.preventDefault();
    addImages(images);
  }

  /** Whether a drag carries files, from the desktop or from VS Code. Dragged text is left alone. */
  function hasFiles(event) {
    return event.dataTransfer.types.some((type) => type === 'Files' || type === 'text/uri-list');
  }

  function handleDragOver(event) {
    if (!hasFiles(event)) return;
    // Without this the drop would open the file instead.
    event.preventDefault();
    document.body.classList.toggle('dropping', !composer.hidden);
  }

  function handleDragLeave(event) {
    // Only when the drag leaves the page, not when it moves between elements.
    if (!event.relatedTarget) document.body.classList.remove('dropping');
  }

  function handleDrop(event) {
    document.body.classList.remove('dropping');
    if (!hasFiles(event)) return;
    event.preventDefault();
    if (composer.hidden) return;
    problem.hidden = true;
    const files = [...event.dataTransfer.files];
    if (files.length) {
      addImages(files);
      return;
    }
    const uris = event.dataTransfer
      .getData('text/uri-list')
      .split(/\r?\n/)
      .filter((line) => line && !line.startsWith('#'));
    post('addUris', { uris });
  }

  const activityChoice = byId('activity');
  activityChoice.replaceChildren(...window.skirnirActivity.MODES.map((m) => new Option(m.label, m.value)));
  activityChoice.value = window.skirnirActivity.MODES.some((m) => m.value === activity) ? activity : 'all';
  activityChoice.addEventListener('change', () => {
    activity = activityChoice.value;
    vscode.setState({ ...vscode.getState(), activity });
    drawItems(lastItems.items, lastItems.earlier);
  });
  byId('history').addEventListener('click', () => setPanel(panel.hidden));
  byId('scope').addEventListener('change', (event) => {
    scope = event.target.value;
    vscode.setState({ ...vscode.getState(), scope });
    drawEntries();
  });
  search.addEventListener('input', drawEntries);
  search.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') setPanel(false);
  });
  byId('pin').addEventListener('click', () => {
    const open = [...threads, ...elsewhere].find((t) => t.id === threadId);
    if (open) post(open.isPinned ? 'unpin' : 'pin', { threadId });
  });
  // On an open thread a choice is a change; for a new one it waits for the first message.
  model.addEventListener('change', () => {
    drawSettings();
    if (threadId) post('change', { threadId, model: model.value });
  });
  access.addEventListener('change', () => threadId && post('change', { threadId, access: access.value }));
  mode.addEventListener('change', () => threadId && post('change', { threadId, mode: mode.value }));
  byId('new').addEventListener('click', () => {
    setPanel(false);
    post('select', { threadId: '' });
    input.focus();
  });
  byId('open').addEventListener('click', () => post('openInT3'));
  byId('handOver').addEventListener('click', () => post('handOver'));
  byId('send').addEventListener('click', () => handleSend());
  byId('steer').addEventListener('click', () => handleSend('steer'));
  byId('addFile').addEventListener('click', () => post('attachFile'));
  byId('addSelection').addEventListener('click', () => post('attachSelection'));
  byId('stop').addEventListener('click', () => post('stop'));
  input.addEventListener('paste', handlePaste);
  window.addEventListener('dragover', handleDragOver);
  window.addEventListener('dragleave', handleDragLeave);
  window.addEventListener('drop', handleDrop);
  // Ctrl+Enter or Cmd+Enter steers while the agent works; Enter queues.
  input.addEventListener('input', drawSuggestions);
  input.addEventListener('blur', closeSuggestions);
  input.addEventListener('keydown', (event) => {
    if (suggestion && handleSuggestionKey(event)) return;
    const isSteering = (event.ctrlKey || event.metaKey) && !byId('steer').hidden;
    handleEnter(() => handleSend(isSteering ? 'steer' : undefined))(event);
  });

  window.addEventListener('message', ({ data }) => {
    if (data.type === 'state') {
      render(data.state);
    } else if (data.type === 'files') {
      foundFiles = { query: String(data.query ?? ''), files: Array.isArray(data.files) ? data.files.map(String) : [] };
      drawSuggestions();
    } else if (data.type === 'sent') {
      input.value = '';
      mentions = [];
      closeSuggestions();
      isSending = false;
    } else if (data.type === 'problem') {
      showProblem(data.text);
      delete model.dataset.applied;
      delete access.dataset.applied;
      delete mode.dataset.applied;
      delete options.dataset.signature;
      isSending = false;
      answered.clear();
    }
  });
  post('ready');
})();
