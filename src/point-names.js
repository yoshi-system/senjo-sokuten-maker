export function markDuplicateNames(entries, controls, warning) {
  const counts = new Map();
  for (const { point } of entries) counts.set(point.name, (counts.get(point.name) ?? 0) + 1);
  let repeated = 0;
  for (const value of counts.values()) if (value > 1) repeated++;
  warning.hidden = repeated === 0;
  warning.textContent = repeated ? `${repeated} 種類の点名が重複しています。` : '';
  for (const { input, duplicate, point } of controls) {
    const repeatedName = counts.get(point.name) > 1;
    input.setAttribute('aria-invalid', String(repeatedName));
    duplicate.hidden = !repeatedName;
  }
}
