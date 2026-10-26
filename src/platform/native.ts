/** Tauri bridge, loaded lazily so the web build never needs it. */

export function isNative(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export async function invoke<T = void>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const core = await import("@tauri-apps/api/core");
  return core.invoke<T>(cmd, args);
}

export async function listen<T>(event: string, cb: (payload: T) => void): Promise<() => void> {
  const ev = await import("@tauri-apps/api/event");
  return ev.listen<T>(event, (e) => cb(e.payload));
}

/** Save bytes to a file the user picks (desktop) or download it (browser). */
export async function saveFile(name: string, bytes: Uint8Array, mime: string): Promise<boolean> {
  if (isNative()) {
    return invoke<boolean>("save_file", { name, data: Array.from(bytes) });
  }
  const blob = new Blob([bytes as BlobPart], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
  return true;
}

export const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
