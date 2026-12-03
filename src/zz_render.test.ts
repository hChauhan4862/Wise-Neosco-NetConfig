import { it } from "vitest";
import { emptyTables } from "./core/schema";
import { readFileSync, writeFileSync } from "node:fs";
import { parseWorkbook } from "./core/excel";
import { topologySvg } from "./ui/topoImage";
import { TOPO_DARK } from "./ui/components/TopologySvg";
it("render", async () => {
  const wb = await parseWorkbook(readFileSync("/tmp/claude-0/-root--t3-projects-wise-neosco-netconfig/d947ef72-1f27-4310-8367-ce342f74814a/scratchpad/plant-before.xlsx"));
  const t = { ...emptyTables(), ...wb.tables } as any;
  for (const device of ["detailed", "panel", "full"] as const)
    for (const spacing of ["normal", "wide"] as const) {
      const svg = topologySvg(t, "Plant", {}, { device, spacing })!;
      writeFileSync("/tmp/claude-0/-root--t3-projects-wise-neosco-netconfig/d947ef72-1f27-4310-8367-ce342f74814a/scratchpad/real-" + device + "-" + spacing + ".svg", svg);
    }
});
