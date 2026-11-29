export function hasSpreadsheetFormulaRisk(name) {
  return ['=', '+', '-', '@'].includes(String(name ?? '').trimStart().at(0));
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
