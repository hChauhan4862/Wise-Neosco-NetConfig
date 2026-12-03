/**
 * Keep the screen awake while a device is connected, so a long console session or a push
 * is not cut off by the computer going to sleep.
 *   Desktop: the operating system's own request (display and system stay awake).
 *   Browser: the Screen Wake Lock (Chrome, Edge, Safari); the browser drops it while the tab
 *            is hidden, so it is taken again when the tab comes back.
 */
import { invoke, isNative } from "./native";
import { debug } from "./debuglog";

let wanted = false;
let lock: { release(): Promise<void> } | null = null;

type WakeLockNav = Navigator & { wakeLock?: { request(type: "screen"): Promise<{ release(): Promise<void>; addEventListener(t: string, f: () => void): void }> } };

async function takeWebLock() {
  const nav = navigator as WakeLockNav;
  if (!wanted || lock || !nav.wakeLock || document.visibilityState !== "visible") return;
  try {
    const l = await nav.wakeLock.request("screen");
    l.addEventListener("release", () => {
      if (lock === l) lock = null;
    });
    lock = l;
    if (!wanted) await release();
  } catch (e) {
    debug("app", `Screen wake lock not available: ${(e as Error).message}`);
  }
}

async function release() {
  const l = lock;
  lock = null;
  await l?.release().catch(() => undefined);
}

if (typeof document !== "undefined") document.addEventListener("visibilitychange", () => void takeWebLock());

export function keepAwake(on: boolean) {
  if (on === wanted) return;
  wanted = on;
  debug("app", on ? "Keeping the screen awake (device connected)" : "Screen may sleep again");
  if (isNative()) void invoke("keep_awake", { on }).catch((e) => debug("app", `Keep awake failed: ${String(e)}`));
  else if (on) void takeWebLock();
  else void release();
}
