const schemas = new Map([
  ['CONFIG_CONTROL_DESIGN', 'AP203'],
  ['AP203_CONFIGURATION_CONTROLLED_3D_DESIGN_OF_MECHANICAL_PARTS_AND_ASSEMBLIES_MIM_LF', 'AP203'],
  ['AUTOMOTIVE_DESIGN', 'AP214'],
  ['AP242_MANAGED_MODEL_BASED_3D_ENGINEERING_MIM_LF', 'AP242'],
]);

export function parsePart21(text) {
  // Preserve quoted strings and comments as whole tokens so a semicolon or
  // entity-like text in a STEP name cannot change the model being read.
  const pattern = /\s+|\/\*[\s\S]*?\*\/|'(?:[^']|'')*'|"[0-9A-F]*"|#[0-9]+|\.[A-Z_][A-Z0-9_]*\.|[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:E[+-]?\d+)?|[A-Z_][A-Z0-9_-]*|[(),;=$*]/iy;
  const entities = new Map();
  const references = new Set();
  let position = 0;

  function syntaxError() {
    throw new Error(`STEP Part 21の構文を確認できません（文字位置 ${position + 1}）。`);
  }

  function nextToken() {
    while (position < text.length) {
      pattern.lastIndex = position;
      const match = pattern.exec(text);
      if (!match) syntaxError();
      position = pattern.lastIndex;
      const value = match[0];
      if (!/^\s|^\/\*/.test(value)) return value;
    }
    return null;
  }

  let token = nextToken();
  const is = expected => token?.toUpperCase() === expected;

  function take() {
    if (token === null) syntaxError();
    const value = token;
    token = nextToken();
    return value;
  }

  function expect(expected) {
    if (!is(expected)) syntaxError();
    take();
  }

  function args() {
    expect('(');
    const values = [];
    if (!is(')')) {
      values.push(value());
      while (is(',')) {
        take();
        values.push(value());
      }
    }
    expect(')');
    return values;
  }

  function value() {
    if (is('(')) return args();
    const raw = take();
    if (raw.startsWith('#')) {
      const ref = normalizeRef(raw);
      references.add(ref);
      return ref;
    }
    if (/^[A-Z_]/i.test(raw)) return { type: raw.toUpperCase(), args: args() };
    if (/^[+-]?\d|^[+-]?\.\d/.test(raw)) {
      const number = Number(raw);
      if (!Number.isFinite(number)) syntaxError();
      return number;
    }
    if (/^['".$*]/.test(raw)) return raw.startsWith('.') ? raw.toUpperCase() : raw;
    return syntaxError();
  }

  function component(parts) {
    const type = take().toUpperCase();
    if (!/^[A-Z_][A-Z0-9_]*$/.test(type) || parts.has(type)) syntaxError();
    parts.set(type, args());
  }

  if (!is('ISO-10303-21')) throw new Error('ISO 10303-21のSTEPファイルを選択してください。');
  take();
  expect(';');
  expect('HEADER');
  expect(';');
  const header = new Map();
  while (!is('ENDSEC')) {
    component(header);
    expect(';');
  }
  expect('ENDSEC');
  expect(';');

  const names = header.get('FILE_SCHEMA')?.[0];
  const schema = Array.isArray(names) && names.length === 1 && typeof names[0] === 'string'
    ? schemas.get(names[0].slice(1, -1).split(/[\s{]/, 1)[0].toUpperCase())
    : null;
  if (!schema) throw new Error('STEPのスキーマを確認できません。AP203、AP214、AP242を確認してください。');
  if (!is('DATA')) throw new Error('STEPのDATAセクションを確認できません。');
  take();
  expect(';');

  while (!is('ENDSEC')) {
    const id = take();
    if (!id.startsWith('#') || entities.has(normalizeRef(id))) syntaxError();
    expect('=');
    const parts = new Map();
    if (is('(')) {
      take();
      do component(parts); while (!is(')'));
      expect(')');
    } else {
      component(parts);
    }
    expect(';');
    entities.set(normalizeRef(id), parts);
  }
  expect('ENDSEC');
  expect(';');
  if (!is('END-ISO-10303-21')) throw new Error('複数DATAセクションや外部参照を含むSTEPには対応していません。');
  take();
  expect(';');
  if (token !== null) syntaxError();
  for (const ref of references) {
    if (!entities.has(ref)) throw new Error(`STEPの参照 ${ref} が見つかりません。`);
  }
  return { schema, entities };
}

function normalizeRef(ref) {
  return ref.replace(/^#0+(?=\d)/, '#');
}
