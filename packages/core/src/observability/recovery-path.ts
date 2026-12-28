// Keep ordinary paths readable and prevent a filename from adding lines or
// terminal instructions. JSON leaves C1 controls and Unicode separators raw.
export function formatRecoveryPath(path: string): string {
  if (!/[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/u.test(path)) return path;
  return JSON.stringify(path).replace(
    /[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/gu,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`
  );
}
