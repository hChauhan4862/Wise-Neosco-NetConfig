/** A small fictional site used for the demo and tests. */
import { newSite, type Row, type Site } from "./schema";
import { fillLists } from "./lists";

export function sampleSite(): Site {
  const s = newSite("Demo Plant");
  s.info.location = "Example Industrial Estate";
  s.info.notes = "Fictional sample data – replace with your own.";
  const vlans: Row[] = [
    { vlan: 10, name: "MGMT", network: "OA", subnet: "10.20.10.0/24", gateway: "10.20.10.1", gatewayDevice: "CORE-L3", dhcpStart: null, dhcpEnd: null, notes: "Switch management" },
    { vlan: 20, name: "OFFICE", network: "OA", subnet: "10.20.20.0/24", gateway: "10.20.20.1", gatewayDevice: "CORE-L3", dhcpStart: "10.20.20.100", dhcpEnd: "10.20.20.200", notes: null },
    { vlan: 30, name: "PHONES", network: "OA", subnet: "10.20.30.0/24", gateway: "10.20.30.1", gatewayDevice: "CORE-L3", dhcpStart: "10.20.30.100", dhcpEnd: "10.20.30.200", notes: null },
    { vlan: 50, name: "CCTV", network: "CCTV", subnet: "10.20.50.0/24", gateway: "10.20.50.1", gatewayDevice: "CORE-L3", dhcpStart: null, dhcpEnd: null, notes: "Fixed IPs only" },
  ];
  const switches: Row[] = [
    { name: "CORE-L3", role: "Core L3", model: "C1300-24XTS", location: "Server Room", mgmtVlan: 10, mgmtIp: "10.20.10.2", stpPriority: 4096, serial: null, notes: null },
    { name: "ACCESS-1", role: "Access", model: "C1300-24FP-4X", location: "Office 1F", mgmtVlan: 10, mgmtIp: "10.20.10.11", serial: null, notes: null },
    { name: "ACCESS-2", role: "Access", model: "C1300-48FP-4X", location: "Production", mgmtVlan: 10, mgmtIp: "10.20.10.12", serial: null, notes: null },
  ];
  const ports: Row[] = [
    { switch: "CORE-L3", port: "te1/0/13", mode: "trunk", accessVlan: null, nativeVlan: 1, allowedVlans: "10,20,30,50", poe: false, description: "Uplink ACCESS-1", peerSwitch: "ACCESS-1", peerPort: "te1/0/1", notes: "SM fiber" },
    { switch: "CORE-L3", port: "te1/0/14", mode: "trunk", accessVlan: null, nativeVlan: 1, allowedVlans: "10,20,30,50", poe: false, description: "Uplink ACCESS-2", peerSwitch: "ACCESS-2", peerPort: "te1/0/1", notes: "SM fiber" },
    { switch: "ACCESS-1", port: "te1/0/1", mode: "trunk", accessVlan: null, nativeVlan: 1, allowedVlans: "10,20,30,50", poe: false, description: "Uplink CORE-L3", peerSwitch: "CORE-L3", peerPort: "te1/0/13", notes: "SM fiber" },
    { switch: "ACCESS-1", port: "gi1/0/1", mode: "access", accessVlan: 20, nativeVlan: null, allowedVlans: null, poe: false, description: "Office PC", peerSwitch: null, peerPort: null, notes: null },
    { switch: "ACCESS-1", port: "gi1/0/2", mode: "access", accessVlan: 30, nativeVlan: null, allowedVlans: null, poe: true, description: "IP phone", peerSwitch: null, peerPort: null, notes: null },
    { switch: "ACCESS-2", port: "te1/0/1", mode: "trunk", accessVlan: null, nativeVlan: 1, allowedVlans: "10,20,30,50", poe: false, description: "Uplink CORE-L3", peerSwitch: "CORE-L3", peerPort: "te1/0/14", notes: "SM fiber" },
    { switch: "ACCESS-2", port: "gi1/0/1", mode: "access", accessVlan: 50, nativeVlan: null, allowedVlans: null, poe: true, description: "Camera gate", peerSwitch: null, peerPort: null, notes: null },
    { switch: "ACCESS-2", port: "gi1/0/2", mode: "access", accessVlan: 50, nativeVlan: null, allowedVlans: null, poe: true, description: "Camera yard", peerSwitch: null, peerPort: null, notes: null },
  ];
  const endpoints: Row[] = [
    { name: "PC-01", type: "PC", model: null, location: "Office 1F", vlan: 20, ip: null, mac: null, switch: "ACCESS-1", port: "gi1/0/1", notes: "DHCP" },
    { name: "PHONE-01", type: "IP Phone", model: null, location: "Office 1F", vlan: 30, ip: "10.20.30.11", mac: null, switch: "ACCESS-1", port: "gi1/0/2", notes: null },
    { name: "CAM-001", type: "Camera", model: null, location: "Gate", vlan: 50, ip: "10.20.50.11", mac: null, switch: "ACCESS-2", port: "gi1/0/1", notes: null },
    { name: "CAM-002", type: "Camera", model: null, location: "Yard", vlan: 50, ip: "10.20.50.12", mac: null, switch: "ACCESS-2", port: "gi1/0/2", notes: null },
  ];
  const credentials: Row[] = [
    { name: "Plant admin", username: "netadmin", password: "Neo#Plant-27x", reset: true, notes: "Example only – choose your own" },
  ];
  const locations: Row[] = [
    { name: "Server Room", building: "Main building", notes: null },
    { name: "Office 1F", building: "Main building", notes: null },
    { name: "Production", building: "Factory hall", notes: null },
    { name: "Gate", building: "Outdoor", notes: null },
    { name: "Yard", building: "Outdoor", notes: null },
  ];
  const networks: Row[] = [
    { name: "OA", description: "Office network", notes: null },
    { name: "CCTV", description: "Cameras and NVRs (isolated)", notes: null },
  ];
  const policies: Row[] = [
    { switch: "CORE-L3", name: "DEFAULT-ROUTE", type: "Static route", appliesTo: "global", rule: "0.0.0.0/0 via the firewall inside IP", status: "TODO", notes: "Firewall IP not known yet" },
    { switch: "CORE-L3", name: "ACL-CCTV-IN", type: "ACL", appliesTo: "VLAN 50 in", rule: "Deny 10.20.50.0/24 to any other VLAN; permit within VLAN 50", status: "Proposed", notes: null },
  ];
  s.tables = fillLists({ locations, networks, models: [], vlans, switches, ports, endpoints, credentials, policies });
  return s;
}
