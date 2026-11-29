export function downloadLocalFile(contents, type, filename) {
  const url = URL.createObjectURL(new Blob([contents], { type }));
  const link = document.createElement('a');
  link.download = filename;
  link.href = url;
  try {
    document.body.append(link);
    link.click();
  } finally {
    link.remove();
    // Let the browser receive the download before releasing its object URL.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

export function baseName(name) {
  return name.replace(/\.[^.]+$/, '') || 'senjo';
}
