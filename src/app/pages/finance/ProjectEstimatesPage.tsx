import { useEffect, useMemo, useState } from "react";
import { Calculator } from "lucide-react";
import { fetchProjects } from "../../api/projects";
import { getProjectBoq, type BoqCostType, type BoqLevel } from "../../api/project-boq";
import { estimateItemAmount, estimateUnitRate } from "../construction/BoqBomPage";
import { formatCurrencyByGeneralSettings } from "../../utils/generalSettings";
import { createBudgetFromEstimate } from "../../api/budgets";
import { toast } from "sonner";

export function ProjectEstimatesPage() {
  const [projects, setProjects] = useState<any[]>([]);
  const [projectId, setProjectId] = useState("");
  const [levels, setLevels] = useState<BoqLevel[]>([]);
  const [period, setPeriod] = useState(`FY${new Date().getFullYear()}`);
  useEffect(() => { fetchProjects().then(setProjects).catch(() => setProjects([])); }, []);
  useEffect(() => { if (!projectId) return setLevels([]); getProjectBoq(projectId).then(setLevels).catch(() => setLevels([])); }, [projectId]);
  const items = useMemo(() => levels.flatMap((level) => level.items.map((item) => ({ ...item, levelName: level.name }))), [levels]);
  const total = items.reduce((sum, item) => sum + estimateItemAmount(item), 0);
  const byType = useMemo(() => {
    const values: Record<BoqCostType, number> = { material: 0, labour: 0, equipment: 0, other: 0 };
    items.forEach((item) => {
      if (item.components?.length) item.components.forEach((component) => { values[component.costType || "material"] += item.quantity * component.quantity * component.unitRate * (1 + (component.wastagePct || 0) / 100); });
      else values[item.costType || "material"] += estimateItemAmount(item);
    }); return values;
  }, [items]);
  return <div className="space-y-5">
    <div className="flex items-center gap-3"><div className="rounded-lg bg-emerald-600 p-2.5 text-white"><Calculator className="h-5 w-5"/></div><div><h1 className="text-xl font-semibold">Project Estimates</h1><p className="text-sm text-gray-500">Finance view of the live unit-rate estimate maintained by Projects.</p></div></div>
    <div className="flex items-center gap-2"><select value={projectId} onChange={(e) => setProjectId(e.target.value)} className="min-w-80 rounded-lg border bg-white px-3 py-2 text-sm"><option value="">Select project…</option>{projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}</select>{projectId && <><input value={period} onChange={(e) => setPeriod(e.target.value)} className="w-28 rounded-lg border px-3 py-2 text-sm"/><button onClick={() => createBudgetFromEstimate(projectId, period).then(() => toast.success("Finance budget updated from the project estimate.")).catch((error) => toast.error(error instanceof Error ? error.message : "Could not create the budget."))} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white">Create / Refresh Budget</button></>}</div>
    {projectId && <><div className="grid grid-cols-5 gap-3">{(["material","labour","equipment","other"] as BoqCostType[]).map((type) => <div key={type} className="rounded-xl border bg-white p-4"><p className="text-xs capitalize text-gray-500">{type}</p><p className="mt-1 text-lg font-semibold">{formatCurrencyByGeneralSettings(byType[type])}</p></div>)}<div className="rounded-xl bg-emerald-700 p-4 text-white"><p className="text-xs text-emerald-100">Estimated project total</p><p className="mt-1 text-lg font-semibold">{formatCurrencyByGeneralSettings(total)}</p></div></div>
      <div className="overflow-hidden rounded-xl border bg-white"><table className="w-full text-sm"><thead className="bg-gray-50 text-left text-xs text-gray-500"><tr>{["Section","Work item","Quantity","Derived unit rate","Estimated amount"].map((heading) => <th key={heading} className="px-4 py-3">{heading}</th>)}</tr></thead><tbody>{items.map((item) => <tr key={item.id} className="border-t"><td className="px-4 py-3 text-gray-500">{item.levelName}</td><td className="px-4 py-3 font-medium">{item.description}<p className="text-xs text-gray-400">{item.components?.length || 0} inputs</p></td><td className="px-4 py-3">{item.quantity} {item.unit}</td><td className="px-4 py-3">{formatCurrencyByGeneralSettings(estimateUnitRate(item))}</td><td className="px-4 py-3 font-semibold">{formatCurrencyByGeneralSettings(estimateItemAmount(item))}</td></tr>)}</tbody></table>{items.length === 0 && <p className="p-8 text-center text-sm text-gray-400">No project estimate has been entered yet.</p>}</div>
    </>}
  </div>;
}
