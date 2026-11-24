import { describe, expect, it } from "vitest";
import { detectFamily, parseIdentity, parseRunningConfig } from "./parse";
import { configText, intendedFor } from "./intended";
import { compareConfig, deltaCommands } from "./compare";
import { shortIf, vlanIds, vlanRange } from "./model";
import { sampleSite } from "../sample";
import { CliSession } from "../cli/session";
import { SimSwitch } from "../cli/sim";

// Catalyst 1300 / CBS style running-config (structure per Cisco's CLI guide).
const C1300 = `config-file-header
switch45d728
v4.1.3.36 / RCBS4.1.3_950_870_143
CLI v1.0
file SSD indicator encrypted
@
ssd-control-start
ssd-control-end cb0a3fdb1f3a1af4e4430033719968c0
!
!
unit-type-control-start
unit-type unit 1 network te uplink none
unit-type-control-end
!
vlan database
vlan 10,20,50,99
exit
voice vlan oui-table add 0001e3 Siemens_AG_phone
hostname CORE-L3
username hs password encrypted 5a2e8b privilege 15
ip ssh server
spanning-tree priority 8192
!
interface vlan 1
 ip address dhcp
!
interface vlan 10
 name MGMT
 ip address 10.20.10.1 255.255.255.0
!
interface vlan 20
 name WRONG-NAME
!
interface TenGigabitEthernet1/0/13
 description "Uplink ACCESS-1"
 switchport mode trunk
 switchport trunk allowed vlan add 10,20,99
!
interface TenGigabitEthernet1/0/14
 switchport mode trunk
!
exit
ip default-gateway 10.20.10.254
`;

const IOSXE = `Building configuration...

Current configuration : 4210 bytes
!
version 17.9
hostname OA-L3
!
ip domain name haengsung.local
ip routing
!
vlan 10
 name OA_SERVER_ROOM
!
vlan 11
!
spanning-tree mode rapid-pvst
spanning-tree vlan 1-4094 priority 4096
!
interface TwentyFiveGigE1/0/2
 description TO-2F-OA-SW01
 switchport trunk allowed vlan 10,11,12
 switchport trunk allowed vlan add 52,200
 switchport mode trunk
!
interface TwentyFiveGigE1/0/3
 switchport access vlan 11
 switchport mode access
 shutdown
!
interface Vlan10
 ip address 10.5.10.1 255.255.255.0
!
ip dhcp pool WIFI
 network 10.5.12.0 255.255.255.0
 default-router 10.5.12.1
!
end`;

describe("interface names and VLAN lists", () => {
  it("normalizes names and ranges", () => {
    expect(shortIf("TenGigabitEthernet1/0/13")).toBe("te1/0/13");
    expect(shortIf("TwentyFiveGigE1/0/2")).toBe("twe1/0/2");
    expect(shortIf("GigabitEthernet1/0/1")).toBe("gi1/0/1");
    expect(shortIf("Port-channel 1")).toBe("po1");
    expect(shortIf("vlan 10")).toBe("vlan10");
    expect(vlanIds("10,20,30-32")).toEqual([10, 20, 30, 31, 32]);
    expect(vlanRange([10, 11, 12, 20, 52])).toBe("10-12,20,52");
  });
});

describe("running-config parser", () => {
  it("reads a Catalyst 1300 config", () => {
    expect(detectFamily(C1300)).toBe("c1300");
    const c = parseRunningConfig(C1300);
    expect(c.hostname).toBe("CORE-L3");
    expect([...c.vlans.keys()]).toEqual([10, 20, 50, 99]);
    expect(c.vlans.get(10)).toBe("MGMT");
    expect(c.svis.get(10)?.ip).toBe("10.20.10.1/24");
    expect(c.svis.has(1)).toBe(false);
    expect(c.interfaces.get("te1/0/13")).toMatchObject({ mode: "trunk", allowed: [10, 20, 99], description: "Uplink ACCESS-1" });
    // A C1300 trunk without "allowed vlan" lines carries all VLANs (real C1300-24T-4X).
    expect(c.interfaces.get("te1/0/14")?.allowed).toBeNull();
    expect(c.stpPriority).toBe(8192);
    expect(c.defaultGateway).toBe("10.20.10.254");
    expect(c.users).toEqual(["hs"]);
  });

  it("reads an IOS-XE config", () => {
    expect(detectFamily(IOSXE)).toBe("iosxe");
    const c = parseRunningConfig(IOSXE);
    expect(c.hostname).toBe("OA-L3");
    expect(c.domain).toBe("haengsung.local");
    expect(c.ipRouting).toBe(true);
    expect(c.vlans.get(10)).toBe("OA_SERVER_ROOM");
    expect(c.vlans.get(11)).toBeNull();
    expect(c.interfaces.get("twe1/0/2")?.allowed).toEqual([10, 11, 12, 52, 200]);
    expect(c.interfaces.get("twe1/0/3")).toMatchObject({ mode: "access", accessVlan: 11, shutdown: true });
    expect(c.stpPriority).toBe(4096);
    expect(c.dhcpPools[0]).toMatchObject({ name: "WIFI", network: "10.5.12.0/24", router: "10.5.12.1" });
  });

  it("reads identity", () => {
    expect(parseIdentity("", "NAME: \"1\"  DESCR: \"C1300\"\nPID: C1300-24XTS  VID: V01  SN: PSZ123\n")).toMatchObject({ model: "C1300-24XTS", serial: "PSZ123" });
    expect(parseIdentity("Cisco IOS XE Software, Version 17.09.04a\nModel Number : C9300X-24Y\nSystem Serial Number : FOC1\n")).toMatchObject({
      model: "C9300X-24Y",
      serial: "FOC1",
      version: "17.09.04a",
    });
  });
});

describe("intended config and comparison", () => {
  const site = sampleSite();
  const info = { ...site.info, domain: "plant.local", dns: "10.20.10.53" };

  it("builds the intended config from the inventory", () => {
    const i = intendedFor(site.tables, info, "CORE-L3")!;
    expect(i.config.family).toBe("c1300");
    expect([...i.config.vlans.keys()]).toEqual(expect.arrayContaining([10, 20, 30, 50]));
    // CORE-L3 is the gateway of all VLANs: SVIs, no default gateway.
    expect(i.config.svis.get(20)?.ip).toBe("10.20.20.1/24");
    expect(i.config.ipRouting).toBe(true);
    expect(i.config.stpPriority).toBe(4096);
    expect(i.config.interfaces.get("te1/0/13")).toMatchObject({ mode: "trunk", allowed: [10, 20, 30, 50], nativeVlan: 1 });
    expect(i.notes.join("\n")).toMatch(/Policy DEFAULT-ROUTE/);
    const text = configText(i.config, i.notes);
    expect(text).toContain("hostname CORE-L3");
    expect(text).toContain("vlan database\nvlan 10,20,30,50\nexit");
    expect(text).toContain("interface te1/0/13\n description \"Uplink ACCESS-1\"\n switchport mode trunk");
    expect(text).toContain(" switchport trunk allowed vlan none\n switchport trunk allowed vlan add 10,20,30,50");
    expect(text).toContain("spanning-tree priority 4096");
    // An access switch: management SVI + default gateway, access ports with PortFast/BPDU guard.
    const a = intendedFor(site.tables, info, "ACCESS-1")!;
    expect(a.config.defaultGateway).toBe("10.20.10.1");
    expect(a.config.svis.get(10)?.ip).toBe("10.20.10.11/24");
    expect(a.config.interfaces.get("gi1/0/1")).toMatchObject({ mode: "access", accessVlan: 20, portfast: true, bpduguard: true });
  });

  it("lists differences with fix commands, and applies them on a switch", async () => {
    const i = intendedFor(site.tables, info, "CORE-L3")!;
    const have = parseRunningConfig(C1300);
    const diffs = compareConfig(i.config, have);
    const by = (item: string) => diffs.find((d) => d.item === item);
    expect(by("Hostname")).toBeUndefined();
    expect(by("VLAN 30")).toMatchObject({ kind: "missing" });
    expect(by("VLAN 20")).toMatchObject({ kind: "different", intended: "OFFICE", actual: "WRONG-NAME" });
    expect(by("VLAN 99")).toMatchObject({ kind: "extra" });
    // The trunk list is cleared first, then the planned VLANs are added (VLAN 99 goes away).
    expect(by("te1/0/13")!.fix).toEqual(expect.arrayContaining([" switchport trunk allowed vlan none", " switchport trunk allowed vlan add 10,20,30,50"]));
    expect(by("Priority")).toMatchObject({ intended: "4096", actual: "8192" });
    expect(by("Domain name")).toMatchObject({ kind: "missing" });
    // Apply everything except removing the extra VLAN.
    const cmds = deltaCommands(diffs.filter((d) => d.kind !== "extra"));
    expect(cmds.indexOf("vlan database")).toBeLessThan(cmds.indexOf("interface te1/0/13"));
    const sim = new SimSwitch({ hostname: "CORE-L3", users: { admin: "Adm1n#Pass" }, running: C1300 });
    const s = new CliSession(sim);
    await s.login({ login: { name: "A", username: "admin", password: "Adm1n#Pass" }, reset: null });
    const cfg = await s.readConfig();
    expect(parseRunningConfig(cfg.running).hostname).toBe("CORE-L3");
    await s.configure(cmds);
    expect(sim.applied).toContain("spanning-tree priority 4096");
    expect(sim.applied).toContain("switchport trunk allowed vlan none");
    expect(sim.applied).not.toContain("no vlan 99");
  }, 60_000);

  it("stops at the first line the switch rejects", async () => {
    const sim = new SimSwitch({ hostname: "SW", users: { admin: "Adm1n#Pass" } });
    const s = new CliSession(sim);
    await s.login({ login: { name: "A", username: "admin", password: "Adm1n#Pass" }, reset: null });
    await expect(s.configure(["hostname SW", "bogus command", "hostname NEVER"])).rejects.toThrow(/rejected line 2 “bogus command”/);
    expect(sim.applied).toEqual(["hostname SW"]);
  });

  it("generates IOS-XE syntax for a C9300X", () => {
    const t = sampleSite().tables;
    t.models.push({ model: "C9300X-24Y", kind: "Switch", vendor: "Cisco", ports: "twe1/0/1-24 sfp" });
    t.switches[0] = { ...t.switches[0], model: "C9300X-24Y" };
    t.ports = t.ports.map((p) => (p.switch === "CORE-L3" ? { ...p, port: String(p.port).replace("te", "twe") } : p));
    const i = intendedFor(t, info, "CORE-L3")!;
    const text = configText(i.config);
    expect(i.config.family).toBe("iosxe");
    expect(text).toContain("vlan 20\n name OFFICE\n!");
    expect(text).toContain("interface TwentyFiveGigE1/0/13");
    expect(text).toContain(" switchport trunk allowed vlan 10,20,30,50");
    expect(text).toContain("spanning-tree vlan 1-4094 priority 4096");
    expect(text).toContain("ip dhcp excluded-address 10.20.20.1 10.20.20.99");
    expect(text).toContain("ip dhcp pool OFFICE");
  });
});

// Real Catalyst 1300 output (C1300-24T-4X, firmware 4.1.7.24), password hash removed.
const REAL_RUN = `config-file-header
switch45d728
v4.1.7.24 / RLSB4.1.8_951_524_002
CLI v1.0
file SSD indicator encrypted
@
ssd-control-start
ssd config
ssd file passphrase control unrestricted
no ssd file integrity control
ssd-control-end cb0a3fdb1f3a1af4e4430033719968c0
!
!
unit-type-control-start
unit-type unit 1 network gi uplink te
unit-type unit 2 network gi uplink te
unit-type-control-end
!
voice vlan oui-table add 0001e3 Siemens_AG_phone
voice vlan oui-table add 00036b Cisco_phone
bonjour interface range vlan 1
hostname switch45d728
username hs password encrypted REDACTED privilege 15
!`;
const REAL_VERSION = `Active-image: flash://system/images/image_4.1.7.24.bin
  Version: 4.1.7.24
  MD5 Digest: fac373003a28d93a9c90fa9f3157cdb2
  Date: 27-Aug-2025`;
const REAL_INVENTORY = `
NAME: "1"  DESCR: "Catalyst 1300 Series Managed Switch, 24-port GE, 4x10G SFP+ (C1300-24T-4X)"
PID: C1300-24T-4X  VID:  V02  SN: DT33018056U  `;

describe("real Catalyst 1300 output", () => {
  it("parses a factory-fresh C1300 and refuses to configure it as a C9300X", async () => {
    const { checkIdentity } = await import("./compare");
    const cfg = parseRunningConfig(REAL_RUN);
    expect(cfg.family).toBe("c1300");
    expect(cfg.hostname).toBe("switch45d728");
    expect(cfg.users).toEqual(["hs"]);
    expect(cfg.vlans.size).toBe(0);
    const id = parseIdentity(REAL_VERSION, REAL_INVENTORY);
    expect(id).toEqual({ model: "C1300-24T-4X", serial: "DT33018056U", version: "4.1.7.24" });
    const inventory = [
      { name: "OA-L3", model: "C9300X-24Y-E" },
      { name: "B1-OA-SW", model: "C1300-24T-4X" },
      { name: "B2-OA-SW", model: "C1300-24T-4X" },
    ];
    // Picked OA-L3 by mistake (what happened on the real switch): blocked.
    const wrong = checkIdentity(inventory[0], cfg, id, inventory, "iosxe");
    expect(wrong.ok).toBe(false);
    expect(wrong.problems.join(" ")).toMatch(/This switch is a C1300-24T-4X, but OA-L3 in the inventory is a C9300X-24Y-E/);
    expect(wrong.problems.join(" ")).toMatch(/uses Catalyst 1300 commands/);
    expect(wrong.candidates).toEqual(["B1-OA-SW", "B2-OA-SW"]);
    // The right model: allowed; the factory hostname gives no warning.
    const right = checkIdentity(inventory[1], cfg, id, inventory, "c1300");
    expect(right).toMatchObject({ ok: true, warnings: [] });
    // A recorded serial that differs: blocked.
    expect(checkIdentity({ ...inventory[1], serial: "OTHER123" }, cfg, id, inventory, "c1300").ok).toBe(false);
  });
});

describe("merged commands", () => {
  it("puts all new VLANs in one vlan database block and merges blocks of one interface", async () => {
    const { mergeBlocks } = await import("./compare");
    const out = mergeBlocks([
      "hostname B2-OA-SW",
      "vlan database", "vlan 11", "exit",
      "interface vlan 11", " name OA_HEAD_OFFICE", "exit",
      "vlan database", "vlan 200", "exit",
      "interface vlan 200", " name OA_MGMT", "exit",
      "interface vlan 200", " ip address 10.5.200.22 255.255.255.0", "exit",
      "spanning-tree priority 4096",
    ]);
    expect(out).toEqual([
      "hostname B2-OA-SW",
      "vlan database", "vlan 11,200", "exit",
      "interface vlan 11", " name OA_HEAD_OFFICE", "exit",
      "interface vlan 200", " name OA_MGMT", " ip address 10.5.200.22 255.255.255.0", "exit",
      "spanning-tree priority 4096",
    ]);
  });
});

describe("real C1300 config with ports (structure from a C1300-24T-4X, names and IPs replaced)", () => {
  const REAL = `config-file-header
ACCESS-1
v4.1.7.24 / RLSB4.1.8_951_524_002
CLI v1.0
@
!
vlan database
vlan 10,20,30
exit
hostname ACCESS-1
!
interface vlan 10
 name MGMT
 ip address 10.20.10.11 255.255.255.0
!
interface GigabitEthernet1/0/1
 description Office PC
 spanning-tree portfast
 spanning-tree bpduguard enable
 switchport access vlan 20
!
interface TenGigabitEthernet1/0/1
 description Uplink CORE-L3
 switchport mode trunk
!
exit
ip default-gateway 10.20.10.1`;

  it("reads access ports without a mode line and trunks without a VLAN list", () => {
    const c = parseRunningConfig(REAL);
    // No "switchport mode access" is shown: access is the default.
    expect(c.interfaces.get("gi1/0/1")).toMatchObject({ mode: null, accessVlan: 20, portfast: true, bpduguard: true, description: "Office PC" });
    // No allowed list on the trunk: all VLANs.
    expect(c.interfaces.get("te1/0/1")).toMatchObject({ mode: "trunk", allowed: null });
    const i = intendedFor(sampleSite().tables, sampleSite().info, "ACCESS-1")!;
    const d = compareConfig(i.config, c);
    // gi1/0/1 matches (default mode = access); the trunk needs its VLAN list.
    expect(d.find((x) => x.item === "gi1/0/1")).toBeUndefined();
    expect(d.find((x) => x.item === "te1/0/1")?.actual).toMatch(/allowed all → 10,20,30,50/);
  });
});
