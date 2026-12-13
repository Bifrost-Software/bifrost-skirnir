// Colours the code in answers. A small scanner, not a full parser: it knows comments, strings, numbers, keywords and
// a few names per language, which is what makes code readable. Nothing here touches the page; it only returns tokens.
(function () {
  /** Past this, code is left plain: a long block is rarely worth the time, and answers are redrawn as they stream. */
  const MOST = 20000;

  const words = (text) => new Set(text.split(/\s+/).filter(Boolean));
  const sticky = (pattern) => new RegExp(pattern.source, 'y');

  const KEYWORDS = {
    js: words(`async await break case catch class const continue debugger default delete do else enum export extends finally for from function if implements import in instanceof interface let new of private protected public readonly return satisfies static super switch this throw try type typeof var void while with yield as declare keyof namespace abstract`),
    python: words(`and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield match case`),
    shell: words(`if then else elif fi for while until do done case esac in function return export local set unset source`),
    java: words(`abstract assert boolean break byte case catch char class const continue default do double else enum extends final finally float for goto if implements import instanceof int interface long native new package private protected public return short static strictfp super switch synchronized this throw throws transient try void volatile while record var sealed permits fun val when object is override data internal open lateinit suspend namespace using string bool foreach in out ref params`),
    c: words(`auto break case char const continue default do double else enum extern float for goto if inline int long register restrict return short signed sizeof static struct switch typedef union unsigned void volatile while class namespace template typename public private protected virtual new delete using this try catch throw nullptr operator constexpr bool`),
    go: words(`break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var`),
    rust: words(`as async await break const continue crate dyn else enum extern fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait type unsafe use where while`),
    swift: words(`associatedtype class deinit enum extension fileprivate func import init inout internal let open operator private protocol public rethrows static struct subscript typealias var break case continue default defer do else fallthrough for guard if in repeat return switch where while as catch throw throws try async await`),
    sql: words(`select from where and or not insert into values update set delete create table alter drop index join left right inner outer on group by order having limit offset as distinct union all null is in like between case when then else end primary key foreign references default`),
  };
  const CONSTANTS = words('true false null undefined NaN Infinity None True False nil self this iota');

  const ALIASES = {
    js: ['js', 'javascript', 'jsx', 'mjs', 'cjs', 'ts', 'typescript', 'tsx'],
    python: ['py', 'python'],
    shell: ['sh', 'bash', 'zsh', 'shell'],
    java: ['java', 'kotlin', 'kt', 'csharp', 'cs', 'c#'],
    c: ['c', 'cpp', 'c++', 'h', 'hpp', 'cc'],
    go: ['go', 'golang'],
    rust: ['rust', 'rs'],
    swift: ['swift'],
    sql: ['sql'],
    json: ['json', 'jsonc', 'json5'],
    yaml: ['yaml', 'yml', 'toml', 'ini'],
    css: ['css', 'scss', 'less'],
    html: ['html', 'xml', 'svg', 'vue'],
    diff: ['diff', 'patch'],
  };
  const FAMILY = Object.fromEntries(Object.entries(ALIASES).flatMap(([family, names]) => names.map((name) => [name, family])));

  const STRING = /"(?:[^"\\\n]|\\.)*"?|'(?:[^'\\\n]|\\.)*'?|`(?:[^`\\]|\\[\s\S])*`?/;
  const TRIPLE = /"""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$)/;
  const SLASHES = /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/;
  const HASH = /#[^\n]*/;
  const DASHES = /--[^\n]*/;
  const NUMBER = /\b0[xX][\da-fA-F_]+\b|\b\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?\b/;
  const WORD = /[A-Za-z_$][\w$]*/;

  /** What a word is: a keyword, a constant, a type (written with a capital), a function being called, or nothing special. */
  function wordType(family) {
    const keywords = KEYWORDS[family] ?? new Set();
    const isSql = family === 'sql';
    return (word, code, end) => {
      if (keywords.has(isSql ? word.toLowerCase() : word)) return 'keyword';
      if (CONSTANTS.has(word)) return 'constant';
      if (/^[A-Z][A-Za-z0-9]*$/.test(word) && /[a-z]/.test(word)) return 'type';
      return code.charAt(end) === '(' ? 'function' : null;
    };
  }

  const isKey = (code, end) => /^\s*:/.test(code.slice(end, end + 40));

  /** The rules of a language, first match wins. A rule's type can be a function of what matched. */
  function rulesFor(family) {
    const string = { re: sticky(STRING), type: 'string' };
    const number = { re: sticky(NUMBER), type: 'number' };
    const word = { re: sticky(WORD), type: wordType(family) };
    switch (family) {
      case 'python':
        return [{ re: sticky(HASH), type: 'comment' }, { re: sticky(TRIPLE), type: 'string' }, string, number, word];
      case 'shell':
        return [{ re: sticky(HASH), type: 'comment' }, string, { re: sticky(/\$(?:\{[^}\n]*\}|[A-Za-z_]\w*|\d)/), type: 'variable' }, number, word];
      case 'sql':
        return [{ re: sticky(DASHES), type: 'comment' }, { re: sticky(/\/\*[\s\S]*?(?:\*\/|$)/), type: 'comment' }, string, number, word];
      case 'json':
        return [{ re: sticky(/"(?:[^"\\\n]|\\.)*"?/), type: (_m, code, end) => (isKey(code, end) ? 'property' : 'string') }, number, word];
      case 'yaml':
        return [{ re: sticky(HASH), type: 'comment' }, { re: sticky(/[\w.-]+(?=:(?:\s|$))/), type: 'property' }, string, number, word];
      case 'css':
        return [
          { re: sticky(/\/\*[\s\S]*?(?:\*\/|$)/), type: 'comment' },
          string,
          { re: sticky(/#[\da-fA-F]{3,8}\b/), type: 'number' },
          { re: sticky(/\b\d[\d.]*(?:px|em|rem|%|vh|vw|s|ms|deg|fr)?\b/), type: 'number' },
          { re: sticky(/@[\w-]+/), type: 'keyword' },
          { re: sticky(/-{0,2}[A-Za-z][\w-]*(?=\s*:)/), type: 'property' },
        ];
      case 'html':
        return [
          { re: sticky(/<!--[\s\S]*?(?:-->|$)/), type: 'comment' },
          { re: sticky(/<\/?[A-Za-z][\w:-]*/), type: 'keyword' },
          { re: sticky(/[\w:@.-]+(?==)/), type: 'property' },
          string,
        ];
      default:
        // The C family and JavaScript: // and /* */ comments.
        return [{ re: sticky(SLASHES), type: 'comment' }, string, number, word];
    }
  }

  /** Lines of a diff: added, removed and the markers between hunks. */
  function diffTokens(code) {
    const kinds = { '+': 'added', '-': 'removed', '@': 'meta' };
    return code.split('\n').flatMap((line, index, all) => {
      const kind = /^(\+\+\+|---)/.test(line) ? 'meta' : kinds[line.charAt(0)];
      const text = index < all.length - 1 ? `${line}\n` : line;
      return text ? [{ type: kind ?? null, text }] : [];
    });
  }

  /** Joins neighbours of the same kind, so the page draws few nodes. */
  function merged(tokens) {
    const out = [];
    for (const token of tokens) {
      const last = out[out.length - 1];
      if (last && last.type === token.type) last.text += token.text;
      else out.push({ ...token });
    }
    return out;
  }

  /**
   * The code as pieces, each with a kind (`keyword`, `string`, `number`, `comment`, `constant`, `type`, `function`,
   * `property`, `variable`, `added`, `removed`, `meta`) or null for plain text. Unknown languages stay plain.
   * @param {string} code
   * @param {string} [language] The word after the opening fence.
   * @returns {{ type: string | null, text: string }[]}
   */
  function tokens(code, language) {
    const family = FAMILY[String(language ?? '').toLowerCase()];
    if (!family || code.length > MOST) return [{ type: null, text: code }];
    if (family === 'diff') return merged(diffTokens(code));
    const rules = rulesFor(family);
    const out = [];
    let at = 0;
    let plain = 0;
    const flush = (to) => {
      if (to > plain) out.push({ type: null, text: code.slice(plain, to) });
    };
    while (at < code.length) {
      let hit = null;
      for (const rule of rules) {
        rule.re.lastIndex = at;
        const found = rule.re.exec(code);
        if (found && found[0].length) {
          const end = at + found[0].length;
          const type = typeof rule.type === 'function' ? rule.type(found[0], code, end) : rule.type;
          hit = { end, type };
          break;
        }
      }
      if (hit?.type) {
        flush(at);
        out.push({ type: hit.type, text: code.slice(at, hit.end) });
        plain = hit.end;
      }
      at = hit ? hit.end : at + 1;
    }
    flush(code.length);
    return merged(out);
  }

  window.skirnirHighlight = { tokens };
})();
