import { useState, useEffect } from "react";
import { getClusters, type Cluster } from "../../api/clusters";
import { safePercent } from "../../utils/number";
import { toast } from "sonner";
import { useNavigate } from "react-router";
import {
  Plus,
  Search,
  MapPin,
  Calendar,
  ChevronDown,
  Trash2,
  Filter,
  FolderKanban,
  CheckCircle,
  Clock,
  XCircle,
  ArrowUpDown,
  Share2,
} from "lucide-react";
import {
  fmtCurrency,
  fmtDate,
  ragColor,
  ragLabel,
  ragBg,
  ragText,
} from "./mockData";
import type { Project, ContractType } from "./types";
import { useResources } from "../../contexts/ResourceContext";
import { fetchConstructionProjects, createConstructionProject, shareProjectWithCompany } from "../../api/projects";
import { listCompanyDirectory, type CompanyDirectoryEntry } from "../../api/companies";
import { getProjectSetup } from "../../api/project-setup";
import { fetchEmployees } from "../../api/employees";
import { setProjectsCache, upsertProjectCache } from "./projectStore";
import { createStakeholder, inviteStakeholderPartner } from "../../api/stakeholders";

type ProjectStatus = Project["status"];

const statusConfig: Record<
  ProjectStatus,
  { label: string; icon: React.ReactNode; color: string; bg: string }
> = {
  Active: {
    label: "Active",
    icon: <CheckCircle className="w-3 h-3" />,
    color: "text-green-700",
    bg: "bg-green-100",
  },
  "On Hold": {
    label: "On Hold",
    icon: <Clock className="w-3 h-3" />,
    color: "text-amber-700",
    bg: "bg-amber-100",
  },
  Completed: {
    label: "Completed",
    icon: <CheckCircle className="w-3 h-3" />,
    color: "text-gray-700",
    bg: "bg-gray-100",
  },
  Cancelled: {
    label: "Cancelled",
    icon: <XCircle className="w-3 h-3" />,
    color: "text-red-700",
    bg: "bg-red-100",
  },
};

function StatusBadge({ status }: { status: ProjectStatus }) {
  const c = statusConfig[status] ?? statusConfig["On Hold"];
  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium ${c.bg} ${c.color}`}
    >
      {c.icon}
      {c.label}
    </span>
  );
}

const DEFAULT_FORM = {
  name: "",
  client: "",
  location: "",
  siteAddress: "",
  projectManager: "",
  contractType: "Lump Sum" as ContractType,
  plannedStartDate: "",
  plannedEndDate: "",
  description: "",
  clusterId: "",
};

const PARTNER_CATEGORIES = [
  "Architecture",
  "Mechanical & Electrical",
  "Construction",
  "Plumbing",
  "Structural",
  "Quantity Surveying",
];

export function ProjectsListPage() {
  const navigate = useNavigate();
  const { contractors } = useResources();
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<ProjectStatus | "All">(
    "All",
  );
  const [clusterFilter, setClusterFilter] = useState<string>("All");
  const [accessFilter, setAccessFilter] = useState<"Owned" | "SharedWithUs" | "SharedByUs">("Owned");
  // The create form offered three hardcoded sample names, so a project could
  // not be assigned to a real cluster.
  const [clusterCatalogue, setClusterCatalogue] = useState<Cluster[]>([]);
  const [showFilters, setShowFilters] = useState(false);
  const [sortField, setSortField] = useState<keyof Project | null>(null);
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [showCreate, setShowCreate] = useState(false);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState(DEFAULT_FORM);
  const [projectList, setProjectList] = useState<Project[]>([]);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [staffList, setStaffList] = useState<string[]>([]);
  const [projectPartners, setProjectPartners] = useState<
    { category: string; contractorId: string; task: string }[]
  >([]);
  const [shareProject, setShareProject] = useState<Project | null>(null);
  const [companyDirectory, setCompanyDirectory] = useState<CompanyDirectoryEntry[]>([]);
  const [shareCompanyId, setShareCompanyId] = useState("");
  const [shareTasks, setShareTasks] = useState<{ id: string; name: string }[]>([]);
  const [shareTaskIds, setShareTaskIds] = useState<string[]>([]);
  const [sharing, setSharing] = useState(false);

  async function openCompanyShare(project: Project) {
    setShareProject(project);
    setShareCompanyId("");
    setShareTaskIds([]);
    try {
      const [companies, setup] = await Promise.all([
        listCompanyDirectory(),
        getProjectSetup(project.id),
      ]);
      setCompanyDirectory(companies);
      const tasks = Array.isArray((setup?.schedule as any)?.tasks)
        ? (setup!.schedule as any).tasks
        : [];
      setShareTasks(tasks.filter((task: any) => task?.id && task?.name).map((task: any) => ({ id: String(task.id), name: String(task.name) })));
    } catch (err) {
      toast.error((err as Error)?.message || "Could not load company sharing options.");
    }
  }

  async function submitCompanyShare() {
    if (!shareProject || !shareCompanyId || shareTaskIds.length === 0) return;
    setSharing(true);
    try {
      await shareProjectWithCompany(shareProject.id, { receivingCompanyId: shareCompanyId, taskIds: shareTaskIds });
      const company = companyDirectory.find((row) => row.id === shareCompanyId);
      setProjectList((rows) => rows.map((project) => project.id === shareProject.id ? {
        ...project,
        isSharedByUs: true,
        sharedWithCompanies: company
          ? [...(project.sharedWithCompanies ?? []).filter((row) => row.id !== company.id), company]
          : project.sharedWithCompanies,
      } : project));
      toast.success(`Project tasks shared with ${company?.name ?? "the selected company"}.`);
      setShareProject(null);
    } catch (err) {
      toast.error((err as Error)?.message || "Could not share the project.");
    } finally {
      setSharing(false);
    }
  }

  // Load employees for the Project Manager dropdown.
  useEffect(() => {
    getClusters()
      .then(setClusterCatalogue)
      .catch(() => setClusterCatalogue([]));
  }, []);

  useEffect(() => {
    let active = true;
    fetchEmployees({ status: "active" })
      .then((employees) => {
        if (!active) return;
        setStaffList(
          employees
            .map((e) => `${e.firstName ?? ""} ${e.lastName ?? ""}`.trim())
            .filter(Boolean),
        );
      })
      .catch(() => {
        /* leave dropdown empty on failure */
      });
    return () => {
      active = false;
    };
  }, []);

  // Load projects from the backend. Shows a clean empty state until the user
  // creates projects.
  useEffect(() => {
    let active = true;
    fetchConstructionProjects()
      .then((apiProjects) => {
        if (!active) return;
        setProjectList(apiProjects as Project[]);
        setProjectsCache(apiProjects as Project[]);
      })
      .catch(() => {
        /* leave the list empty on failure */
      });
    return () => {
      active = false;
    };
  }, []);

  const clusters = Array.from(new Set(projectList.map((p) => p.clusterId)));

  function handleDelete(id: string) {
    setProjectList((prev) => prev.filter((p) => p.id !== id));
    setDeleteConfirmId(null);
  }

  function toggleSort(field: keyof Project) {
    if (sortField === field) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSortField(field);
      setSortDir("asc");
    }
  }

  let displayed = projectList.filter((p) => {
    const q = search.toLowerCase();
    if (
      q &&
      !p.name.toLowerCase().includes(q) &&
      !p.client.toLowerCase().includes(q) &&
      !p.location.toLowerCase().includes(q)
    )
      return false;
    if (statusFilter !== "All" && p.status !== statusFilter) return false;
    if (clusterFilter !== "All" && p.clusterId !== clusterFilter) return false;
    if (accessFilter === "Owned" && p.accessType !== "Owned") return false;
    if (accessFilter === "SharedWithUs" && p.accessType !== "SharedWithUs" && p.accessType !== "Shared") return false;
    if (accessFilter === "SharedByUs" && !p.isSharedByUs) return false;
    return true;
  });

  if (sortField) {
    displayed = [...displayed].sort((a, b) => {
      const va = a[sortField];
      const vb = b[sortField];
      if (typeof va === "number" && typeof vb === "number")
        return sortDir === "asc" ? va - vb : vb - va;
      return sortDir === "asc"
        ? String(va).localeCompare(String(vb))
        : String(vb).localeCompare(String(va));
    });
  }

  const counts: Record<string, number> = { All: projectList.length };
  projectList.forEach((p) => {
    counts[p.status] = (counts[p.status] ?? 0) + 1;
  });

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-gray-900">All Projects</h1>
          <p className="text-sm text-gray-500 mt-0.5">
            {projectList.length} projects total
          </p>
        </div>
        <button
          onClick={() => setShowCreate(true)}
          className="flex items-center gap-2 px-4 py-2 rounded-md text-sm font-medium transition-colors"
          style={{ backgroundColor: "#E8973A", color: "white" }}
        >
          <Plus className="w-4 h-4" />
          New Project
        </button>
      </div>

      <div className="flex gap-1 border-b border-gray-200">
        {(["All", "Active", "On Hold", "Completed", "Cancelled"] as const).map(
          (s) => (
            <button
              key={s}
              onClick={() => setStatusFilter(s)}
              className={`px-3 py-2 text-sm font-medium border-b-2 -mb-px transition-colors ${statusFilter === s
                  ? "border-amber-600 text-amber-700"
                  : "border-transparent text-gray-500 hover:text-gray-700"
                }`}
            >
              {s}{" "}
              {counts[s] !== undefined && (
                <span className="ml-1 text-xs font-normal text-gray-400">
                  ({counts[s]})
                </span>
              )}
            </button>
          ),
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {([
          { key: "Owned", label: "Owned Projects", description: "Projects created and controlled by your company", color: "amber" },
          { key: "SharedWithUs", label: "Shared with Us", description: "Task-scoped projects received from other companies", color: "blue" },
          { key: "SharedByUs", label: "Shared by Us", description: "Owned projects with work shared externally", color: "orange" },
        ] as const).map((tab) => {
          const count = projectList.filter((project) =>
            tab.key === "Owned"
              ? project.accessType === "Owned"
              : tab.key === "SharedWithUs"
                ? project.accessType === "SharedWithUs" || project.accessType === "Shared"
                : project.isSharedByUs,
          ).length;
          const active = accessFilter === tab.key;
          return (
            <button
              key={tab.key}
              onClick={() => setAccessFilter(tab.key)}
              className={`rounded-xl border p-4 text-left transition-colors ${active ? "border-amber-400 bg-amber-50 ring-1 ring-amber-200" : "border-gray-200 bg-white hover:border-gray-300"}`}
            >
              <div className="flex items-center justify-between gap-3">
                <span className="font-semibold text-gray-900">{tab.label}</span>
                <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${tab.color === "blue" ? "bg-blue-100 text-blue-700" : tab.color === "orange" ? "bg-orange-100 text-orange-700" : "bg-amber-100 text-amber-800"}`}>{count}</span>
              </div>
              <p className="mt-1 text-xs text-gray-500">{tab.description}</p>
            </button>
          );
        })}
      </div>

      <div className="flex items-center gap-3">
        <div className="relative flex-1 max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
          <input
            type="text"
            placeholder="Search by name, client, location…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-9 pr-4 py-2 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-amber-500 focus:border-transparent"
          />
        </div>
        <button
          onClick={() => setShowFilters((f) => !f)}
          className={`flex items-center gap-1.5 px-3 py-2 border rounded-md text-sm transition-colors ${showFilters
              ? "border-amber-400 bg-amber-50 text-amber-700"
              : "border-gray-300 text-gray-700 hover:bg-gray-50"
            }`}
        >
          <Filter className="w-4 h-4" />
          Filters
          <ChevronDown
            className={`w-3.5 h-3.5 transition-transform ${showFilters ? "rotate-180" : ""}`}
          />
        </button>
        <span className="text-sm text-gray-400">
          {displayed.length} result{displayed.length !== 1 ? "s" : ""}
        </span>
      </div>

      {showFilters && (
        <div className="bg-white border border-gray-200 rounded-lg p-4 flex gap-4 flex-wrap">
          <div>
            <label className="block text-xs font-medium text-gray-500 mb-1">
              Cluster
            </label>
            <select
              value={clusterFilter}
              onChange={(e) => setClusterFilter(e.target.value)}
              className="border border-gray-300 rounded-md text-sm px-2 py-1.5 focus:outline-none focus:ring-2 focus:ring-amber-500"
            >
              <option value="All">All Clusters</option>
              {clusters.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <button
            onClick={() => {
              setClusterFilter("All");
              setSearch("");
              setStatusFilter("All");
              setAccessFilter("Owned");
            }}
            className="self-end text-xs font-medium hover:underline"
            style={{ color: "#E8973A" }}
          >
            Clear all
          </button>
        </div>
      )}

      <div className="bg-white rounded-lg border border-gray-200 overflow-x-auto">
        <table className="min-w-[720px] w-full text-sm">
          <thead className="bg-gray-50 border-b border-gray-200">
            <tr>
              {[
                { key: "name", label: "Project" },
                { key: "status", label: "Status" },
                { key: "ragStatus", label: "RAG" },
                { key: "budget", label: "Budget" },
                { key: "spent", label: "Spent" },
                { key: "projectManager", label: "Manager" },
                { key: "plannedEndDate", label: "Due Date" },
              ].map((col) => (
                <th
                  key={col.key}
                  onClick={() => toggleSort(col.key as keyof Project)}
                  className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wide cursor-pointer hover:text-gray-700 select-none"
                >
                  <span className="flex items-center gap-1">
                    {col.label}
                    <ArrowUpDown className="w-3 h-3 opacity-40" />
                  </span>
                </th>
              ))}
              <th className="px-4 py-3 w-10" />
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {displayed.map((p) => {
              const pct = Math.min(safePercent(p.spent, p.budget), 100);
              return (
                <tr
                  key={p.id}
                  onClick={() =>
                    navigate(`/apps/construction/projects/${p.id}/overview`)
                  }
                  className="hover:bg-gray-50 cursor-pointer group"
                >
                  <td className="px-4 py-3">
                    <div>
                      <p className="font-medium text-gray-900 group-hover:text-amber-700 transition-colors">
                        {p.name}
                      </p>
                      {p.accessType && (
                        <span className={`inline-flex mt-1 px-2 py-0.5 rounded-full text-[11px] font-medium ${p.accessType === "Owned" ? "bg-amber-100 text-amber-800" : "bg-blue-100 text-blue-700"}`}>
                          {p.accessType === "Owned" ? "Owned" : "Shared with Us"}
                        </span>
                      )}
                      {p.isSharedByUs && (
                        <span className="ml-1 inline-flex mt-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-orange-100 text-orange-700">
                          Shared by Us
                        </span>
                      )}
                      {p.accessType !== "Owned" && p.ownerCompany?.name && (
                        <p className="mt-1 text-[11px] text-gray-500">Owner: {p.ownerCompany.name}</p>
                      )}
                      {p.isSharedByUs && (p.sharedWithCompanies?.length ?? 0) > 0 && (
                        <p className="mt-1 text-[11px] text-gray-500">Shared with {p.sharedWithCompanies!.map((company) => company.name).join(", ")}</p>
                      )}
                      <div className="flex items-center gap-1 text-xs text-gray-400 mt-0.5">
                        <MapPin className="w-3 h-3" />
                        {p.location}
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge status={p.status} />
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-xs font-medium ${ragBg(p.ragStatus)} ${ragText(p.ragStatus)}`}
                    >
                      <span
                        className={`w-2 h-2 rounded-full ${ragColor(p.ragStatus)}`}
                      />
                      {ragLabel(p.ragStatus)}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <p className="text-sm font-medium text-gray-900">
                      {fmtCurrency(p.budget)}
                    </p>
                  </td>
                  <td className="px-4 py-3">
                    <div>
                      <p className="text-sm text-gray-700">
                        {fmtCurrency(p.spent)}
                      </p>
                      <div className="w-20 bg-gray-200 rounded-full h-1 mt-1">
                        <div
                          className={`h-1 rounded-full ${pct >= 100 ? "bg-green-500" : "bg-amber-500"}`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      <div
                        className="w-7 h-7 rounded-full flex items-center justify-center text-white text-xs font-medium flex-shrink-0"
                        style={{ backgroundColor: "#E8973A" }}
                      >
                        {p.projectManager
                          .split(" ")
                          .map((n) => n[0])
                          .join("")
                          .slice(0, 2)}
                      </div>
                      <span className="text-sm text-gray-700 truncate">
                        {p.projectManager}
                      </span>
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-1 text-sm text-gray-600">
                      <Calendar className="w-3.5 h-3.5 text-gray-400" />
                      {fmtDate(p.plannedEndDate)}
                    </div>
                  </td>
                  <td
                    className="px-4 py-3"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="relative">
                      {p.accessType === "Owned" && (
                        <button
                          onClick={() => void openCompanyShare(p)}
                          className="mr-1 p-1 rounded hover:bg-orange-50 text-gray-400 hover:text-orange-600"
                          title="Share project tasks with another company"
                        >
                          <Share2 className="w-4 h-4" />
                        </button>
                      )}
                      <button
                        disabled={p.accessType === "Shared" || p.accessType === "SharedWithUs"}
                        onClick={() => setDeleteConfirmId(p.id)}
                        className="p-1 rounded hover:bg-gray-200 text-gray-400 hover:text-red-500 disabled:hidden"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {displayed.length === 0 && (
          <div className="py-16 text-center">
            <FolderKanban className="w-10 h-10 text-gray-300 mx-auto mb-3" />
            <p className="text-sm font-medium text-gray-500">
              No projects found
            </p>
            <p className="text-xs text-gray-400 mt-1">
              Try adjusting your filters
            </p>
          </div>
        )}
      </div>

      {deleteConfirmId &&
        (() => {
          const proj = projectList.find((p) => p.id === deleteConfirmId);
          return proj ? (
            <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
              <div className="bg-white rounded-xl shadow-2xl max-w-sm w-full p-6">
                <div className="flex items-start gap-3 mb-4">
                  <div className="flex-shrink-0 w-10 h-10 rounded-full bg-red-100 flex items-center justify-center">
                    <Trash2 className="w-5 h-5 text-red-600" />
                  </div>
                  <div>
                    <h3 className="text-base font-semibold text-gray-900">
                      Delete Project
                    </h3>
                    <p className="text-sm text-gray-500 mt-1">
                      Delete{" "}
                      <span className="font-medium text-gray-700">
                        "{proj.name}"
                      </span>
                      ? This cannot be undone.
                    </p>
                  </div>
                </div>
                <div className="flex justify-end gap-3">
                  <button
                    onClick={() => setDeleteConfirmId(null)}
                    className="px-4 py-2 border border-gray-300 rounded-md text-sm text-gray-700 hover:bg-gray-50"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={() => handleDelete(deleteConfirmId)}
                    className="px-4 py-2 bg-red-600 text-white rounded-md text-sm font-medium hover:bg-red-700"
                  >
                    Delete
                  </button>
                </div>
              </div>
            </div>
          ) : null;
        })()}

      {shareProject && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-lg rounded-xl bg-white shadow-2xl">
            <div className="flex items-start justify-between border-b border-gray-100 p-5">
              <div>
                <h2 className="text-lg font-semibold text-gray-900">Share Project Tasks</h2>
                <p className="mt-1 text-sm text-gray-500">{shareProject.name} remains owned by your company. The receiving company sees only the selected tasks.</p>
              </div>
              <button onClick={() => setShareProject(null)} className="text-xl text-gray-400 hover:text-gray-600">&times;</button>
            </div>
            <div className="space-y-5 p-5">
              <div>
                <label className="mb-1 block text-sm font-medium text-gray-700">Receiving company</label>
                <select value={shareCompanyId} onChange={(event) => setShareCompanyId(event.target.value)} className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm">
                  <option value="">Select company</option>
                  {companyDirectory.map((company) => <option key={company.id} value={company.id}>{company.name} ({company.companyCode})</option>)}
                </select>
                {companyDirectory.length === 0 && <p className="mt-1 text-xs text-amber-600">No other active company has been registered by the BuildOS platform administrator.</p>}
              </div>
              <div>
                <label className="mb-2 block text-sm font-medium text-gray-700">Tasks to share</label>
                <div className="max-h-60 space-y-2 overflow-y-auto rounded-lg border border-gray-200 p-3">
                  {shareTasks.map((task) => (
                    <label key={task.id} className="flex cursor-pointer items-center gap-3 rounded-md p-2 hover:bg-gray-50">
                      <input type="checkbox" checked={shareTaskIds.includes(task.id)} onChange={(event) => setShareTaskIds((ids) => event.target.checked ? [...ids, task.id] : ids.filter((id) => id !== task.id))} />
                      <span className="text-sm text-gray-700">{task.name}</span>
                    </label>
                  ))}
                  {shareTasks.length === 0 && <p className="py-4 text-center text-sm text-gray-400">Create and save tasks in Schedule Builder before sharing this project.</p>}
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-3 border-t border-gray-100 p-5">
              <button onClick={() => setShareProject(null)} className="rounded-md border border-gray-300 px-4 py-2 text-sm text-gray-700">Cancel</button>
              <button onClick={() => void submitCompanyShare()} disabled={sharing || !shareCompanyId || shareTaskIds.length === 0} className="rounded-md bg-orange-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">{sharing ? "Sharing..." : "Share Selected Tasks"}</button>
            </div>
          </div>
        </div>
      )}

      {showCreate && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between p-6 border-b border-gray-100">
              <div>
                <h2 className="text-xl font-semibold text-gray-900">
                  Create New Project
                </h2>
                <p className="text-sm text-gray-500 mt-0.5">
                  Set up a new construction project
                </p>
              </div>
              <button
                onClick={() => setShowCreate(false)}
                className="text-gray-400 hover:text-gray-600 text-xl leading-none"
              >
                &times;
              </button>
            </div>
            <form
              className="p-6 space-y-5"
              onSubmit={async (e) => {
                e.preventDefault();
                if (creating) return;
                setCreating(true);
                try {
                  const created = (await createConstructionProject({
                    name: form.name,
                    client: form.client,
                    siteAddress: form.siteAddress,
                    location: form.location,
                    projectManager: form.projectManager,
                    contractType: form.contractType,
                    plannedStartDate: form.plannedStartDate,
                    plannedEndDate: form.plannedEndDate,
                    description: form.description,
                    clusterId: form.clusterId,
                    status: "Active",
                    budget: 0,
                  })) as Project;
                  const partnerResults = await Promise.allSettled(
                    projectPartners
                      .filter((partner) => partner.contractorId)
                      .map(async (partner) => {
                        const contractor = contractors.find((row) => row.id === partner.contractorId);
                        if (!contractor) return;
                        const stakeholder = await createStakeholder({
                          projectId: created.id,
                          name: contractor.name,
                          organization: contractor.name,
                          role: partner.category,
                          email: contractor.email,
                          phone: contractor.mobile,
                          influenceLevel: "High",
                          impactLevel: "High",
                          notes: partner.task,
                          isPartner: true,
                          partnerCategory: partner.category,
                          partnerTask: partner.task,
                        });
                        if (contractor.email) await inviteStakeholderPartner(stakeholder.id);
                      }),
                  );
                  setProjectList((prev) => [...prev, created]);
                  upsertProjectCache(created);
                  toast.success(`Project "${created.name}" created.`);
                  const failedPartners = partnerResults.filter((result) => result.status === "rejected").length;
                  if (failedPartners) {
                    toast.warning(`${failedPartners} partner assignment${failedPartners === 1 ? "" : "s"} could not be completed. Add them from Project Stakeholders.`);
                  }
                  setShowCreate(false);
                  setForm(DEFAULT_FORM);
                  setProjectPartners([]);
                } catch (err) {
                  toast.error(
                    (err as Error)?.message ||
                    "Failed to create project. Please try again.",
                  );
                } finally {
                  setCreating(false);
                }
              }}
            >
              <div className="grid grid-cols-2 gap-4">
                <div className="col-span-2">
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Project Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={form.name}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, name: e.target.value }))
                    }
                    className="w-full border border-gray-300 rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-amber-500"
                    placeholder="e.g. Harbour View Tower"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Client *
                  </label>
                  <input
                    type="text"
                    required
                    value={form.client}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, client: e.target.value }))
                    }
                    className="w-full border border-gray-300 rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-amber-500"
                    placeholder="Client name"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Contract Type
                  </label>
                  <select
                    value={form.contractType}
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        contractType: e.target.value as ContractType,
                      }))
                    }
                    className="w-full border border-gray-300 rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-amber-500"
                  >
                    {(
                      [
                        "Lump Sum",
                        "Remeasurable",
                        "Cost Plus",
                      ] as ContractType[]
                    ).map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Location *
                  </label>
                  <input
                    type="text"
                    required
                    value={form.location}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, location: e.target.value }))
                    }
                    className="w-full border border-gray-300 rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-amber-500"
                    placeholder="e.g. Lekki, Lagos"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Cluster
                  </label>
                  <select
                    value={form.clusterId}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, clusterId: e.target.value }))
                    }
                    className="w-full border border-gray-300 rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-amber-500"
                  >
                    <option value="">Select cluster</option>
                    {clusterCatalogue.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="col-span-2">
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Site Address
                  </label>
                  <input
                    type="text"
                    value={form.siteAddress}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, siteAddress: e.target.value }))
                    }
                    className="w-full border border-gray-300 rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-amber-500"
                    placeholder="Full address"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Project Manager *
                  </label>
                  <select
                    required
                    value={form.projectManager}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, projectManager: e.target.value }))
                    }
                    className="w-full border border-gray-300 rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-amber-500"
                  >
                    <option value="">Select PM</option>
                    <optgroup label="Employees">
                      {staffList.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </optgroup>
                    {contractors.length > 0 && (
                      <optgroup label="Contractors">
                        {contractors.map((c) => (
                          <option key={c.id} value={c.name}>
                            {c.name}
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Planned Start Date *
                  </label>
                  <input
                    type="date"
                    required
                    value={form.plannedStartDate}
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        plannedStartDate: e.target.value,
                      }))
                    }
                    className="w-full border border-gray-300 rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Planned End Date *
                  </label>
                  <input
                    type="date"
                    required
                    value={form.plannedEndDate}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, plannedEndDate: e.target.value }))
                    }
                    className="w-full border border-gray-300 rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Description
                </label>
                <textarea
                  value={form.description}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, description: e.target.value }))
                  }
                  rows={3}
                  className="w-full border border-gray-300 rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-amber-500"
                  placeholder="Project description"
                />
              </div>
              <div className="rounded-xl border border-gray-200 bg-gray-50/60 p-4">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-gray-900">Project Partners</h3>
                    <p className="mt-0.5 text-xs text-gray-500">Assign delivery partners by discipline. Partners with an email receive onboarding invitations after creation.</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setProjectPartners((rows) => [...rows, { category: PARTNER_CATEGORIES[0], contractorId: "", task: "" }])}
                    className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-white px-3 py-1.5 text-xs font-medium text-amber-800 hover:bg-amber-50"
                  >
                    <Plus className="h-3.5 w-3.5" /> Add Partner
                  </button>
                </div>
                {projectPartners.length > 0 && (
                  <div className="mt-3 space-y-2">
                    {projectPartners.map((partner, index) => (
                      <div key={`${index}-${partner.category}`} className="grid grid-cols-[160px_1fr_1fr_32px] items-center gap-2 rounded-lg border border-gray-200 bg-white p-2">
                        <select value={partner.category} onChange={(event) => setProjectPartners((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, category: event.target.value } : row))} className="rounded-md border border-gray-300 px-2 py-2 text-xs">
                          {PARTNER_CATEGORIES.map((category) => <option key={category}>{category}</option>)}
                        </select>
                        <select value={partner.contractorId} onChange={(event) => setProjectPartners((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, contractorId: event.target.value } : row))} className="rounded-md border border-gray-300 px-2 py-2 text-xs">
                          <option value="">Select partner…</option>
                          {contractors.map((contractor) => <option key={contractor.id} value={contractor.id}>{contractor.name}{contractor.email ? "" : " (no email)"}</option>)}
                        </select>
                        <input value={partner.task} onChange={(event) => setProjectPartners((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, task: event.target.value } : row))} placeholder="Assigned task" className="rounded-md border border-gray-300 px-2 py-2 text-xs" />
                        <button type="button" onClick={() => setProjectPartners((rows) => rows.filter((_, rowIndex) => rowIndex !== index))} className="rounded-md p-1.5 text-gray-400 hover:bg-red-50 hover:text-red-600" title="Remove partner"><Trash2 className="h-4 w-4" /></button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  className="px-4 py-2 border border-gray-300 rounded-md text-sm text-gray-700 hover:bg-gray-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="px-4 py-2 text-white rounded-md text-sm font-medium hover:opacity-90 disabled:opacity-60"
                  style={{ backgroundColor: "#E8973A" }}
                >
                  {creating ? "Creating…" : "Create Project"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
