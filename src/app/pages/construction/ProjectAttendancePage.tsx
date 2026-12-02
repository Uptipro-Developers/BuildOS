import { useEffect, useMemo, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { fetchProjects } from "../../api/projects";
import { fetchEmployees } from "../../api/employees";
import { listConstructionTasks } from "../../api/construction-tasks";
import { listProjectContractors } from "../../api/vendors";
import { uploadProjectAttendance } from "../../api/hr-extras";
import { getProjectSetup } from "../../api/project-setup";

type PersonType = "employee" | "contractor";
type Row = { personType: PersonType; employeeId: string; contractorId: string; taskId: string; date: string; clockIn: string; clockOut: string; status: string; notes: string };
const blankRow = (): Row => ({ personType: "contractor", employeeId: "", contractorId: "", taskId: "", date: new Date().toISOString().slice(0, 10), clockIn: "", clockOut: "", status: "present", notes: "" });

export function ProjectAttendancePage() {
  const [projects, setProjects] = useState<{ id: string; name: string }[]>([]);
  const [employees, setEmployees] = useState<{ id: string; name: string }[]>([]);
  const [contractors, setContractors] = useState<any[]>([]);
  const [tasks, setTasks] = useState<any[]>([]);
  const [projectId, setProjectId] = useState("");
  const [rows, setRows] = useState<Row[]>([blankRow()]);
  const [errors, setErrors] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    Promise.all([fetchProjects(), fetchEmployees({ status: "active" }), listProjectContractors()])
      .then(([projectRows, employeeRows, contractorRows]) => {
        setProjects(projectRows.map((project) => ({ id: project.id, name: project.name })));
        setEmployees(employeeRows.map((employee: any) => ({ id: employee.id, name: `${employee.firstName} ${employee.lastName}`.trim() })));
        setContractors(contractorRows);
      }).catch(() => toast.error("Could not load attendance setup."));
  }, []);

  useEffect(() => {
    if (!projectId) { setTasks([]); return; }
    Promise.all([listConstructionTasks(projectId).catch(() => []), getProjectSetup(projectId).catch(() => null)])
      .then(([persisted, setup]) => {
        const setupTasks = Array.isArray(setup?.schedule?.tasks) ? setup!.schedule.tasks : [];
        const byId = new Map([...setupTasks, ...persisted].map((task: any) => [task.id, task]));
        setTasks([...byId.values()]);
      }).catch(() => { setTasks([]); toast.error("Could not load the project's tasks."); });
  }, [projectId]);

  const eligibleIds = useMemo(() => new Set(tasks.flatMap((task) => [task.vendorId, ...(task.subVendorIds || [])]).filter(Boolean)), [tasks]);
  const eligibleContractors = contractors.filter((contractor) => eligibleIds.has(contractor.id));
  const tasksFor = (contractorId: string) => tasks.filter((task) => task.vendorId === contractorId || (task.subVendorIds || []).includes(contractorId));
  const update = (index: number, patch: Partial<Row>) => setRows((current) => current.map((row, rowIndex) => rowIndex === index ? { ...row, ...patch } : row));

  async function submit() {
    if (!projectId) { toast.error("Select a project."); return; }
    setSaving(true);
    try {
      const result = await uploadProjectAttendance({ projectId, rows });
      setErrors(result.errors.map((error) => `Row ${error.row}: ${error.message}`));
      toast.success(`${result.imported} attendance record(s) sent to HR${result.errors.length ? `; ${result.errors.length} failed` : ""}.`);
    } catch (error) { toast.error(error instanceof Error ? error.message : "Attendance upload failed."); }
    finally { setSaving(false); }
  }

  return <div className="space-y-5">
    <div><h1 className="text-2xl font-semibold text-gray-900">Project Attendance</h1><p className="text-sm text-gray-500">Record employee or contractor attendance against a project and the contractor's specific assigned task.</p></div>
    <div className="rounded-xl border bg-white p-4"><label className="mb-1 block text-xs font-medium text-gray-600">Project</label><select value={projectId} onChange={(event) => { setProjectId(event.target.value); setRows([blankRow()]); }} className="w-full max-w-md rounded-lg border px-3 py-2 text-sm"><option value="">Select project…</option>{projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}</select>{projectId && tasks.length === 0 && <p className="mt-2 text-xs text-amber-700">This project has no assigned tasks yet.</p>}</div>
    <div className="overflow-x-auto rounded-xl border bg-white"><table className="min-w-[1180px] w-full text-sm"><thead className="bg-gray-50 text-left text-xs text-gray-500"><tr>{["Person Type", "Person", "Assigned Task", "Date", "Clock In", "Clock Out", "Status", "Notes", ""].map((heading) => <th key={heading} className="px-3 py-3 font-medium">{heading}</th>)}</tr></thead><tbody className="divide-y">{rows.map((row, index) => <tr key={index}>
      <td className="p-2"><select value={row.personType} onChange={(event) => update(index, { personType: event.target.value as PersonType, employeeId: "", contractorId: "", taskId: "" })} className="rounded border px-2 py-2"><option value="contractor">Contractor</option><option value="employee">Employee</option></select></td>
      <td className="p-2">{row.personType === "contractor" ? <select value={row.contractorId} onChange={(event) => update(index, { contractorId: event.target.value, taskId: "" })} className="w-full min-w-48 rounded border px-2 py-2"><option value="">Contractor…</option>{eligibleContractors.map((contractor) => <option key={contractor.id} value={contractor.id}>{contractor.name}</option>)}</select> : <select value={row.employeeId} onChange={(event) => update(index, { employeeId: event.target.value })} className="w-full min-w-48 rounded border px-2 py-2"><option value="">Employee…</option>{employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.name}</option>)}</select>}</td>
      <td className="p-2">{row.personType === "contractor" ? <select value={row.taskId} onChange={(event) => update(index, { taskId: event.target.value })} disabled={!row.contractorId} className="w-full min-w-56 rounded border px-2 py-2 disabled:bg-gray-50"><option value="">Assigned task…</option>{tasksFor(row.contractorId).map((task) => <option key={task.id} value={task.id}>{task.name}</option>)}</select> : <span className="text-xs text-gray-400">Not required</span>}</td>
      <td className="p-2"><input type="date" value={row.date} onChange={(event) => update(index, { date: event.target.value })} className="rounded border px-2 py-2" /></td><td className="p-2"><input type="time" value={row.clockIn} onChange={(event) => update(index, { clockIn: event.target.value })} className="rounded border px-2 py-2" /></td><td className="p-2"><input type="time" value={row.clockOut} onChange={(event) => update(index, { clockOut: event.target.value })} className="rounded border px-2 py-2" /></td>
      <td className="p-2"><select value={row.status} onChange={(event) => update(index, { status: event.target.value })} className="rounded border px-2 py-2"><option value="present">Present</option><option value="late">Late</option><option value="absent">Absent</option><option value="half_day">Half Day</option><option value="leave">On Leave</option></select></td><td className="p-2"><input value={row.notes} onChange={(event) => update(index, { notes: event.target.value })} className="w-full rounded border px-2 py-2" /></td><td className="p-2"><button onClick={() => setRows((current) => current.filter((_, rowIndex) => rowIndex !== index))} className="text-gray-400 hover:text-red-600"><Trash2 className="h-4 w-4" /></button></td>
    </tr>)}</tbody></table><div className="flex items-center justify-between border-t p-3"><button onClick={() => setRows((current) => [...current, blankRow()])} className="flex items-center gap-1 text-sm text-indigo-600"><Plus className="h-4 w-4" />Add Row</button><button onClick={() => void submit()} disabled={saving || rows.length === 0 || !projectId} className="rounded-lg bg-amber-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">{saving ? "Sending…" : "Send to HR"}</button></div></div>
    {errors.length > 0 && <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">{errors.map((error) => <p key={error}>{error}</p>)}</div>}
  </div>;
}
