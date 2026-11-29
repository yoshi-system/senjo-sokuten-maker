export function decodeUtf8(bytes, message) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch (cause) {
    throw new Error(message, { cause });
  }
}
