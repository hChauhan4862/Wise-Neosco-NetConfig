/**
 * Remote access of a switch: SSH server, SSH password login, Telnet server.
 *
 * The state is read from the device itself, never assumed:
 *   Catalyst 1300  `show ip ssh` (server, password and public-key authentication); Telnet from
 *                  the running configuration (`ip telnet server`; off by default).
 *   IOS-XE         `show ip ssh` (enabled, RSA key, authentication methods) and the VTY lines'
 *                  allowed input transports (`show line vty 0`).
 */
import type { Family } from "./actions";

export interface RemoteState {
  ssh: boolean;
  /** SSH sessions may log in with a password. */
  sshPassword: boolean;
  /** SSH sessions may log in with a public key. */
  sshPubkey: boolean;
  telnet: boolean;
  /** An RSA host key exists (SSH cannot run without one). */
  hostKey: boolean;
}

export type RemoteWanted = Pick<RemoteState, "ssh" | "sshPassword" | "telnet">;

/** The show commands to run, in order; their outputs go to `parseRemote` in the same order. */
export function remoteShowCommands(family: Family): string[] {
  return family === "c1300" ? ["show ip ssh"] : ["show ip ssh", "show line vty 0"];
}

export function parseRemote(family: Family, outputs: string[], running: string): RemoteState {
  const ssh = outputs[0] ?? "";
  if (family === "c1300") {
    const on = (re: RegExp) => re.exec(ssh)?.[1]?.toLowerCase() === "enabled";
    const telnet = /^\s*no ip telnet server\s*$/im.test(running) ? false : /^\s*ip telnet server\s*$/im.test(running);
    return {
      ssh: on(/SSH server (enabled|disabled)/i),
      sshPassword: on(/Password Authentication is (enabled|disabled)/i),
      sshPubkey: on(/Public Key Authentication is (enabled|disabled)/i),
      telnet,
      hostKey: !/RSA key was not generated|no RSA key/i.test(ssh),
    };
  }
  const vty = outputs[1] ?? "";
  const transports = /Allowed input transports are ([^.\n]+)\./i.exec(vty)?.[1]?.toLowerCase() ?? "";
  const methods = /Authentication methods:\s*([^\n]+)/i.exec(ssh)?.[1]?.toLowerCase() ?? "publickey,keyboard-interactive,password";
  const enabled = /SSH Enabled/i.test(ssh);
  return {
    ssh: enabled && /\bssh\b/.test(transports),
    // keyboard-interactive is the password prompt most SSH clients use.
    sshPassword: /\bpassword\b|keyboard/.test(methods),
    sshPubkey: /publickey/.test(methods),
    telnet: /\btelnet\b/.test(transports),
    hostKey: enabled && !/create RSA keys/i.test(ssh),
  };
}

/**
 * Configuration lines that take the device from `from` to `to`. `ctx.running` is the
 * running configuration (IOS-XE: domain name, AAA), `ctx.domain` a domain name for the key.
 */
export function remoteCommands(family: Family, from: RemoteState, to: RemoteWanted, ctx: { running: string; domain?: string }): string[] {
  const out: string[] = [];
  if (family === "c1300") {
    if (to.ssh && !from.hostKey) out.push("crypto key generate rsa");
    if (to.ssh !== from.ssh) out.push(to.ssh ? "ip ssh server" : "no ip ssh server");
    if (to.sshPassword !== from.sshPassword) out.push(to.sshPassword ? "ip ssh password-auth" : "no ip ssh password-auth");
    if (to.telnet !== from.telnet) out.push(to.telnet ? "ip telnet server" : "no ip telnet server");
    return out;
  }
  if (to.ssh && !from.hostKey) {
    // IOS-XE builds the key's name from the host and domain name.
    if (!/^\s*ip domain[ -]name\s+\S+/im.test(ctx.running)) out.push(`ip domain name ${ctx.domain?.trim() || "local"}`);
    out.push("crypto key generate rsa modulus 2048");
  }
  if (to.ssh && !from.ssh) out.push("ip ssh version 2");
  if (to.ssh && to.sshPassword !== from.sshPassword)
    out.push(to.sshPassword ? "no ip ssh server algorithm authentication" : "ip ssh server algorithm authentication publickey");
  if (to.ssh !== from.ssh || to.telnet !== from.telnet) {
    const input = [to.ssh && "ssh", to.telnet && "telnet"].filter(Boolean).join(" ") || "none";
    out.push("line vty 0 15", `transport input ${input}`);
    // Without AAA, VTY logins use the local users only when told so.
    if (input !== "none" && !/^\s*aaa new-model/im.test(ctx.running)) out.push("login local");
    out.push("exit");
  }
  return out;
}

/**
 * Why a change cannot be made over the connection in use (it would cut it off), or null.
 * `via` is how the app is connected right now.
 */
export function remoteBlock(via: "serial" | "ssh" | "telnet" | "sim", to: RemoteWanted): string | null {
  if (via === "ssh" && !to.ssh) return "You are connected over SSH: turning SSH off would cut this connection. Use the console cable for that.";
  if (via === "ssh" && !to.sshPassword) return "You are connected over SSH with a password: turning password login off would lock this app out. Use the console cable for that.";
  if (via === "telnet" && !to.telnet) return "You are connected over Telnet: turning Telnet off would cut this connection. Use the console cable for that.";
  return null;
}
