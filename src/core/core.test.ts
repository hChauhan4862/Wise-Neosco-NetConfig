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
  it("encrypts, keeps the last N versions, re-wraps the key, erases", async () => {
    const kv = idbKV(new IDBFactory());
    const store = await Store.setup(kv, "master-pass-1", 1000);
    const s = await store.settings();
    await store.saveSettings({ ...s, historyLimit: 3 });
    let site = sampleSite();
    site = await store.saveSite(site, "create");
    for (let i = 0; i < 5; i++) site = await store.saveSite({ ...site, info: { ...site.info, notes: `v${i}` } }, `edit ${i}`);
    const hist = await store.history(site.id);
    expect(hist.length).toBe(3);
    expect(hist[0].reason).toBe("Edit 4");
    expect(hist[0].site.info.notes).toBe("v4");
    expect(hist[0].key).toBe(site.head);
    // Saving the same data again adds no version.
    await store.saveSite({ ...site }, "no change");
    expect((await store.history(site.id))[0].reason).toBe("Edit 4");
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
    expect(restored.info.notes).toBe("v2");
    await Store.erase(kv);
    expect(await Store.meta(kv)).toBeNull();
  });
});

describe("history tree", () => {
  const setup = async () => {
    const kv = idbKV(new IDBFactory());
    const store = await Store.setup(kv, "master-pass-1", 1000);
    let site = await store.saveSite(sampleSite(), "create");
    const edit = async (notes: string) => (site = await store.saveSite({ ...site, info: { ...site.info, notes } }, `Before setting notes ${notes}`));
    return { kv, store, edit, id: site.id };
  };

  it("undo and redo move along the versions without adding any", async () => {
    const { store, edit, id } = await setup();
    await edit("a");
    await edit("b");
    const before = (await store.history(id)).length;
    const u = await store.undo(id);
    expect(u?.action).toBe("Setting notes b");
    expect(u?.site.info.notes).toBe("a");
    expect(await store.undoState(u!.site)).toEqual({ undo: "Setting notes a", redo: "Setting notes b" });
    await store.undo(id);
    expect((await store.site(id))?.info.notes).toBe(sampleSite().info.notes);
    // The oldest version has nothing to go back to.
    expect(await store.undo(id)).toBeNull();
    expect((await store.redo(id))?.site.info.notes).toBe("a");
    expect((await store.redo(id))?.site.info.notes).toBe("b");
    expect(await store.redo(id)).toBeNull();
    expect((await store.history(id)).length).toBe(before);
  });

  it("an edit after an undo starts a branch and ends redo", async () => {
    const { store, edit, id } = await setup();
    await edit("a");
    await edit("b");
    await store.undo(id);
    const site = await edit("c");
    expect(await store.undoState(site)).toEqual({ undo: "Setting notes c", redo: null });
    const h = await store.history(id);
    const byNotes = (n: string) => h.find((v) => v.site.info.notes === n)!;
    // b and c are both children of a.
    expect(byNotes("b").parent).toBe(byNotes("a").key);
    expect(byNotes("c").parent).toBe(byNotes("a").key);
    expect(site.head).toBe(byNotes("c").key);
  });

  it("restoring an earlier version of the branch lets redo walk forward", async () => {
    const { store, edit, id } = await setup();
    await edit("a");
    await edit("b");
    await edit("c");
    const h = await store.history(id);
    const a = h.find((v) => v.site.info.notes === "a")!;
    const r = await store.restore(a);
    expect(r.info.notes).toBe("a");
    expect((await store.history(id)).length).toBe(h.length);
    expect((await store.redo(id))?.site.info.notes).toBe("b");
    expect((await store.redo(id))?.site.info.notes).toBe("c");
  });

  it("keeps export time and bookkeeping when moving between versions", async () => {
    const { store, edit, id } = await setup();
    await edit("a");
    const exported = await store.markExported((await store.site(id))!);
    await store.undo(id);
    expect((await store.site(id))?.exportedAt).toBe(exported.exportedAt);
  });

  it("clears history to one cleanup version", async () => {
    const { store, edit, id } = await setup();
    await edit("a");
    await edit("b");
    const site = await store.clearHistory(id);
    const h = await store.history(id);
    expect(h.map((v) => v.reason)).toEqual(["History cleanup"]);
    expect(h[0].parent).toBeNull();
    expect(site.head).toBe(h[0].key);
    expect(site.info.notes).toBe("b");
    expect(await store.undo(id)).toBeNull();
  });

  it("turns 1.0 history (copies taken before each action) into a chain once", async () => {
    const { kv, store, id } = await setup();
    // Write the 1.0 layout by hand: the site without a current version, and "before" copies.
    const vault = (store as unknown as { vault: { encrypt(v: unknown): Promise<string> } }).vault;
    const cur = (await store.site(id))!;
    for (const k of await kv.keys(`hist:${id}:`)) await kv.del(k);
    const at = (n: number) => `hist:${id}:${String(n).padStart(15, "0")}`;
    const info = (notes: string) => ({ ...cur, info: { ...cur.info, notes } });
    await kv.set(at(1), await vault.encrypt({ at: 1, reason: "Before step one", site: info("0") }));
    await kv.set(at(2), await vault.encrypt({ at: 2, reason: "Before step two", site: info("1") }));
    const { head: _h, redo: _r, ...plain } = { ...cur, info: { ...cur.info, notes: "2" } };
    void _h;
    void _r;
    await kv.set(`site:${id}`, await vault.encrypt(plain));
    const h = await store.history(id);
    expect(h.map((v) => [v.reason, v.site.info.notes])).toEqual([
      ["Step two", "2"],
      ["Step one", "1"],
      ["Oldest kept version", "0"],
    ]);
    expect(h[0].parent).toBe(h[1].key);
    expect(h[1].parent).toBe(h[2].key);
    expect((await store.undo(id))?.site.info.notes).toBe("1");
  });

  it("removes the Undo / Redo versions an earlier build saved, once", async () => {
    const { kv, store, edit, id } = await setup();
    await edit("a");
    const vault = (store as unknown as { vault: { encrypt(v: unknown): Promise<string> } }).vault;
    const real = (await store.history(id))[0];
    const cur = (await store.site(id))!;
    const at = (n: number) => `hist:${id}:${String(Date.now() + n).padStart(15, "0")}`;
    const data = (notes: string) => ({ ...real.site, info: { ...real.site.info, notes } });
    const [u, r] = [at(10), at(20)];
    await kv.set(u, await vault.encrypt({ v: 2, at: 1, reason: "Undo", parent: real.key, site: data("") }));
    await kv.set(r, await vault.encrypt({ v: 2, at: 2, reason: "Redo", parent: u, site: data("a") }));
    const { historyFormat: _f, ...old } = { ...cur, head: r, redo: [] };
    void _f;
    await kv.set(`site:${id}`, await vault.encrypt(old));
    const h = await store.history(id);
    expect(h.map((v) => v.reason)).not.toContain("Undo");
    expect(h.map((v) => v.reason)).not.toContain("Redo");
    expect((await store.site(id))!.head).toBe(real.key);
    expect((await store.undo(id))?.action).toBe(real.reason);
  });

  it("moving devices in the diagram is a version but not a reason to export", async () => {
    const { store, id } = await setup();
    const site = (await store.markExported((await store.site(id))!))!;
    const moved = await store.saveSite({ ...site, diagramPositions: { x: { x: 1, y: 2 } } }, "Before moving 1 device in the diagram");
    expect(moved.updatedAt).toBe(site.updatedAt);
    expect((await store.history(id))[0].reason).toBe("Moving 1 device in the diagram");
    const edited = await store.saveSite({ ...moved, info: { ...moved.info, notes: "n" } }, "Before editing");
    expect(edited.updatedAt).toBeGreaterThanOrEqual(site.exportedAt ?? 0);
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

describe("lists, models and peer links", () => {
  it("checks ports against the model layout, SFP cages, PoE and peer links", async () => {
    const t = sampleSite().tables;
    const clean = validate(t).filter((i) => i.severity === "error");
    expect(clean).toEqual([]);
    t.ports.push({ switch: "CORE-L3", port: "te1/0/25", mode: "access" });
    t.ports.push({ switch: "CORE-L3", port: "te1/0/3", mode: "trunk", notes: "10G LR SFP", peerSwitch: "ACCESS-1", peerPort: "te1/0/2" });
    t.ports.push({ switch: "ACCESS-1", port: "te1/0/2", mode: "trunk", peerSwitch: "ACCESS-2", peerPort: "te1/0/1" });
    t.ports.push({ switch: "CORE-L3", port: "te1/0/5", poe: true });
    const msgs = validate(t).map((i) => `${i.severity}: ${i.message}`).join("\n");
    expect(msgs).toMatch(/error: te1\/0\/25 does not exist on a C1300-24XTS/);
    expect(msgs).toMatch(/error: te1\/0\/3 is a copper \(RJ45\) port on a C1300-24XTS.*te13-24 \(SFP\)/);
    expect(msgs).toMatch(/warning: te1\/0\/5 has no PoE/);
    expect(msgs).toMatch(/warning: ACCESS-1 te1\/0\/2 points to ACCESS-2 te1\/0\/1, not back to CORE-L3 te1\/0\/3/);
  });

  it("flags values missing from the lists and fills them (with catalog layouts)", async () => {
    const { fillLists, missingListEntries } = await import("./lists");
    const t = sampleSite().tables;
    t.switches.push({ name: "NEW-SW", model: "C1300-8FP-2G", location: "Warehouse" });
    expect(missingListEntries(t)).toEqual({ locations: ["Warehouse"], networks: [], models: ["C1300-8FP-2G"] });
    expect(validate(t).map((i) => i.message).join("\n")).toMatch(/“Warehouse” is not in the Locations sheet/);
    const f = fillLists(t);
    expect(f.models.find((m) => m.model === "C1300-8FP-2G")!.ports).toBe("gi1/0/1-8 poe; gi1/0/9-10 sfp");
    expect(missingListEntries(f)).toEqual({ locations: [], networks: [], models: [] });
  });

  it("renames cascade to every reference", async () => {
    const { cascadeRename, referencesTo } = await import("./lists");
    const t = sampleSite().tables;
    const before = t.switches.find((s) => s.name === "ACCESS-1")!;
    const after = { ...before, name: "OFFICE-SW" };
    expect(referencesTo(t, "switches", before)).toBe(6);
    const r = cascadeRename({ ...t, switches: t.switches.map((s) => (s === before ? after : s)) }, "switches", before, after);
    expect(r.ports.filter((p) => p.switch === "OFFICE-SW").length).toBe(3);
    expect(r.ports.find((p) => p.port === "te1/0/13")!.peerSwitch).toBe("OFFICE-SW");
    expect(r.endpoints.filter((e) => e.switch === "OFFICE-SW").length).toBe(2);
    expect(validate(r).filter((i) => i.severity === "error")).toEqual([]);
  });

  it("upgrades data and files from earlier versions", async () => {
    const { upgradeTables } = await import("./lists");
    const old = {
      vlans: [{ vlan: 10, name: "A", network: "OA", subnet: "10.0.0.0/24" }],
      switches: [
        { name: "SW1", model: "C1300-24T-4X", location: "Room", console: "USB-C" },
        { name: "SW2", model: "C1300-24T-4X", location: "Room" },
      ],
      ports: [
        { switch: "SW1", port: "te1/0/1", connectedTo: "SW2 te1/0/1" },
        { switch: "SW1", port: "gi1/0/1", connectedTo: "CAM-1" },
      ],
      endpoints: [{ name: "CAM-1", switch: "SW1", port: "gi1/0/1" }],
      credentials: [],
    };
    const u = upgradeTables(old as never);
    expect(u.ports[0]).toMatchObject({ peerSwitch: "SW2", peerPort: "te1/0/1" });
    expect(u.ports[1]).toMatchObject({ peerSwitch: null });
    expect("connectedTo" in u.ports[0]).toBe(false);
    expect("console" in u.switches[0]).toBe(false);
    expect(u.locations.map((l) => l.name)).toEqual(["Room"]);
    expect(u.networks.map((n) => n.name)).toEqual(["OA"]);
    expect(u.models[0]).toMatchObject({ model: "C1300-24T-4X", ports: "gi1/0/1-24; te1/0/1-4 sfp" });
  });
});

describe("topology layout", () => {
  it("puts cores in a band, other locations below, and follows rings in order", async () => {
    const { layoutTopology } = await import("./topoLayout");
    const t = sampleSite().tables;
    // A ring of three field switches hanging off CORE-L3 at both ends.
    t.locations.push({ name: "Field", building: null, notes: null });
    for (const n of ["FLD-03", "FLD-01", "FLD-02"]) t.switches.push({ name: n, role: "Field", model: "C1300-8FP-2G", location: "Field" });
    const link = (a: string, ap: string, b: string, bp: string) =>
      t.ports.push({ switch: a, port: ap, peerSwitch: b, peerPort: bp }, { switch: b, port: bp, peerSwitch: a, peerPort: ap });
    link("CORE-L3", "te1/0/15", "FLD-01", "gi1/0/9");
    link("FLD-01", "gi1/0/10", "FLD-02", "gi1/0/9");
    link("FLD-02", "gi1/0/10", "FLD-03", "gi1/0/9");
    link("FLD-03", "gi1/0/10", "CORE-L3", "te1/0/16");
    const l = layoutTopology(t);
    const core = l.nodes.find((n) => n.id === "core-l3")!;
    expect(core.core).toBe(true);
    expect(l.nodes.filter((n) => n.id !== "core-l3").every((n) => n.y > core.y)).toBe(true);
    const field = l.nodes.filter((n) => n.id.startsWith("fld")).sort((a, b) => a.y - b.y).map((n) => n.id);
    expect(field).toEqual(["fld-01", "fld-02", "fld-03"]);
    expect(l.edges.length).toBe(6);
    expect(l.edges.every((e) => !/NaN|undefined/.test(e.d))).toBe(true);
    expect(l.roots).toEqual(["core-l3"]);
  });

  it("wraps locations into rows for a narrow view; links to lower rows run between the cards", async () => {
    const { layoutTopology } = await import("./topoLayout");
    const t = sampleSite().tables;
    for (let i = 1; i <= 8; i++) {
      t.locations.push({ name: `Rack ${i}`, building: null, notes: null });
      t.switches.push({ name: `FLD-${i}`, role: "Field", model: "C1300-8FP-2G", location: `Rack ${i}` });
      t.ports.push({ switch: "CORE-L3", port: `gi1/0/${i}`, peerSwitch: `FLD-${i}`, peerPort: "gi1/0/9" }, { switch: `FLD-${i}`, port: "gi1/0/9", peerSwitch: "CORE-L3", peerPort: `gi1/0/${i}` });
    }
    const wide = layoutTopology(t);
    const square = layoutTopology(t, { aspect: 1 });
    const rows = (l: typeof wide) => new Set(l.cards.filter((c) => !c.core).map((c) => c.y)).size;
    expect(rows(wide)).toBe(1);
    expect(rows(square)).toBeGreaterThan(1);
    expect(square.width).toBeLessThan(wide.width);
    // Vertical segments of every link stay outside every card it does not start or end in.
    for (const e of square.edges) {
      const ends = new Set([square.nodes.find((n) => n.id === e.a)!.card, square.nodes.find((n) => n.id === e.b)!.card]);
      const pts = [...e.d.matchAll(/([MHV])([-\d.]+)(?:,([-\d.]+))?/g)];
      let x = 0;
      let y = 0;
      for (const [, c, a, b] of pts) {
        const py = y;
        if (c === "M") [x, y] = [Number(a), Number(b)];
        if (c === "H") x = Number(a);
        if (c === "V") y = Number(a);
        if (c !== "V") continue;
        square.cards.forEach((card, i) => {
          if (ends.has(i)) return;
          const inside = x > card.x && x < card.x + card.w && Math.max(py, y) > card.y && Math.min(py, y) < card.y + card.h;
          expect(inside, `${e.id} crosses ${card.name}`).toBe(false);
        });
      }
    }
  });
});

describe("built-in default credential", () => {
  it("is exported read-only, skipped on import, reserved, and replaces cisco/cisco rows", async () => {
    const { normalizeCredentials, upgradeTables } = await import("./lists");
    const site = sampleSite();
    const ExcelJS = (await import("exceljs")).default;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await exportWorkbook(site)) as unknown as ArrayBuffer);
    expect(wb.getWorksheet("Credentials")!.getRow(2).getCell(1).value).toBe("default");
    const parsed = await parseWorkbook(await exportWorkbook(site));
    expect(parsed.tables.credentials!.some((c) => c.name === "default")).toBe(false);
    // Switches may use "default"; a stored credential may not be called that.
    const t = site.tables;
    expect(validate(t).filter((i) => i.severity === "error")).toEqual([]);
    t.credentials.push({ name: "Default", username: "x", password: "y" });
    expect(validate(t).map((i) => i.message).join()).toMatch(/built-in cisco\/cisco/);
    // Old data: a "Factory default" cisco/cisco row becomes the built-in one.
    const old = { ...emptyTables(), credentials: [{ name: "Factory default", username: "cisco", password: "cisco", reset: false }], switches: [{ name: "SW", credential: "Factory default" }] };
    const n = normalizeCredentials(old);
    expect(n.credentials).toEqual([]);
    // Switches no longer keep a credential: it is chosen when connecting.
    expect("credential" in upgradeTables(old as never).switches[0]).toBe(false);
  });
});

describe("device settings", () => {
  it("checks STP priority, port-channels and policies", () => {
    const t = sampleSite().tables;
    t.switches[1].stpPriority = 5000;
    const a = t.ports.find((p) => p.port === "te1/0/13")!;
    const b = t.ports.find((p) => p.switch === "ACCESS-1" && p.port === "te1/0/1")!;
    a.lag = 1;
    t.ports.push({ switch: "CORE-L3", port: "te1/0/15", mode: "access", accessVlan: 10, lag: 1 });
    t.policies.push({ switch: "NOPE", name: "X", rule: "y", status: "Ready" });
    const msgs = validate(t).map((i) => `${i.severity}: ${i.message}`).join("\n");
    expect(msgs).toMatch(/error: STP Priority 5000 must be a multiple of 4096/);
    expect(msgs).toMatch(/error: Port-channel 1 members must have the same mode and VLANs/);
    expect(msgs).toMatch(/warning: ACCESS-1 te1\/0\/1 is not in a port-channel, but this end is \(Po1\)/);
    expect(msgs).toMatch(/error: Switch “NOPE” is not in the Switches sheet/);
    expect(msgs).toMatch(/warning: Open: DEFAULT-ROUTE on CORE-L3 still needs information/);
    void b;
  });
});

describe("history default", () => {
  it("is 100 in the browser; the old default 10 moves to it once, a chosen value stays", async () => {
    const kv = idbKV(new IDBFactory());
    const store = await Store.setup(kv, "master-pass-1", 1000);
    expect((await store.settings()).historyLimit).toBe(100);
    // Settings saved by an earlier version (no marker) with the old default.
    const vault = (store as unknown as { vault: { encrypt: (v: unknown) => Promise<string> } }).vault;
    await kv.set("settings", await vault.encrypt({ activeSiteId: null, historyLimit: 10, autoLockMinutes: 15, hostKeys: {} }));
    expect((await store.settings()).historyLimit).toBe(100);
    // Chosen after the change: kept, even if it is 10.
    await store.saveSettings({ ...(await store.settings()), historyLimit: 10 });
    expect((await store.settings()).historyLimit).toBe(10);
  });
});
