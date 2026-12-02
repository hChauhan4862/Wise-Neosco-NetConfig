/** Console text helpers: prompts, escape codes, a prompt covered by a log message. */

export type Mode = "user" | "privileged" | "config";
export interface Prompt {
  host: string;
  mode: Mode;
}

/** `SW>`, `SW#`, `SW(config-if)#` at the end of a line. */
export function parsePrompt(line: string): Prompt | null {
  const l = line.trimEnd();
  const last = l.slice(-1);
  if (last !== "#" && last !== ">") return null;
  const body = l.slice(0, -1);
  let host = body;
  let mode: Mode = last === "#" ? "privileged" : "user";
  const i = body.indexOf("(");
  if (i >= 0) {
    if (!body.endsWith(")") || !body.slice(i).startsWith("(config")) return null;
    host = body.slice(0, i);
    mode = "config";
  }
  if (!/^[A-Za-z0-9._-]{1,64}$/.test(host)) return null;
  return { host, mode };
}

/** Strip ANSI escapes, CR, BEL, NUL; apply backspaces. */
export function clean(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "\x1b") {
      if (text[i + 1] === "[") {
        i += 2;
        while (i < text.length && !(text[i] >= "@" && text[i] <= "~")) i++;
      } else i++;
    } else if (c === "\b") out = out.slice(0, -1);
    else if (c !== "\r" && c !== "\0" && c !== "\x07") out += c;
  }
  return out;
}

/**
 * A switch's own log message can be printed on top of its prompt, and the prompt is not
 * printed again ("sw(config)#02-Dec-2026 21:34:12 %TIMEMANAGE-N-CLOCKUPDATE: …" and then
 * nothing). True when the last non-empty line starts with a prompt followed by text.
 */
export function promptCovered(buf: string): boolean {
  const lines = buf.split("\n");
  if (lines[lines.length - 1].trim() !== "") return false;
  const last = [...lines].reverse().find((l) => l.trim() !== "");
  return !!last && /^[A-Za-z0-9._-]{1,64}(?:\(config[^)]*\))?[#>]\s*\S/.test(last.trim());
}
