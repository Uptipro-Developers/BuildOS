import { useEffect, useMemo, useState } from "react";
import { useParams } from "react-router";
import { MessageSquare, Plus } from "lucide-react";
import { toast } from "sonner";
import { createCommunication, listCommunications } from "../../api/communications";
import type { CommunicationLogEntry } from "./types";
import { getAuthUserName } from "../../utils/useAuthUser";

const PREFIX = "[Trustee] ";
export function TrusteeCommunicationPage() {
  const { id: projectId } = useParams<{ id: string }>();
  const [entries, setEntries] = useState<CommunicationLogEntry[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ to: "", subject: "", summary: "", channel: "email" });
  const load = () => projectId ? listCommunications(projectId).then(setEntries).catch(() => setEntries([])) : Promise.resolve();
  useEffect(() => { void load(); }, [projectId]);
  const trusteeEntries = useMemo(() => entries.filter((entry) => entry.subject.startsWith(PREFIX)).sort((a, b) => b.createdAt.localeCompare(a.createdAt)), [entries]);
  const submit = async () => { if (!projectId || !form.to.trim() || !form.subject.trim() || !form.summary.trim()) return toast.error("Trustee, subject and message are required."); await createCommunication({ projectId, date: new Date().toISOString().slice(0, 10), from: getAuthUserName() || "Current User", to: form.to.trim(), channel: form.channel as any, subject: `${PREFIX}${form.subject.trim()}`, summary: form.summary.trim(), status: "sent", createdBy: getAuthUserName() || "Current User" }); setForm({ to: "", subject: "", summary: "", channel: "email" }); setShowForm(false); await load(); toast.success("Trustee communication recorded."); };
  return <div className="space-y-5"><div className="flex items-center justify-between"><div><h1 className="text-2xl font-semibold">Trustee Communication</h1><p className="text-sm text-gray-500">Project funding and oversight communication history for trustee integration.</p></div><button onClick={() => setShowForm(true)} className="flex items-center gap-2 rounded-lg bg-orange-600 px-4 py-2 text-sm font-medium text-white"><Plus className="h-4 w-4"/>New Communication</button></div>
    {showForm && <div className="rounded-xl border bg-white p-5 space-y-3"><div className="grid grid-cols-3 gap-3"><input value={form.to} onChange={(e) => setForm({ ...form, to: e.target.value })} placeholder="Trustee / recipient" className="rounded-lg border px-3 py-2 text-sm"/><input value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} placeholder="Subject" className="rounded-lg border px-3 py-2 text-sm"/><select value={form.channel} onChange={(e) => setForm({ ...form, channel: e.target.value })} className="rounded-lg border px-3 py-2 text-sm"><option value="email">Email</option><option value="meeting">Meeting</option><option value="letter">Letter</option><option value="phone">Phone</option></select></div><textarea value={form.summary} onChange={(e) => setForm({ ...form, summary: e.target.value })} placeholder="Funding request, decision or project update" className="min-h-28 w-full rounded-lg border px-3 py-2 text-sm"/><div className="flex justify-end gap-2"><button onClick={() => setShowForm(false)} className="rounded-lg border px-4 py-2 text-sm">Cancel</button><button onClick={() => void submit()} className="rounded-lg bg-orange-600 px-4 py-2 text-sm text-white">Save Communication</button></div></div>}
    <div className="space-y-3">{trusteeEntries.map((entry) => <div key={entry.id} className="rounded-xl border bg-white p-4"><div className="flex items-start justify-between"><div><p className="font-medium">{entry.subject.slice(PREFIX.length)}</p><p className="text-xs text-gray-500">{entry.from} → {entry.to} · {entry.channel}</p></div><span className="text-xs text-gray-400">{entry.date}</span></div><p className="mt-3 text-sm text-gray-700">{entry.summary}</p></div>)}{trusteeEntries.length === 0 && <div className="rounded-xl border border-dashed bg-white p-10 text-center"><MessageSquare className="mx-auto h-8 w-8 text-gray-300"/><p className="mt-2 text-sm text-gray-400">No trustee communication has been recorded.</p></div>}</div>
  </div>;
}
