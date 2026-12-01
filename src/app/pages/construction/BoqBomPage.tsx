import { useEffect, useMemo, useState } from "react";
import { useParams } from "react-router";
import { ChevronDown, ChevronRight, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { createBoqItem, createBoqLevel, deleteBoqItem, deleteBoqLevel, getProjectBoq, type BoqCostType, type BoqItem, type BoqLevel } from "../../api/project-boq";
import { fetchProjects } from "../../api/projects";
import { formatCurrencyByGeneralSettings } from "../../utils/generalSettings";

const TYPES: { value: BoqCostType; label: string }[] = [
  { value: "material", label: "Material" }, { value: "labour", label: "Labour" },
  { value: "equipment", label: "Equipment" }, { value: "other", label: "Other" },
];
const componentAmount = (item: BoqItem) => Number(item.quantity || 0) * Number(item.unitRate || 0) * (1 + Number(item.wastagePct || 0) / 100);
export const estimateUnitRate = (item: BoqItem) => item.components?.length ? item.components.reduce((sum, component) => sum + componentAmount(component), 0) : Number(item.unitRate || 0);
export const estimateItemAmount = (item: BoqItem) => Number(item.quantity || 0) * estimateUnitRate(item);
type Draft = Partial<BoqItem>;

export function BoqBomPage() {
  const { id: routeProjectId } = useParams<{ id: string }>();
  const [projectId, setProjectId] = useState(routeProjectId || "");
  const [projects, setProjects] = useState<any[]>([]);
  const [levels, setLevels] = useState<BoqLevel[]>([]);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [levelName, setLevelName] = useState("");
  const [itemDrafts, setItemDrafts] = useState<Record<string, Draft>>({});
  const [componentDrafts, setComponentDrafts] = useState<Record<string, Draft>>({});

  useEffect(() => { if (!routeProjectId) fetchProjects().then(setProjects).catch(() => setProjects([])); }, [routeProjectId]);
  useEffect(() => { if (routeProjectId) setProjectId(routeProjectId); }, [routeProjectId]);
  const load = async () => { if (!projectId) return setLevels([]); try { setLevels(await getProjectBoq(projectId)); } catch { toast.error("Could not load the project estimate."); } };
  useEffect(() => { void load(); }, [projectId]);

  const total = useMemo(() => levels.flatMap((level) => level.items).reduce((sum, item) => sum + estimateItemAmount(item), 0), [levels]);
  const byType = useMemo(() => {
    const result: Record<BoqCostType, number> = { material: 0, labour: 0, equipment: 0, other: 0 };
    levels.flatMap((level) => level.items).forEach((item) => {
      if (item.components?.length) item.components.forEach((component) => { result[component.costType || "material"] += Number(item.quantity || 0) * componentAmount(component); });
      else result[item.costType || "material"] += estimateItemAmount(item);
    }); return result;
  }, [levels]);
  const addLevel = async () => { if (!projectId || !levelName.trim()) return; await createBoqLevel({ projectId, name: levelName.trim(), sequence: levels.length }); setLevelName(""); await load(); };
  const addItem = async (levelId: string) => { const draft = itemDrafts[levelId] || {}; if (!draft.description || !draft.unit) return toast.error("Description and unit are required."); await createBoqItem(levelId, { ...draft, kind: draft.kind === "assembly" ? "assembly" : "material", costType: draft.costType || "material" }); setItemDrafts((current) => ({ ...current, [levelId]: {} })); await load(); };
  const addComponent = async (levelId: string, parent: BoqItem) => { const draft = componentDrafts[parent.id] || {}; if (!draft.description || !draft.unit) return toast.error("Component description and unit are required."); await createBoqItem(levelId, { ...draft, parentItemId: parent.id, kind: "component", costType: draft.costType || "material" }); setComponentDrafts((current) => ({ ...current, [parent.id]: {} })); await load(); };

  const inputFields = (draft: Draft, setDraft: (value: Draft) => void, component = false) => <>
    <select value={draft.costType || "material"} onChange={(e) => setDraft({ ...draft, costType: e.target.value as BoqCostType })} className="rounded border px-2 py-1.5 text-xs">{TYPES.map((type) => <option key={type.value} value={type.value}>{type.label}</option>)}</select>
    <input value={draft.description || ""} onChange={(e) => setDraft({ ...draft, description: e.target.value })} placeholder={component ? "e.g. Cement" : "e.g. 225mm blockwork"} className="rounded border px-2 py-1.5 text-xs" />
    <input value={draft.unit || ""} onChange={(e) => setDraft({ ...draft, unit: e.target.value })} placeholder="Unit" className="rounded border px-2 py-1.5 text-xs" />
    <input type="number" min="0" value={draft.quantity ?? ""} onChange={(e) => setDraft({ ...draft, quantity: Number(e.target.value) })} placeholder={component ? "Qty/unit" : "Project qty"} className="rounded border px-2 py-1.5 text-xs" />
    <input type="number" min="0" value={draft.unitRate ?? ""} onChange={(e) => setDraft({ ...draft, unitRate: Number(e.target.value) })} placeholder="Unit rate" className="rounded border px-2 py-1.5 text-xs" />
    {component && <input type="number" min="0" value={draft.wastagePct ?? ""} onChange={(e) => setDraft({ ...draft, wastagePct: Number(e.target.value) })} placeholder="Waste %" className="rounded border px-2 py-1.5 text-xs" />}
  </>;

  return <div className="space-y-5">
    <div><h1 className="text-2xl font-semibold text-gray-900">Project Cost Estimate</h1><p className="text-sm text-gray-500">Build measurable work items from their smallest material, labour and equipment inputs. Finance reads this same estimate.</p></div>
    {!routeProjectId && <select value={projectId} onChange={(e) => setProjectId(e.target.value)} className="min-w-80 rounded-lg border bg-white px-3 py-2 text-sm"><option value="">Select project…</option>{projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}</select>}
    {projectId && <><div className="grid grid-cols-5 gap-3">{[...TYPES.map((type) => ({ label: type.label, value: byType[type.value] })), { label: "Estimated Total", value: total }].map((card) => <div key={card.label} className="rounded-xl border bg-white p-4"><p className="text-xs text-gray-500">{card.label}</p><p className="mt-1 text-lg font-semibold text-gray-900">{formatCurrencyByGeneralSettings(card.value)}</p></div>)}</div>
      <div className="flex gap-2 rounded-xl border bg-white p-4"><input value={levelName} onChange={(e) => setLevelName(e.target.value)} placeholder="Estimate section e.g. Substructure" className="flex-1 rounded-lg border px-3 py-2 text-sm"/><button onClick={() => void addLevel()} className="rounded-lg bg-orange-600 px-4 py-2 text-sm text-white"><Plus className="mr-1 inline h-4 w-4"/>Add Section</button></div>
      <div className="space-y-3">{levels.map((level) => { const open = expanded.has(level.id); const draft = itemDrafts[level.id] || {}; return <div key={level.id} className="overflow-hidden rounded-xl border bg-white">
        <div className="flex items-center justify-between px-4 py-3"><button onClick={() => setExpanded((current) => { const next = new Set(current); next.has(level.id) ? next.delete(level.id) : next.add(level.id); return next; })} className="flex items-center gap-2 font-medium">{open ? <ChevronDown className="h-4 w-4"/> : <ChevronRight className="h-4 w-4"/>}{level.name}<span className="text-xs text-gray-400">{level.items.length} work items</span></button><button onClick={async () => { await deleteBoqLevel(level.id); await load(); }} className="text-gray-400 hover:text-red-600"><Trash2 className="h-4 w-4"/></button></div>
        {open && <div className="border-t p-4 space-y-4">{level.items.map((item) => { const componentDraft = componentDrafts[item.id] || {}; return <div key={item.id} className="rounded-lg border">
          <div className="grid grid-cols-[1fr_110px_120px_130px_32px] items-center gap-2 bg-gray-50 px-3 py-2 text-sm"><div><p className="font-medium">{item.description}</p><p className="text-xs capitalize text-gray-500">{item.components?.length ? `${item.components.length} rate components` : item.costType}</p></div><span>{item.quantity} {item.unit}</span><span>{formatCurrencyByGeneralSettings(estimateUnitRate(item))}/{item.unit}</span><span>{formatCurrencyByGeneralSettings(estimateItemAmount(item))}</span><button onClick={async () => { await deleteBoqItem(item.id); await load(); }} className="text-gray-400 hover:text-red-600"><Trash2 className="h-4 w-4"/></button></div>
          {!!item.components?.length && <div className="divide-y">{item.components.map((component) => <div key={component.id} className="grid grid-cols-[90px_1fr_90px_100px_90px_120px_32px] items-center gap-2 px-3 py-2 text-xs"><span className="capitalize">{component.costType}</span><span>{component.description}</span><span>{component.quantity} {component.unit}</span><span>{formatCurrencyByGeneralSettings(component.unitRate)}</span><span>{component.wastagePct || 0}% waste</span><span>{formatCurrencyByGeneralSettings(componentAmount(component))}</span><button onClick={async () => { await deleteBoqItem(component.id); await load(); }} className="text-gray-400 hover:text-red-600"><Trash2 className="h-3.5 w-3.5"/></button></div>)}</div>}
          {item.kind === "assembly" && <div className="grid grid-cols-[90px_1fr_75px_90px_90px_80px_70px] gap-2 border-t bg-orange-50/40 p-3">{inputFields(componentDraft, (value) => setComponentDrafts((current) => ({ ...current, [item.id]: value })), true)}<button onClick={() => void addComponent(level.id, item)} className="rounded bg-orange-600 text-xs text-white">Add input</button></div>}
        </div>})}<div className="grid grid-cols-[90px_90px_1fr_75px_90px_90px_70px] gap-2 border-t pt-4"><select value={draft.kind || "assembly"} onChange={(e) => setItemDrafts((current) => ({ ...current, [level.id]: { ...draft, kind: e.target.value as any } }))} className="rounded border px-2 py-1.5 text-xs"><option value="assembly">Build-up</option><option value="material">Direct</option></select>{inputFields(draft, (value) => setItemDrafts((current) => ({ ...current, [level.id]: value })))}<button onClick={() => void addItem(level.id)} className="rounded bg-indigo-600 text-xs text-white">Add item</button></div></div>}
      </div>})}</div></>}
  </div>;
}
