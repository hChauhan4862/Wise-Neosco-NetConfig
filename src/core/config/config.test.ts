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

