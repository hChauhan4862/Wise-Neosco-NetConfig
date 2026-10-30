import { useRef, useState } from "react";
import { parseWorkbook } from "../../core/excel";
import { fillLists } from "../../core/lists";
import { emptyTables } from "../../core/schema";
import { newSite, SITE_FIELDS, type Site, type SiteInfo } from "../../core/schema";
import { sampleSite } from "../../core/sample";
import { useApp } from "../state";
import { confirmDialog, typeToConfirm } from "../dialog";

export function SitesPage() {
  const app = useApp();
  const [name, setName] = useState("");
  const [editing, setEditing] = useState<Site | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  /** A new site with everything from an exported file (name from its Site sheet). */
  const fromExcel = async (f: File) => {
    try {
      const parsed = await parseWorkbook(await f.arrayBuffer());
      let name = (parsed.info.name || f.name.replace(/\.xlsx$/i, "")).trim() || "Imported site";
      const base = name;
      for (let n = 2; app.sites.some((x) => x.info.name.toLowerCase() === name.toLowerCase()); n++) name = `${base} (${n})`;
      const s = newSite(name);
      // Every Site sheet field (domain, DNS, NTP too), with the name made unique.
      s.info = { ...s.info, ...Object.fromEntries(Object.entries(parsed.info).filter(([, v]) => v !== undefined)), name };
      s.tables = fillLists({ ...emptyTables(), ...parsed.tables });
      const rows = Object.values(s.tables).reduce((a, t) => a + t.length, 0);
      if (!(await confirmDialog(`Create the site “${name}” with ${rows} rows from ${f.name}?`, { title: "New site from Excel", okText: "Create site" }))) return;
      // Straight from a file: that file is the backup, so no export reminder yet.
      await create(s, "create", true);
    } catch (e) {
      app.toast((e as Error).message, "error");
    } finally {
      if (fileInput.current) fileInput.current.value = "";
    }
  };

  const create = async (s: Site, reason: string, backedUp = false) => {
    if (app.sites.some((x) => x.info.name.toLowerCase() === s.info.name.toLowerCase()))
      return app.toast(`A site called “${s.info.name}” already exists.`, "error");
    await app.saveSite(s, reason, { backedUp });
    await app.selectSite(s.id);
    setName("");
    app.toast(`Created ${s.info.name}.`);
  };

  const remove = async (s: Site) => {
    const ok = await typeToConfirm(`Delete the site “${s.info.name}” and its history? This cannot be undone. Export it first if you may need it.`, s.info.name, { title: "Delete site" });
    if (!ok) return;
    await app.store.deleteSite(s.id);
    if (app.settings.activeSiteId === s.id) await app.setSettings({ ...app.settings, activeSiteId: null });
    await app.reload();
    app.toast(`Deleted ${s.info.name}.`);
  };

  return (
    <section className="page">
      <header className="page-head">
        <div>
          <p className="muted">Each site (plant / project) has its own inventory, credentials, Excel file and history.</p>
        </div>
      </header>
      <form
        className="card toolbar"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) void create(newSite(name.trim()), "create");
        }}
      >
        <input placeholder="New site name" value={name} onChange={(e) => setName(e.target.value)} />
        <button className="primary" disabled={!name.trim()}>
          Create site
        </button>
        <span className="grow" />
        <input ref={fileInput} type="file" accept=".xlsx" hidden onChange={(e) => e.target.files?.[0] && void fromExcel(e.target.files[0])} />
        <button type="button" onClick={() => fileInput.current?.click()}>
          New site from Excel…
        </button>
        <button
          type="button"
          onClick={() => {
            const s = sampleSite();
            let n = 1;
            while (app.sites.some((x) => x.info.name === s.info.name)) s.info.name = `Demo Plant ${++n}`;
            void create(s, "create");
          }}
        >
          Add demo site
        </button>
      </form>
      <div className="table-wrap">
        <table className="grid">
          <thead>
            <tr>
              <th>Site</th>
              <th>Location</th>
              <th>Switches</th>
              <th>Endpoints</th>
              <th>Last change</th>
              <th>Last export</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {app.sites.map((s) => (
              <tr key={s.id} className={app.site?.id === s.id ? "current" : ""}>
                <td>
                  <b>{s.info.name}</b>
                  {app.site?.id === s.id && <span className="badge new">active</span>}
                </td>
                <td>{s.info.location}</td>
                <td>{s.tables.switches.length}</td>
                <td>{s.tables.endpoints.length}</td>
                <td>{new Date(s.updatedAt).toLocaleString()}</td>
                <td>{s.exportedAt ? new Date(s.exportedAt).toLocaleString() : <span className="error">never</span>}</td>
                <td className="row-actions">
                  {app.site?.id !== s.id && <button onClick={() => void app.selectSite(s.id)}>Open</button>}
                  <button onClick={() => setEditing(s)}>Details</button>
                  <button onClick={() => void app.exportSite(s)}>Export</button>
                  <button className="ghost-danger" onClick={() => void remove(s)}>
                    Delete
                  </button>
                </td>
              </tr>
            ))}
            {app.sites.length === 0 && (
              <tr>
                <td colSpan={7} className="empty-row">
                  No sites yet. Create one above, or add the demo site to look around.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {editing && (
        <InfoEditor
          site={editing}
          onClose={() => setEditing(null)}
          onSave={async (info) => {
            if (app.sites.some((x) => x.id !== editing.id && x.info.name.toLowerCase() === info.name.toLowerCase()))
              return app.toast(`A site called “${info.name}” already exists.`, "error");
            await app.saveSite({ ...editing, info }, "Before editing the site details");
            setEditing(null);
          }}
        />
      )}
    </section>
  );
}

function InfoEditor({ site, onSave, onClose }: { site: Site; onSave: (i: SiteInfo) => void; onClose: () => void }) {
  const [info, setInfo] = useState(site.info);
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form
        className="modal card"
        onSubmit={(e) => {
          e.preventDefault();
          if (info.name.trim()) onSave({ ...info, name: info.name.trim() });
        }}
      >
        <h3>Site details</h3>
        {SITE_FIELDS.map((f) => (
          <label key={f.key}>
            <span>{f.label}</span>
            {f.key === "notes" ? (
              <textarea value={info[f.key]} onChange={(e) => setInfo({ ...info, [f.key]: e.target.value })} rows={3} />
            ) : (
              <input value={info[f.key]} onChange={(e) => setInfo({ ...info, [f.key]: e.target.value })} />
            )}
          </label>
        ))}
        <div className="actions">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="primary" disabled={!info.name.trim()}>
            Save
          </button>
        </div>
      </form>
    </div>
  );
}
