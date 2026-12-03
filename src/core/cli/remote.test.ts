import { describe, expect, it } from "vitest";
import { parseRemote, remoteBlock, remoteCommands, type RemoteState } from "./remote";

const C1300_SSH = `SSH server enabled. Port: 22
SSH session logging is disabled
RSA key was generated.
DSA (DSS) key was generated.
SSH Public Key Authentication is enabled with auto-login.
SSH Password Authentication is enabled.
Active incoming sessions:
`;

describe("remote access: Catalyst 1300", () => {
  it("reads SSH from show ip ssh and Telnet from the configuration (off by default)", () => {
    expect(parseRemote("c1300", [C1300_SSH], "hostname SW\nip telnet server\n")).toEqual({ ssh: true, sshPassword: true, sshPubkey: true, telnet: true, hostKey: true });
    const off = parseRemote("c1300", ["SSH server disabled. Port: 22\nSSH Password Authentication is disabled.\n"], "hostname SW\n");
    expect(off).toMatchObject({ ssh: false, sshPassword: false, telnet: false });
  });
  it("sends only what changes", () => {
    const from = parseRemote("c1300", ["SSH server disabled. Port: 22\n"], "");
    expect(remoteCommands("c1300", from, { ssh: true, sshPassword: true, telnet: false }, { running: "" })).toEqual(["ip ssh server", "ip ssh password-auth"]);
    const on = parseRemote("c1300", [C1300_SSH], "ip telnet server\n");
    expect(remoteCommands("c1300", on, { ssh: true, sshPassword: false, telnet: false }, { running: "" })).toEqual(["no ip ssh password-auth", "no ip telnet server"]);
  });
});

describe("remote access: IOS-XE", () => {
  const SSH_ON = "SSH Enabled - version 2.0\nAuthentication methods:publickey,keyboard-interactive,password\n";
  const VTY = "Tty Line Typ  Tx/Rx\n...\nAllowed input transports are ssh.\nAllowed output transports are telnet ssh.\n";
  it("reads SSH, password login and Telnet from show ip ssh and the VTY lines", () => {
    expect(parseRemote("iosxe", [SSH_ON, VTY], "")).toEqual({ ssh: true, sshPassword: true, sshPubkey: true, telnet: false, hostKey: true });
    const none = parseRemote("iosxe", ["SSH Disabled - version 1.99\n%Please create RSA keys to enable SSH (and of atleast 768 bits for SSH v2).\n", "Allowed input transports are telnet.\n"], "");
    expect(none).toMatchObject({ ssh: false, telnet: true, hostKey: false });
    const keyOnly = parseRemote("iosxe", ["SSH Enabled - version 2.0\nAuthentication methods:publickey\n", VTY], "");
    expect(keyOnly.sshPassword).toBe(false);
  });
  it("creates the key, then allows SSH on the VTY lines with local logins", () => {
    const from = parseRemote("iosxe", ["SSH Disabled - version 1.99\n%Please create RSA keys to enable SSH\n", "Allowed input transports are telnet.\n"], "");
    expect(remoteCommands("iosxe", from, { ssh: true, sshPassword: true, telnet: false }, { running: "hostname CORE\n", domain: "plant.example" })).toEqual([
      "ip domain name plant.example",
      "crypto key generate rsa modulus 2048",
      "ip ssh version 2",
      "line vty 0 15",
      "transport input ssh",
      "login local",
      "exit",
    ]);
  });
  it("leaves AAA logins alone and turns password login off with publickey only", () => {
    const from: RemoteState = { ssh: true, sshPassword: true, sshPubkey: true, telnet: false, hostKey: true };
    expect(remoteCommands("iosxe", from, { ssh: true, sshPassword: false, telnet: true }, { running: "aaa new-model\n" })).toEqual([
      "ip ssh server algorithm authentication publickey",
      "line vty 0 15",
      "transport input ssh telnet",
      "exit",
    ]);
  });
});

describe("remote access: never cut the connection in use", () => {
  it("blocks turning off what this connection uses", () => {
    expect(remoteBlock("ssh", { ssh: false, sshPassword: true, telnet: false })).toMatch(/SSH/);
    expect(remoteBlock("ssh", { ssh: true, sshPassword: false, telnet: false })).toMatch(/password/);
    expect(remoteBlock("telnet", { ssh: true, sshPassword: true, telnet: false })).toMatch(/Telnet/);
    expect(remoteBlock("serial", { ssh: false, sshPassword: false, telnet: false })).toBeNull();
  });
});
