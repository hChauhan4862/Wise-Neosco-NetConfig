import { describe, expect, it } from "vitest";
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { resetCredentialProblems } from "./rules";
import { validate } from "./validate";
import { applyDiff, diffTables, totals } from "./diff";
import { exportWorkbook, parseWorkbook } from "./excel";
import { emptyTables, newSite, type Tables } from "./schema";
import { Store } from "./store";
import { WrongPassword } from "./vault";
import { idbKV } from "../platform/kv";
import { sampleSite } from "./sample";

describe("C1300 password rules", () => {
  const p = (u: string, pw: string) => resetCredentialProblems(u, pw);
  it("accepts a good password", () => expect(p("netadmin", "Neo#Plant-27x")).toEqual([]));
  it("rule 1 length", () => expect(p("netadmin", "Ab#1x")[0]).toMatch(/Rule 1/));
  it("rule 2 classes", () => expect(p("netadmin", "neoplantkwzq")).toEqual([expect.stringMatching(/Rule 2/)]));
  it("rule 3 repeats", () => expect(p("netadmin", "Neo#Paaaa-27x").join()).toMatch(/Rule 3/));
  it("rule 4 sequences, both directions", () => {
    expect(p("netadmin", "Neo#Plant-123").join()).toMatch(/Rule 4/);
    expect(p("netadmin", "Neo#Plant-321").join()).toMatch(/Rule 4/);
    expect(p("netadmin", "Neo#Plant-xyz").join()).toMatch(/Rule 4/);
  });
  it("rule 5 username and reverse", () => {
    expect(p("plant", "Neo#Plant-27x").join()).toMatch(/Rule 5/);
    expect(p("tnalp", "Neo#Plant-27x").join()).toMatch(/Rule 5/);
  });
  it("rule 6 vendor words and reverse", () => {
    expect(p("netadmin", "Cisco#Plant-27x").join()).toMatch(/Rule 6/);
    expect(p("netadmin", "Ocsic#Plant-27x").join()).toMatch(/Rule 6/);
  });
  it("rule 7 dictionary", () => expect(p("netadmin", "Welcome#2468").join()).toMatch(/Rule 7/));
  it("username cannot stay cisco", () => expect(p("cisco", "Neo#Plant-27x").join()).toMatch(/factory default/));
  it("CLI characters", () => expect(p("netadmin", "Neo Plant-27x?").join()).toMatch(/spaces|help key/));
});

describe("validation", () => {
  it("sample site is clean", () => {
    const issues = validate(sampleSite().tables).filter((i) => i.severity === "error");
    expect(issues).toEqual([]);
  });
  it("finds IP plan problems", () => {
    const t: Tables = emptyTables();
    t.vlans = [
      { vlan: 10, name: "A", subnet: "10.0.10.0/24", gateway: "10.0.10.1", dhcpStart: "10.0.10.100", dhcpEnd: "10.0.10.50" },
      { vlan: 20, name: "B", subnet: "10.0.10.128/25", gateway: "10.0.11.1" },
    ];
    t.switches = [
      { name: "SW1", mgmtVlan: 10, mgmtIp: "10.0.20.2" },
      { name: "CORE", mgmtVlan: 20, mgmtIp: "10.0.11.1" },
    ];
    t.vlans[1].gatewayDevice = "core";
    t.endpoints = [{ name: "CAM", vlan: 10, ip: "10.0.10.1" }];
    t.ports = [{ switch: "SW9", port: "gi1/0/1", mode: "access", accessVlan: 30 }];
    const msgs = validate(t).map((i) => i.message).join("\n");
    expect(msgs).toMatch(/DHCP Start is after DHCP End/);
    expect(msgs).toMatch(/overlaps VLAN 10/);
    expect(msgs).toMatch(/Gateway 10.0.11.1 is outside/);
    expect(msgs).toMatch(/10.0.20.2 is outside VLAN 10/);
    expect(msgs).toMatch(/also used by the gateway of VLAN 10/);
    expect(msgs).toMatch(/Switch “SW9” is not in the Switches sheet/);
    expect(msgs).toMatch(/VLAN 30 is not in the VLANs sheet/);
    // The switch that routes a VLAN may use its gateway as management IP.
    expect(msgs).not.toMatch(/10.0.11.1 is also used/);
  });
});

describe("diff", () => {
  it("classifies rows and applies upsert or full sync", () => {
    const cur = emptyTables();
    cur.switches = [
      { name: "A", model: "x" },
      { name: "B", model: "y" },
    ];
    const inc: Partial<Tables> = { switches: [{ name: "a", model: "x2" }, { name: "C", model: "z" }] };
    const d = diffTables(cur, inc);
    const sw = d.find((x) => x.table === "switches")!;
    expect(sw.counts).toEqual({ new: 1, changed: 1, deleted: 1, same: 0 });
    expect(sw.rows.find((r) => r.status === "changed")!.changed).toEqual(["name", "model"]);
    expect(d.find((x) => x.table === "vlans")!.inFile).toBe(false);
    expect(totals(d)).toEqual({ new: 1, changed: 1, deleted: 1, same: 0 });
    expect(applyDiff(cur, d, false).switches.map((r) => r.name)).toEqual(["a", "C", "B"]);
    expect(applyDiff(cur, d, true).switches.map((r) => r.name)).toEqual(["a", "C"]);
  });
});

describe("excel", () => {
  it("round-trips a site", async () => {
    const site = sampleSite();
    const bytes = await exportWorkbook(site);
    const parsed = await parseWorkbook(bytes);
    expect(parsed.problems).toEqual([]);
    expect(parsed.info.name).toBe(site.info.name);
    const d = diffTables(site.tables, parsed.tables);
    expect(totals(d)).toMatchObject({ new: 0, changed: 0, deleted: 0 });
  });
  it("template has example rows and imports", async () => {
    const bytes = await exportWorkbook(newSite("Blank"), { examples: true });
    const parsed = await parseWorkbook(bytes);
    expect(parsed.tables.switches?.[0]?.name).toBe("CORE-L3");
    // The built-in default row is in the file but not imported.
    expect(parsed.tables.credentials?.map((c) => c.name)).toEqual(["Plant admin"]);
  });
  it("rejects unrelated files", async () => {
    await expect(parseWorkbook(new Uint8Array([1, 2, 3]))).rejects.toThrow(/not an Excel/);
  });
});

describe("store", () => {
  it("encrypts, keeps the last N snapshots, re-wraps the key, erases", async () => {
    const kv = idbKV(new IDBFactory());
    const store = await Store.setup(kv, "master-pass-1", 1000);
    const s = await store.settings();
    await store.saveSettings({ ...s, historyLimit: 3 });
    let site = sampleSite();
    site = await store.saveSite(site, "create");
    for (let i = 0; i < 5; i++) site = await store.saveSite({ ...site, info: { ...site.info, notes: `v${i}` } }, `edit ${i}`);
    const hist = await store.history(site.id);
    expect(hist.length).toBe(3);
    expect(hist[0].reason).toBe("edit 4");
    expect(hist[0].site.info.notes).toBe("v3");
    // Saving the same data again adds no version.
    await store.saveSite({ ...site }, "no change");
    expect((await store.history(site.id))[0].reason).toBe("edit 4");
    // Size by kind of key.
    const u = await kv.usage();
    expect(u.groups.site.count).toBe(1);
    expect(u.groups.hist.count).toBe(3);
    expect(u.groups.hist.bytes).toBeGreaterThan(100);
    // Nothing readable in storage.
    const raw = await kv.get(`site:${site.id}`);
    expect(raw).not.toContain("CORE");
    await expect(Store.unlock(kv, "wrong-password")).rejects.toBeInstanceOf(WrongPassword);
    await Store.changePassword(kv, "master-pass-1", "master-pass-2");
    await expect(Store.unlock(kv, "master-pass-1")).rejects.toBeInstanceOf(WrongPassword);
    const again = await Store.unlock(kv, "master-pass-2");
    expect((await again.site(site.id))?.info.notes).toBe("v4");
    const restored = await again.restore(hist[2]);
    expect(restored.info.notes).toBe("v1");
    await Store.erase(kv);
    expect(await Store.meta(kv)).toBeNull();
  });
});

describe("tree and links", () => {
  it("nests location ▸ switch ▸ port ▸ device and finds switch links once", async () => {
    const { buildTree, switchLinks, endpointSummary } = await import("./tree");
    const t = sampleSite().tables;
    const tree = buildTree(t);
    const office = tree.find((l) => l.name === "Office 1F")!;
    const acc1 = office.switches.find((s) => s.sw.name === "ACCESS-1")!;
    expect(acc1.ports.map((p) => p.port.port)).toEqual(["gi1/0/1", "gi1/0/2", "te1/0/1"]);
    expect(acc1.ports.find((p) => p.port.port === "gi1/0/2")!.endpoints.map((e) => e.name)).toEqual(["PHONE-01"]);
    expect(endpointSummary(acc1)).toEqual([
      { type: "PC", count: 1 },
      { type: "IP Phone", count: 1 },
    ]);
    // Each uplink is listed on both switches but is one cable.
    expect(switchLinks(t).map((l) => `${l.a} ${l.aPort}-${l.b} ${l.bPort}`)).toEqual(["CORE-L3 te1/0/13-ACCESS-1 te1/0/1", "CORE-L3 te1/0/14-ACCESS-2 te1/0/1"]);
  });
  it("template export: linked names, rules and the overview sheet", async () => {
    const ExcelJS = (await import("exceljs")).default;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await exportWorkbook(newSite("T"), { examples: true })) as unknown as ArrayBuffer);
    expect(wb.worksheets.map((w) => w.name)).toEqual(["Read Me", "Site", "Credentials", "Locations", "Networks", "Models", "VLANs", "Switches", "Ports", "Endpoints", "Policies"]);
    const names = (wb.definedNames as unknown as { model: { name: string }[] }).model.map((n) => n.name);
    expect(names).toContain("SwitchNames");
  });
});

