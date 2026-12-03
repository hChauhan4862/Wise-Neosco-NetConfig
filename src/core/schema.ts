/**
 * The data model, described once. The Excel template, the import, the
 * comparison preview and the inventory editor are all driven by these tables.
 */

export type CellValue = string | number | boolean | null;
export type Row = Record<string, CellValue>;

export type ColumnType = "text" | "int" | "number" | "bool" | "enum" | "ip" | "cidr" | "vlanlist" | "password";

export interface Column {
  key: string;
  header: string;
  type: ColumnType;
  required?: boolean;
  options?: string[];
  width?: number;
  help: string;
  example?: CellValue;
}

export interface TableDef {
  id: TableId;
  sheet: string;
  title: string;
  /** Columns that identify a row. A different value means a different row. */
  key: string[];
  help: string;
  columns: Column[];
}

export type TableId = "locations" | "networks" | "models" | "vlans" | "switches" | "ports" | "endpoints" | "credentials" | "policies";

export const SWITCH_ROLES = ["Core L3", "Distribution", "Access", "Field", "Other"];
export const CONSOLE_TYPES = ["USB-C", "Mini-USB", "RJ45", "None"];
export const PORT_MODES = ["access", "trunk", "routed", "shutdown"];
export const POLICY_TYPES = ["ACL", "Static route", "DHCP", "Spanning tree", "Stack", "Global", "Other"];
export const POLICY_STATUS = ["Ready", "Proposed", "TODO"];
export const MODEL_KINDS = ["Switch", "Router", "Firewall", "Camera", "NVR", "Access Reader", "IP Phone", "Wi-Fi AP", "PC", "Server", "Printer", "UPS", "Unmanaged Switch", "Other"];
export const ENDPOINT_TYPES = [
  "Camera",
  "NVR",
  "Access Reader",
  "IP Phone",
  "Wi-Fi AP",
  "PC",
  "Server",
  "Printer",
  "UPS",
  "Firewall",
  "Unmanaged Switch",
  "Other",
];

export const TABLES: TableDef[] = [
  {
    id: "credentials",
    sheet: "Credentials",
    title: "Credentials",
    key: ["name"],
    help: "Logins for the switches. Mark exactly one row “Use for Reset = Yes”: it replaces the factory login when a new switch forces a username/password change.",
    columns: [
      { key: "name", header: "Name", type: "text", required: true, width: 20, help: "Label shown in the connect list (“default” = cisco/cisco is built in)", example: "Plant admin" },
      { key: "username", header: "Username", type: "text", required: true, width: 16, help: "Login username", example: "cisco" },
      { key: "password", header: "Password", type: "password", required: true, width: 18, help: "Login password (stored in plain text in this file)", example: "cisco" },
      { key: "reset", header: "Use for Reset", type: "bool", width: 13, help: "Yes on exactly one row", example: false },
      { key: "notes", header: "Notes", type: "text", width: 30, help: "Free text" },
    ],
  },
  {
    id: "locations",
    sheet: "Locations",
    title: "Locations",
    key: ["name"],
    help: "Every place used in the other sheets (rooms, racks, buildings). Location columns elsewhere can only use these names.",
    columns: [
      { key: "name", header: "Name", type: "text", required: true, width: 26, help: "Short unique name, e.g. Server Room", example: "Server Room" },
      { key: "building", header: "Building / Area", type: "text", width: 24, help: "Optional grouping", example: "Main building 2F" },
      { key: "notes", header: "Notes", type: "text", width: 36, help: "Free text" },
    ],
  },
  {
    id: "networks",
    sheet: "Networks",
    title: "Networks",
    key: ["name"],
    help: "Network groups used by the VLANs (e.g. OA office, FA factory, CCTV).",
    columns: [
      { key: "name", header: "Name", type: "text", required: true, width: 14, help: "Short name, e.g. OA", example: "OA" },
      { key: "description", header: "Description", type: "text", width: 34, help: "What the network is for", example: "Office network" },
      { key: "notes", header: "Notes", type: "text", width: 36, help: "Free text" },
    ],
  },
  {
    id: "models",
    sheet: "Models",
    title: "Models",
    key: ["model"],
    help: "Hardware models. A switch model's port layout is used to check port names, SFP cages and PoE.",
    columns: [
      { key: "model", header: "Model", type: "text", required: true, width: 18, help: "Model code, e.g. C1300-24FP-4X", example: "C1300-24XTS" },
      { key: "kind", header: "Kind", type: "enum", options: MODEL_KINDS, width: 14, help: "What it is", example: "Switch" },
      { key: "vendor", header: "Vendor", type: "text", width: 12, help: "Manufacturer", example: "Cisco" },
      {
        key: "ports",
        header: "Port Layout",
        type: "text",
        width: 46,
        help: "Switch ports as groups separated by ';': name range, then sfp and/or poe. Example: gi1/0/1-24 poe; te1/0/1-4 sfp",
        example: "te1/0/1-12; te1/0/13-24 sfp",
      },
      { key: "poeBudget", header: "PoE Budget (W)", type: "number", width: 14, help: "Total PoE power in watts (empty = no PoE)", example: null },
      { key: "console", header: "Console", type: "enum", options: CONSOLE_TYPES, width: 11, help: "Console port type", example: "USB-C" },
      { key: "notes", header: "Notes", type: "text", width: 36, help: "Free text" },
    ],
  },
  {
    id: "vlans",
    sheet: "VLANs",
    title: "VLANs",
    key: ["vlan"],
    help: "One row per VLAN. The subnet is used to check every IP address that uses this VLAN.",
    columns: [
      { key: "vlan", header: "VLAN ID", type: "int", required: true, width: 10, help: "1–4094", example: 10 },
      { key: "name", header: "Name", type: "text", required: true, width: 22, help: "VLAN name on the switch (no spaces recommended)", example: "OFFICE" },
      { key: "network", header: "Network", type: "text", width: 14, help: "Name from the Networks sheet", example: "OA" },
      { key: "subnet", header: "Subnet", type: "cidr", width: 18, help: "Network in CIDR form, e.g. 10.1.10.0/24", example: "10.1.10.0/24" },
      { key: "gateway", header: "Gateway", type: "ip", width: 16, help: "Default gateway of the VLAN", example: "10.1.10.1" },
      { key: "gatewayDevice", header: "Gateway Device", type: "text", width: 18, help: "Switch (or firewall from Endpoints) that owns the gateway", example: "CORE-L3" },
      { key: "dhcpStart", header: "DHCP Start", type: "ip", width: 16, help: "First DHCP address (empty = no DHCP)", example: "10.1.10.100" },
      { key: "dhcpEnd", header: "DHCP End", type: "ip", width: 16, help: "Last DHCP address", example: "10.1.10.200" },
      { key: "notes", header: "Notes", type: "text", width: 36, help: "Free text" },
    ],
  },
  {
    id: "switches",
    sheet: "Switches",
    title: "Switches",
    key: ["name"],
    help: "One row per switch. The name is the hostname on the switch; renaming a switch here counts as removing the old one and adding a new one.",
    columns: [
      { key: "name", header: "Name", type: "text", required: true, width: 20, help: "Hostname (letters, digits, - _ .)", example: "CORE-L3" },
      { key: "role", header: "Role", type: "enum", options: SWITCH_ROLES, width: 14, help: "Position in the network", example: "Core L3" },
      { key: "model", header: "Model", type: "text", width: 20, help: "Model from the Models sheet (its port layout checks the Ports sheet)", example: "C1300-24XTS" },
      { key: "location", header: "Location", type: "text", width: 18, help: "Name from the Locations sheet", example: "Server Room" },
      { key: "mgmtVlan", header: "Mgmt VLAN", type: "int", width: 11, help: "VLAN of the management IP", example: 10 },
      { key: "mgmtIp", header: "Mgmt IP", type: "ip", width: 16, help: "Management IP address (used for SSH/Telnet)", example: "10.1.10.2" },
      {
        key: "stpPriority",
        header: "STP Priority",
        type: "int",
        width: 12,
        help: "Spanning-tree bridge priority: a multiple of 4096, lower wins root (e.g. 4096 on the core). Empty = switch default 32768",
        example: null,
      },
      { key: "serial", header: "Serial Number", type: "text", width: 16, help: "Filled in from the switch when known" },
      { key: "notes", header: "Notes", type: "text", width: 36, help: "Free text" },
    ],
  },
  {
    id: "ports",
    sheet: "Ports",
    title: "Ports",
    key: ["switch", "port"],
    help: "One row per configured switch port. Ports not listed are left alone.",
    columns: [
      { key: "switch", header: "Switch", type: "text", required: true, width: 18, help: "Name from the Switches sheet", example: "CORE-L3" },
      { key: "port", header: "Port", type: "text", required: true, width: 12, help: "Cisco port name, e.g. gi1/0/1, te1/0/13, Po1", example: "te1/0/13" },
      { key: "mode", header: "Mode", type: "enum", options: PORT_MODES, width: 10, help: "access, trunk, routed or shutdown", example: "trunk" },
      { key: "accessVlan", header: "Access VLAN", type: "int", width: 12, help: "For access ports", example: null },
      { key: "nativeVlan", header: "Native VLAN", type: "int", width: 12, help: "For trunk ports", example: 1 },
      { key: "allowedVlans", header: "Allowed VLANs", type: "vlanlist", width: 18, help: "For trunk ports, e.g. 10,20,30-35 (empty = all)", example: "10,20" },
      { key: "lag", header: "Port-channel", type: "int", width: 12, help: "LACP port-channel number this port belongs to (1 = Po1). Give every member the same number; the peer's members need one too", example: null },
      { key: "poe", header: "PoE", type: "bool", width: 7, help: "Yes / No", example: false },
      { key: "description", header: "Description", type: "text", width: 26, help: "Port description on the switch", example: "Uplink to ACCESS-1" },
      { key: "peerSwitch", header: "Peer Switch", type: "text", width: 18, help: "Switch-to-switch links only: the switch at the other end (devices are connected in the Endpoints sheet)", example: "ACCESS-1" },
      { key: "peerPort", header: "Peer Port", type: "text", width: 12, help: "Port on the peer switch. That port should point back here.", example: "te1/0/1" },
      { key: "notes", header: "Notes", type: "text", width: 30, help: "Free text" },
    ],
  },
  {
    id: "endpoints",
    sheet: "Endpoints",
    title: "Endpoints",
    key: ["name"],
    help: "Every other device: cameras, phones, APs, PCs, NVRs, servers…",
    columns: [
      { key: "name", header: "Name", type: "text", required: true, width: 20, help: "Unique device name", example: "CAM-001" },
      { key: "type", header: "Type", type: "enum", options: ENDPOINT_TYPES, width: 16, help: "Device type", example: "Camera" },
      { key: "model", header: "Model", type: "text", width: 16, help: "Optional, from the Models sheet", example: null },
      { key: "location", header: "Location", type: "text", width: 18, help: "Name from the Locations sheet", example: "Gate" },
      { key: "vlan", header: "VLAN", type: "int", width: 8, help: "VLAN ID", example: 50 },
      { key: "ip", header: "IP", type: "ip", width: 16, help: "Fixed IP address (empty = DHCP)", example: "10.1.50.11" },
      { key: "mac", header: "MAC", type: "text", width: 18, help: "Optional" },
      { key: "switch", header: "Switch", type: "text", width: 18, help: "Switch it connects to", example: "ACCESS-1" },
      { key: "port", header: "Port", type: "text", width: 12, help: "Switch port", example: "gi1/0/5" },
      { key: "notes", header: "Notes", type: "text", width: 30, help: "Free text" },
    ],
  },
  {
    id: "policies",
    sheet: "Policies",
    title: "Policies",
    key: ["switch", "name"],
    help: "Switch settings that are not ports or VLANs: ACLs, static routes, DHCP pools, spanning tree, stacking. Describe what is wanted; TODO = still needs information.",
    columns: [
      { key: "switch", header: "Switch", type: "text", required: true, width: 16, help: "Name from the Switches sheet", example: "CORE-L3" },
      { key: "name", header: "Name", type: "text", required: true, width: 22, help: "Short unique name per switch, e.g. ACL-GUEST-IN", example: "DEFAULT-ROUTE" },
      { key: "type", header: "Type", type: "enum", options: POLICY_TYPES, width: 14, help: "What kind of setting", example: "Static route" },
      { key: "appliesTo", header: "Applies To", type: "text", width: 18, help: "Interface, VLAN or direction, e.g. VLAN 34 in", example: "global" },
      { key: "rule", header: "Rule", type: "text", required: true, width: 70, help: "What the setting must do, in plain words or CIDR terms", example: "0.0.0.0/0 via the firewall" },
      { key: "status", header: "Status", type: "enum", options: POLICY_STATUS, width: 11, help: "Ready, Proposed (needs approval) or TODO (needs information)", example: "TODO" },
      { key: "notes", header: "Notes", type: "text", width: 36, help: "Free text" },
    ],
  },
];

/** Which sheets each sheet refers to (TABLES is ordered so these come first). */
export const DEPENDS: Record<TableId, string[]> = {
  locations: [],
  networks: [],
  models: [],
  credentials: [],
  vlans: ["Networks"],
  switches: ["Models", "Locations", "VLANs", "Credentials"],
  ports: ["Switches", "VLANs"],
  endpoints: ["Switches", "Ports", "VLANs", "Models", "Locations"],
  policies: ["Switches"],
};

export const TABLE: Record<TableId, TableDef> = Object.fromEntries(TABLES.map((t) => [t.id, t])) as Record<
  TableId,
  TableDef
>;

export interface SiteInfo {
  name: string;
  location: string;
  notes: string;
  /** Settings every managed switch gets. */
  domain?: string;
  dns?: string;
  ntp?: string;
}

export const SITE_FIELDS: { key: keyof SiteInfo; label: string }[] = [
  { key: "name", label: "Site name" },
  { key: "location", label: "Location" },
  { key: "notes", label: "Notes" },
  { key: "domain", label: "Domain name" },
  { key: "dns", label: "DNS servers" },
  { key: "ntp", label: "NTP servers" },
];

export type Tables = Record<TableId, Row[]>;

export type DiagramPositions = Record<string, { x: number; y: number }>;

export interface Site {
  diagramPositions?: DiagramPositions;
  id: string;
  info: SiteInfo;
  tables: Tables;
  createdAt: number;
  updatedAt: number;
  /** Time of the last Excel export; a reminder shows while updatedAt is newer. */
  exportedAt: number | null;
  /** History: the current version, and the versions redo steps forward to (next first). */
  head?: string;
  redo?: string[];
  /** Bookkeeping of the History format (see Store). */
  historyFormat?: number;
}

export function emptyTables(): Tables {
  return { locations: [], networks: [], models: [], credentials: [], vlans: [], switches: [], ports: [], endpoints: [], policies: [] };
}

export function newSite(name: string): Site {
  const now = Date.now();
  return {
    id: crypto.randomUUID(),
    info: { name, location: "", notes: "", domain: "", dns: "", ntp: "" },
    tables: emptyTables(),
    createdAt: now,
    updatedAt: now,
    exportedAt: null,
  };
}

/** A row's identity, case-insensitive (e.g. "core-l3|te1/0/1"). */
export function rowKey(def: TableDef, row: Row): string {
  return def.key.map((k) => normKey(row[k])).join("|");
}

export function normKey(v: unknown): string {
  return String(v ?? "")
    .trim()
    .toLowerCase();
}

export function blankRow(def: TableDef): Row {
  return Object.fromEntries(def.columns.map((c) => [c.key, c.type === "bool" ? false : null]));
}

/** Display text for a cell. Passwords are shown as typed (the user chose plain text). */
export function cellText(col: Column, v: CellValue): string {
  if (v === null || v === undefined || v === "") return "";
  if (col.type === "bool") return v ? "Yes" : "No";
  return String(v);
}

export function sameValue(a: CellValue, b: CellValue): boolean {
  const n = (v: CellValue) => (v === null || v === undefined || v === "" ? null : v);
  const x = n(a);
  const y = n(b);
  if (typeof x === "string" && typeof y === "string") return x.trim() === y.trim();
  return x === y;
}

/**
 * The Cisco factory login, always available as the credential "default".
 * It is never stored with the data; the Excel export lists it as a read-only
 * first row (so drop-downs offer it) and the import skips it.
 */
export const DEFAULT_CREDENTIAL: Row = {
  name: "default",
  username: "cisco",
  password: "cisco",
  reset: false,
  notes: "Built in (Cisco factory login). Always available; changes to this row are ignored.",
};

export const isDefaultCredentialName = (v: unknown) => normKey(v) === "default";
