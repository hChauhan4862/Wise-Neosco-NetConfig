/**
 * Catalyst 1300 credential rules, as printed by the switch at its first login:
 *  1. at least 8 characters
 *  2. at least 3 of: lowercase, uppercase, digits, special characters
 *  3. no character repeated more than 3 times in a row
 *  4. no more than 2 sequential characters or numbers (abc, 123, 321, cba)
 *  5. must not contain the username or the username reversed
 *  6. must not contain the manufacturer or product name, or those reversed
 *  7. must not be a breached or dictionary password
 * plus what the Cisco CLI itself accepts (printable ASCII, no spaces, no '?').
 */

export const MIN_LEN = 8;
export const MAX_LEN = 64;

const VENDOR_WORDS = ["cisco", "catalyst", "c1300", "sg350", "linksys"];

/** Rule 7 cannot be checked fully offline; these are the words switches reject most. */
const DICTIONARY = [
  "password",
  "passw0rd",
  "p@ssword",
  "p@ssw0rd",
  "admin",
  "administrator",
  "qwerty",
  "welcome",
  "letmein",
  "default",
  "changeme",
  "iloveyou",
  "monkey",
  "dragon",
  "football",
  "baseball",
  "master",
  "secret",
  "login",
  "abc123",
  "111111",
  "123456",
  "654321",
  "switch",
  "router",
  "manager",
];

export function charProblem(label: string, value: string): string | null {
  for (const c of value) {
    if (c === "?") return `${label} cannot contain “?”: the Cisco CLI treats “?” as the help key.`;
    if (/\s/.test(c)) return `${label} cannot contain spaces.`;
    const code = c.codePointAt(0)!;
    if (code < 0x21 || code > 0x7e) return `${label} can only use printable ASCII characters (“${c}” is not allowed).`;
  }
  return null;
}

/** Any username the CLI accepts. */
export function usernameProblem(value: string): string | null {
  if (!value) return "Username is required.";
  if (!/^[A-Za-z0-9._-]{1,32}$/.test(value)) return "Username must be 1–32 characters: letters, digits, “.”, “_” or “-”.";
  return null;
}

/** A password used only to log in (e.g. the factory cisco/cisco): any length. */
export function loginPasswordProblem(value: string): string | null {
  if (!value) return "Password is required.";
  const c = charProblem("Password", value);
  if (c) return c;
  if (value.length > MAX_LEN) return `Password must be at most ${MAX_LEN} characters.`;
  return null;
}

const rev = (s: string) => [...s].reverse().join("");

/** All problems of the reset credential, in rule order (empty = OK). */
export function resetCredentialProblems(username: string, password: string): string[] {
  const out: string[] = [];
  const u = usernameProblem(username);
  if (u) out.push(u);
  else if (username.toLowerCase() === "cisco")
    out.push("Username must not be the factory default “cisco”: the switch asks for a new username.");
  if (!password) return [...out, "Password is required."];
  const c = charProblem("Password", password);
  if (c) out.push(c);
  const rule = (n: number, why: string) => out.push(`Rule ${n}: ${why}`);
  if (password.length < MIN_LEN) rule(1, `at least ${MIN_LEN} characters (has ${password.length}).`);
  if (password.length > MAX_LEN) rule(1, `at most ${MAX_LEN} characters.`);
  const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((r) => r.test(password)).length;
  if (classes < 3) rule(2, "use at least 3 of: lowercase, uppercase, digits, special characters.");
  const l = password.toLowerCase();
  const rep = /(.)\1\1\1/.exec(password);
  if (rep) rule(3, `“${rep[1]}” is repeated more than 3 times in a row.`);
  for (let i = 0; i + 2 < l.length; i++) {
    const s = l.slice(i, i + 3);
    if (!/^[0-9]{3}$/.test(s) && !/^[a-z]{3}$/.test(s)) continue;
    const [a, b, c2] = [s.charCodeAt(0), s.charCodeAt(1), s.charCodeAt(2)];
    if (Math.abs(b - a) === 1 && b - a === c2 - b) {
      rule(4, `“${password.slice(i, i + 3)}” is 3 sequential characters (like abc, 123, 321).`);
      break;
    }
  }
  const lu = username.trim().toLowerCase();
  if (lu && (l.includes(lu) || l.includes(rev(lu)))) rule(5, "must not contain the username or the username reversed.");
  const vendor = VENDOR_WORDS.find((w) => l.includes(w) || l.includes(rev(w)));
  if (vendor) rule(6, `must not contain the manufacturer or product name (“${vendor}”) or its reverse.`);
  // Rule 7: strip digits/symbols from the ends ("Welcome@2024" → "welcome").
  const core = l.replace(/^[^a-z]+|[^a-z]+$/g, "");
  const word = DICTIONARY.find((w) => l === w || core === w || l.includes(w));
  if (word) rule(7, `“${word}” is a common dictionary or breached password.`);
  return out;
}

/** A short example the user can copy (used as a hint). */
export const RESET_EXAMPLE = "Neo#Plant-27x";
