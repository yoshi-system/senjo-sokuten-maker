export function cadFormat(name) {
  return /\.ige?s$/i.test(name) ? 'IGES' : 'STEP';
}
