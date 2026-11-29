export function hasSpreadsheetFormulaRisk(name) {
  return ['=', '+', '-', '@'].includes(String(name ?? '').trimStart().at(0));
}

// P%04d 形式の点名を、予約名と重複しないように連番で採番する。
// 返す関数の `serial()` で採番位置を読み取り、呼び出し側が永続化できる。
export function createNameGenerator(reserved, startSerial = 1) {
  let serial = startSerial;
  function generateName() {
    let name;
    do {
      if (serial >= Number.MAX_SAFE_INTEGER) throw new Error('点名の連番が扱える範囲を超えています。');
      name = `P${String(serial++).padStart(4, '0')}`;
    } while (reserved.has(name));
    reserved.add(name);
    return name;
  }
  generateName.serial = () => serial;
  return generateName;
}

export function markDuplicateNames(entries, controls, warning) {
  const counts = new Map();
  for (const { point } of entries) counts.set(point.name, (counts.get(point.name) ?? 0) + 1);
  let repeated = 0;
  let formulaRisk = 0;
  for (const [name, count] of counts) {
    if (count > 1) repeated++;
    if (hasSpreadsheetFormulaRisk(name)) formulaRisk += count;
  }
  const messages = [];
  if (repeated) messages.push(`${repeated} 種類の点名が重複しています。`);
  if (formulaRisk) messages.push(`${formulaRisk} 件の点名はExcelなどで式や数値として扱われる可能性があります。`);
  warning.hidden = messages.length === 0;
  warning.textContent = messages.join(' ');
  for (const { input, duplicate, point } of controls) {
    const repeatedName = counts.get(point.name) > 1;
    input.setAttribute('aria-invalid', String(repeatedName));
    input.dataset.spreadsheetFormulaRisk = String(hasSpreadsheetFormulaRisk(point.name));
    duplicate.hidden = !repeatedName;
  }
}
