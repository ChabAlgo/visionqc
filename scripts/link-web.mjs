// Link named modules into the original single classic script, without rewriting bodies.
import { readFileSync, readdirSync } from 'node:fs';
import { posix, sep } from 'node:path';
import { parse } from 'acorn';
import { analyze } from 'eslint-scope';
import { Script } from 'node:vm';

const globals = new Set((
  'Map Promise localStorage sessionStorage globalThis Date Math JSON Array Set String Boolean Number ' +
  'document Error window Object clearTimeout setTimeout requestAnimationFrame CustomEvent undefined ' +
  'CSS indexedDB structuredClone console DOMParser TextDecoder crypto DOMException URL Blob MouseEvent ' +
  'AbortController fetch location navigator EventSource queueMicrotask URLSearchParams performance File ' +
  'encodeURIComponent PointerEvent Node MutationObserver'
).split(' '));

// Split only at native separators. A backslash is a literal filename byte on POSIX.
export function modulePath(raw, separator = sep) {
  const segments = raw.split(separator);
  if (segments.some(part => !/^[a-zA-Z0-9_.-]+$/.test(part) || part === '.' || part === '..'))
    throw Error('unsupported module path: ' + raw);
  return segments.join('/');
}

function readModule(root, file) {
  const source = readFileSync(new URL(file, root), 'utf8').replaceAll('\r\n', '\n');
  if (!source.endsWith('\n')) throw Error(file + ': missing final newline');
  const comments = [];
  const options = { sourceType: 'module', ecmaVersion: 2024 };
  const ast = parse(source, { ...options, ranges: true, onComment: comments });
  // Include nested callbacks. A dynamic import would bypass the single-file build.
  function checkNode(node, ownThis = false) {
    if (node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression') ownThis = true;
    if (!ownThis && node.type === 'ThisExpression') throw Error(file + ': module-level this is unsupported');
    if (node.type === 'ImportExpression') throw Error(file + ': dynamic import is unsupported');
    for (const child of Object.values(node)) {
      if (Array.isArray(child)) {
        for (const item of child) if (item?.type) checkNode(item, ownThis);
      } else if (child?.type) checkNode(child, ownThis);
    }
  }
  checkNode(ast);
  const scope = analyze(ast, options).scopes[1];
  const imports = new Map();
  const exports = new Set();
  const removed = new Set();
  for (const node of ast.body) {
    if (node.type === 'ImportDeclaration') {
      if (node.source.value.includes('//') || !/^\.\.?\/[a-zA-Z0-9_./-]+\.js$/.test(node.source.value) || !node.specifiers.length || node.attributes?.length)
        throw Error(file + ': expected local named imports');
      for (const spec of node.specifiers) {
        if (spec.type !== 'ImportSpecifier' || spec.imported.name !== spec.local.name)
          throw Error(file + ': aliases and namespace imports cannot be flattened');
        imports.set(spec.local.name, posix.join(posix.dirname(file), node.source.value));
      }
    } else if (node.type === 'ExportNamedDeclaration') {
      if (node.source || node.declaration) throw Error(file + ': use export { name }');
      for (const spec of node.specifiers) {
        if (spec.local.name !== spec.exported.name || imports.has(spec.local.name))
          throw Error(file + ': export local bindings only');
        exports.add(spec.local.name);
      }
    } else if (node.type.startsWith('Export')) {
      throw Error(file + ': default and wildcard exports are unsupported');
    } else continue;
    if (source[node.end] !== '\n' || (node.start && source[node.start - 1] !== '\n'))
      throw Error(file + ': put each module directive on its own line');
    removed.add(node);
  }
  // Removing directives between statements can turn two expressions into a call.
  const statements = ast.body.filter(node => !removed.has(node));
  for (const node of removed) {
    if (node.start > statements[0]?.start && node.end < statements.at(-1)?.end)
      throw Error(file + ': module directives must precede or follow the entire body');
  }
  for (const ref of scope.through) {
    if (!globals.has(ref.identifier.name)) throw Error(file + ': missing import ' + ref.identifier.name);
  }
  const locals = [];
  for (const variable of scope.variables) {
    if (!imports.has(variable.name)) {
      if (globals.has(variable.name)) throw Error(file + ': shadows global ' + variable.name);
      locals.push(variable.name);
    } else if (variable.references.some(ref => ref.isWrite()) || exports.has(variable.name)) {
      throw Error(file + ': cannot write or re-export import ' + variable.name);
    }
  }
  // Two owners have early declarations and later handlers. Keep initialization order.
  const parts = [];
  let body = '', cursor = 0;
  const markers = comments.filter(c => c.type === 'Line' && c.value === ' @resume');
  for (const token of [...removed, ...markers].sort((a, b) => a.start - b.start)) {
    body += source.slice(cursor, token.start);
    if (!removed.has(token)) {
      if (ast.body.some(node => node.start < token.start && token.end < node.end) ||
          source[token.start - 1] !== '\n' || source[token.end] !== '\n')
        throw Error(file + ': invalid section marker');
      parts.push(body);
      body = '';
    }
    cursor = token.end + 1;
  }
  parts.push(body + source.slice(cursor));
  return { imports, exports, locals, parts };
}

export function linkWeb(root) {
  const order = JSON.parse(readFileSync(new URL('order.json', root), 'utf8'));
  const files = readdirSync(root, { recursive: true }).filter(p => p.endsWith('.js')).map(p => modulePath(p));
  const modules = new Map(files.map(file => [file, readModule(root, file)]));
  const owners = new Map();
  for (const [file, mod] of modules) {
    for (const name of mod.locals) {
      if (owners.has(name)) throw Error(file + ': duplicate binding ' + name + ' in ' + owners.get(name));
      owners.set(name, file);
    }
    for (const [name, from] of mod.imports) {
      if (from === file || !modules.get(from)?.exports.has(name))
        throw Error(file + ': invalid import ' + name + ' from ' + from);
    }
  }
  let bundle = "(() => {\n  'use strict';\n\n";
  const boundaries = new Map();
  for (const file of order) {
    const part = modules.get(file)?.parts.shift();
    if (!part) throw Error('Unknown or repeated section: ' + file);
    boundaries.set(bundle.length, file);
    bundle += part;
  }
  for (const [file, mod] of modules) if (mod.parts.length) throw Error('Unlinked section: ' + file);
  bundle += '})();\n';
  new Script(bundle);
  // A newline alone may continue a previous expression, e.g. foo followed by (bar).
  const wrapper = parse(bundle, {
    ecmaVersion: 2024,
    onComment(block, text, start) {
      // Legacy HTML comments exist only in classic scripts. Ignore lookalikes in strings.
      if (bundle.startsWith('<!--', start) || bundle.startsWith('-->', start))
        throw Error('HTML comment changes module semantics at offset ' + start);
    }
  }).body[0].expression.callee;
  for (const statement of wrapper.body.body) {
    for (const [offset, file] of boundaries) {
      if (statement.start < offset && offset < statement.end)
        throw Error(file + ': statement crosses section boundary');
    }
  }
  return { bundle, files: files.length, sections: order.length };
}
