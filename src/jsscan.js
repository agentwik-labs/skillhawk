// A small JS/TS lexer for counting braces: skips strings, template literals (but counts code inside ${...}), regex
// literals and comments. Not a parser: enough to find where a block ends without a dependency.
//   blockEnd(lines, start) -> index of the line where the block opened on or after `start` closes.

const REGEX_AFTER = new Set('(,=:[!&|?{};+-*%<>~^'.split(''));
const REGEX_KEYWORDS = /\b(return|typeof|case|do|else|in|of|new|delete|void|throw|yield|await)$/;

/**
 * Index of the line where the first body brace at paren depth 0 (on or after line `start`) is closed, or the last line
 * when it never closes. Braces in default parameters and type annotations inside (...) do not open the body.
 */
export function blockEnd(lines, start, { maxLines = 5000 } = {}) {
  const text = lines.slice(start, start + maxLines).join('\n');
  let line = start, depth = 0, parens = 0, started = false, typeDepth = 0, brackets = 0, angles = 0, arrow = false;
  // a `function` declaration's body is always outside its parentheses; only an arrow header can open a body inside them
  const fnDecl = /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\b/.test(lines[start] || '');
  const TYPE_WORDS = new Set(['extends', 'is', 'keyof', 'typeof', 'infer', 'as', 'satisfies', 'implements']);
  const stack = []; // template nesting: depth at which each `${` was opened
  let prev = ''; // last significant character (for regex vs division)
  let word = ''; // last identifier (for `return /re/`)
  let i = 0;
  const n = text.length;
  const skipString = (q) => { i++; while (i < n) { const c = text[i]; if (c === '\\') { i += 2; continue; } if (c === q) { i++; return; } if (c === '\n') return; i++; } };
  // returns true when the template ended, false when it stopped at `${`
  const skipTemplateText = () => { while (i < n) { const c = text[i]; if (c === '\\') { i += 2; continue; } if (c === '\n') line++; if (c === '`') { i++; return true; } if (c === '$' && text[i + 1] === '{') { i += 2; return false; } i++; } return true; };
  const skipRegex = () => { i++; let cls = false; while (i < n) { const c = text[i]; if (c === '\\') { i += 2; continue; } if (c === '\n') return; if (cls) { if (c === ']') cls = false; } else if (c === '[') cls = true; else if (c === '/') { i++; while (/[a-z]/i.test(text[i] || '')) i++; return; } i++; } };
  while (i < n) {
    const c = text[i];
    if (c === '\n') { line++; i++; continue; }
    if (c === ' ' || c === '\t' || c === '\r') { i++; continue; }
    // `//` right after `:` is a URL in JSX text (<Prefix>https://</Prefix>), never a comment in code
    if (c === '/' && text[i + 1] === '/' && text[i - 1] !== ':') { while (i < n && text[i] !== '\n') i++; continue; }
    if (c === '/' && text[i + 1] === '*') { const e = text.indexOf('*/', i + 2); const end = e < 0 ? n : e + 2; for (let k = i; k < end; k++) if (text[k] === '\n') line++; i = end; continue; }
    if (c === '"' || c === "'") { skipString(c); prev = '"'; word = ''; continue; }
    // after `${` an expression starts, so a `/` there opens a regex (prev '{'); after a closed template it is division
    if (c === '`') { i++; if (!skipTemplateText()) { stack.push(depth); depth++; prev = '{'; } else prev = '`'; word = ''; continue; }
    if (c === '/') {
      const isRegex = !prev || (REGEX_AFTER.has(prev) && prev !== ')' && prev !== ']') || REGEX_KEYWORDS.test(word);
      // `</div>` and `<Tag />` are JSX, not a regex
      if (isRegex && prev !== '<' && text[i + 1] !== '>') { skipRegex(); prev = '/'; word = ''; continue; }
    }
    if (/[\w$]/.test(c)) { let j = i; while (j < n && /[\w$]/.test(text[j])) j++; word = text.slice(i, j); prev = 'a'; i = j; continue; }
    if (c === '=' && text[i + 1] === '>') { arrow = true; prev = '>'; word = ''; i += 2; continue; }
    if (!started && parens === 0 && c === '<') { angles++; prev = c; word = ''; i++; continue; } // generic parameters
    if (!started && parens === 0 && c === '>' && angles > 0) { angles--; prev = c; word = ''; i++; continue; }
    if (c === '(') parens++;
    else if (c === ')') parens = Math.max(0, parens - 1);
    else if (c === '[') brackets++;
    else if (c === ']') brackets = Math.max(0, brackets - 1);
    else if (c === ';' && !started && parens === 0 && brackets === 0 && typeDepth === 0 && angles === 0) return line; // an overload signature: no body
    else if (c === '{') {
      // `{` right after `=>` is an arrow body, even inside parentheses (an immediately called arrow function). Before the
      // body, `{` after : < | & , [ or inside (...) or [...] is an object type (parameters, a return type), not the body.
      const arrowBody = arrow && prev === '>' && !(fnDecl && parens > 0);
      if (!started && !arrowBody && (parens > 0 || brackets > 0 || angles > 0 || typeDepth > 0 || (prev && ':<|&,['.includes(prev)) || (prev === 'a' && TYPE_WORDS.has(word)))) typeDepth += parens > 0 || brackets > 0 || angles > 0 ? 0 : 1;
      else { depth++; started = true; }
    }
    else if (c === '}') {
      if (stack.length && depth - 1 === stack[stack.length - 1]) { stack.pop(); depth--; i++; if (!skipTemplateText()) { stack.push(depth); depth++; prev = '{'; } else prev = '`'; word = ''; continue; }
      if (started) { depth--; if (depth <= 0) return line; } else if (typeDepth > 0) typeDepth--;
    }
    prev = c; word = '';
    i++;
  }
  return Math.min(line, lines.length - 1);
}
