import { describe, expect, it } from "vitest";
import { classify } from "./console";

// Real Catalyst 1300 / IOS-XE console output (anonymised).
const C1300_BOOT = `BOOTP ubi: StartAllocated DMA buffer from mvDmaDrv (v1)
Generating 256 bit AES encryption key
secure file encryption policy supported
Device SN, PID and SUDI certificate chain were successfully validated

*****************************************************************
*** Running SW Ver. 4.1.3.36  Date May 19 2024  Time 11:30:08 ***
*****************************************************************

HW Revision is V01
Dram size is  : 1024M bytes
`;
const C1300_INIT = `19-May-2024 11:32:21 %INIT-I-InitCompleted: Initialization task is completed


>
--------------------------------
Unit number 1 active enabled
--------------------------------

`;
const C1300_KEYS = `The SSH Server is generating a default RSA key.
This may take a few minutes, depending on the key size.

>The SSH Client is generating a default DSA key.
This may take a few minutes, depending on the key size.
02-Dec-2026 14:24:58 %SSL-N-SSLCTASK: Starting autogeneration of self-signed certificate - 2048 bits

Generating RSA private key, 2048 bit long modulus
`;
const C1300_AUTOBAUD = `>lcli

Console baud-rate auto detection is enabled, press Enter twice to complete the detection process



`;
const C1300_FAILED = `
authentication failed


press ENTER key to retry authentication
`;
const C1300_FORCED = `User Name:cisco
Password:*****

Please change device default username AND password.
Change of credentials is required for better protection of your network.
Please note that the new password must comply to the following password complexity rules:
	1. The password must be at least 8 characters long.
	7. The password cannot contain a password that is part of a predefined list of breached or dictionary based passwords.
Enter new username: `;

describe("console state", () => {
  it("boot messages: booting (no keys)", () => {
    expect(classify(C1300_BOOT).kind).toBe("booting");
    expect(classify(C1300_INIT).kind).toBe("booting");
    expect(classify(C1300_KEYS).kind).toBe("booting");
    expect(classify(C1300_INIT.trimEnd().replace(/-+$/, "") + "\n>").kind).toBe("booting");
  });
  it("boot countdown and boot menu: never typed into", () => {
    expect(classify("U-Boot 2013.01\nAutoboot in 3 seconds - press RETURN or Esc. to abort and enter prom.").kind).toBe("boot-countdown");
    expect(classify("Hit any key to stop autoboot:  2 ").kind).toBe("boot-countdown");
    expect(classify("Boot interrupted\nswitch: ").kind).toBe("boot-menu");
    expect(classify("rommon 1 > ").kind).toBe("boot-menu");
    expect(classify("[1] Download Software\n[2] Erase Flash File\nEnter your choice or press 'ESC' to exit: ").kind).toBe("boot-menu");
  });
  it("baud-rate detection", () => {
    expect(classify(C1300_KEYS + C1300_AUTOBAUD).kind).toBe("autobaud");
    expect(classify(C1300_AUTOBAUD + "\nDetected speed: 115200\n\n\nUser Name:").kind).toBe("username");
  });
  it("login prompts", () => {
    expect(classify("\n\nUser Name:")).toEqual({ kind: "username", afterFailure: false });
    expect(classify("User Access Verification\n\nUsername: ")).toEqual({ kind: "username", afterFailure: false });
    expect(classify("User Name:netops\nPassword:")).toEqual({ kind: "password" });
    expect(classify(C1300_FAILED).kind).toBe("press-enter");
    expect(classify(C1300_FAILED)).toEqual({ kind: "press-enter", afterFailure: true });
    expect(classify(C1300_FAILED + "\n\n\nUser Name:")).toEqual({ kind: "username", afterFailure: true });
    expect(classify("Password:\n% Authentication failed\n\nUsername: ")).toEqual({ kind: "username", afterFailure: true });
    expect(classify("SW1 con0 is now available\n\n\n\nPress RETURN to get started.\n")).toEqual({ kind: "press-enter", afterFailure: false });
  });
  it("forced first-login change", () => {
    expect(classify(C1300_FORCED).kind).toBe("new-username");
    expect(classify(C1300_FORCED + "netops\nEnter new password: ").kind).toBe("new-password");
    expect(classify(C1300_FORCED + "netops\nEnter new password: *********\nConfirm new password: ").kind).toBe("confirm-password");
    expect(classify("Enter new password: ****\nPassword does not meet the complexity rules.\nEnter new password: ")).toEqual({ kind: "new-password", afterFailure: true });
  });
  it("IOS-XE first boot dialogs", () => {
    expect(classify("Would you like to enter the initial configuration dialog? [yes/no]: ")).toEqual({ kind: "setup-dialog", answer: "no" });
    expect(classify("Would you like to terminate autoinstall? [yes]: ")).toEqual({ kind: "setup-dialog", answer: "yes" });
  });
  it("logged in, covered prompt, pager, questions", () => {
    expect(classify("terminal datadump\nswitch494578#")).toEqual({ kind: "cli", prompt: { host: "switch494578", mode: "privileged" } });
    expect(classify("SW(config-if)#")).toMatchObject({ kind: "cli", prompt: { mode: "config" } });
    expect(classify("x\nSW(config)#02-Dec-2026 21:34:12 %TIMEMANAGE-N-CLOCKUPDATE: System clock has been updated\n\n").kind).toBe("cli-covered");
    expect(classify("interface vlan 1\n--More--").kind).toBe("pager");
    expect(classify("Overwrite file [startup-config].... (Y/N)[N] ?").kind).toBe("question");
  });
  it("blocked logins", () => {
    expect(classify("% Login invalid\n\n%SEC_LOGIN-1-QUIET_MODE_ON: Still timeleft for watching failures is 159 secs\n").kind).toBe("locked-out");
    expect(classify("User is blocked for 60 seconds\n").kind).toBe("locked-out");
  });
  it("plain output is not mistaken for a prompt", () => {
    expect(classify("username netops password encrypted x privilege 15\n").kind).toBe("unknown");
    expect(classify("4. The password cannot contain more than 2 adjacent characters\n").kind).toBe("unknown");
    expect(classify("").kind).toBe("unknown");
  });
});
