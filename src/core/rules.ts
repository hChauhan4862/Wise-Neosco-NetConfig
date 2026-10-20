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

