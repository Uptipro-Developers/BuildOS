import { useState, useEffect } from "react";
import { useNavigate } from "react-router";
import { getPurchaseRequests } from "../../api/procurement-requests";
import { editPendingMaterialRequest, getMaterialRequests } from "../../api/materials";
import { fetchExpenses } from "../../api/expenses";
import { fetchLeaveRequests } from "../../api/leave-requests";
import { getIssues } from "../../api/hr-extras";
import { useAuthUser } from "../../utils/useAuthUser";
import {
  Clock,
  CheckCircle,
  XCircle,
  Search,
  ChevronDown,
  ChevronUp,
  Plus,
  Package,
  DollarSign,
  Calendar,
  MessageSquare,
  AlertTriangle,
  FileText,
  Download,
  Edit2,
  Eye,
} from "lucide-react";
import { exportCSV } from "../../utils/exportCSV";
import {
  ApprovalPipeline,
  type PipelineStep,
} from "../../components/ApprovalPipeline";
import { baseMaterialRequestRef } from "../../utils/materialRequestRef";
import { toast } from "sonner";

type ReqStatus = "pending" | "approved" | "rejected";
type ReqType =
  | "Material Request"
  | "Expense Request"
  | "Leave Request"
  | "Issue Report"
  | "Change Request";

// ─── Pipeline templates ───────────────────────────────────────────────────────

const PIPELINE_TEMPLATES: Record<
  ReqType,
  Array<{ label: string; actor: string }>
> = {
  "Material Request": [
    { label: "Submitted", actor: "Requestor" },
    { label: "Line Manager", actor: "Line Manager" },
    { label: "Procurement", actor: "Procurement Officer" },
    { label: "Approved", actor: "Department Head" },
  ],
  "Expense Request": [
    { label: "Submitted", actor: "Requestor" },
    { label: "Line Manager", actor: "Line Manager" },
    { label: "Finance Check", actor: "Finance Officer" },
    { label: "Approved", actor: "Finance Manager" },
  ],
  "Leave Request": [
    { label: "Submitted", actor: "Employee" },
    { label: "Line Manager", actor: "Line Manager" },
    { label: "HR Review", actor: "HR Manager" },
    { label: "Approved", actor: "HR Dept" },
  ],
  "Issue Report": [
    { label: "Reported", actor: "Reporter" },
    { label: "HR Received", actor: "HR Dept" },
    { label: "Investigating", actor: "HR Manager" },
    { label: "Resolved", actor: "HR / Mgmt" },
  ],
  "Change Request": [
    { label: "Submitted", actor: "Employee" },
    { label: "HR Review", actor: "HR Dept" },
    { label: "Sys Update", actor: "IT / Admin" },
    { label: "Confirmed", actor: "HR Manager" },
  ],
};

function computePipeline(req: Request): PipelineStep[] {
  const template =
    PIPELINE_TEMPLATES[req.type] ?? PIPELINE_TEMPLATES["Material Request"];
  const history = req.approvalHistory;
  const isApproved = req.status === "approved";
  return template.map((step, i): PipelineStep => {
    const h = history[i];
    if (h) {
      const s: PipelineStep["status"] =
        h.action === "Rejected" ? "rejected" : "completed";
      return {
        label: step.label,
        actor: h.actor !== "System" ? h.actor : step.actor,
        status: s,
        date: h.date.split(" ")[0],
        note: h.note,
      };
    }
    if (isApproved)
      return { label: step.label, actor: step.actor, status: "completed" };
    if (req.status === "rejected")
      return { label: step.label, actor: step.actor, status: "pending" };
    if (i === history.length)
      return { label: step.label, actor: step.actor, status: "active" };
    return { label: step.label, actor: step.actor, status: "pending" };
  });
}

interface RequestItem {
  id?: string;
  name: string;
  qty?: string;
  quantity?: number;
  unit?: string;
  amount?: string;
  imageUrl?: string | null;
}
interface ApprovalHistoryEntry {
  actor: string;
  role: string;
  action: string;
  date: string;
  sortAt: string;
  note?: string;
}

interface Request {
  id: string;
  type: ReqType;
  title: string;
  project: string;
  date: string;
  status: ReqStatus;
  items: RequestItem[];
  comments?: string;
  approvalHistory: ApprovalHistoryEntry[];
  receiptRef?: string;
  procurementRef?: string;
  procurementStatus?: string;
  neededBy?: string;
}

function toReqStatus(status: string | undefined): ReqStatus {
  const raw = (status ?? "").trim().toLowerCase();
  // "resolved"/"closed" cover logged issues, which reach a settled state rather
  // than being approved.
  if (
    ["approved", "approve", "completed", "done", "paid", "resolved", "closed", "fulfilled_via_storefront", "fulfilled_via_stock_and_procurement"]
      .includes(raw)
  ) {
    return "approved";
  }
  if (
    ["rejected", "reject", "declined", "cancelled", "canceled"].includes(raw)
  ) {
    return "rejected";
  }
  return "pending";
}

function todayInputValue() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

// ─── Config ───────────────────────────────────────────────────────────────────

const statusConfig: Record<
  ReqStatus,
  { icon: React.ReactNode; badge: string; label: string }
> = {
  pending: {
    icon: <Clock className="w-4 h-4 text-amber-500" />,
    badge: "bg-amber-100 text-amber-700",
    label: "Pending",
  },
  approved: {
    icon: <CheckCircle className="w-4 h-4 text-green-500" />,
    badge: "bg-green-100 text-green-700",
    label: "Approved",
  },
  rejected: {
    icon: <XCircle className="w-4 h-4 text-red-500" />,
    badge: "bg-red-100 text-red-700",
    label: "Rejected",
  },
};

const typeConfig: Record<ReqType, { icon: React.ReactNode; badge: string }> = {
  "Material Request": {
    icon: <Package className="w-3.5 h-3.5" />,
    badge: "bg-blue-50 text-blue-700",
  },
  "Expense Request": {
    icon: <DollarSign className="w-3.5 h-3.5" />,
    badge: "bg-purple-50 text-purple-700",
  },
  "Leave Request": {
    icon: <Calendar className="w-3.5 h-3.5" />,
    badge: "bg-teal-50 text-teal-700",
  },
  "Issue Report": {
    icon: <AlertTriangle className="w-3.5 h-3.5" />,
    badge: "bg-orange-50 text-orange-700",
  },
  "Change Request": {
    icon: <Edit2 className="w-3.5 h-3.5" />,
    badge: "bg-violet-50 text-violet-700",
  },
};

// ─── Main ──────────────────────────────────────────────────────────────────────

export function MyRequestsPage() {
  const navigate = useNavigate();
  const authUser = useAuthUser();
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<ReqStatus | "all">("all");
  const [typeFilter, setTypeFilter] = useState<ReqType | "all">("all");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [myRequests, setMyRequests] = useState<Request[]>([]);
  const [imagePreview, setImagePreview] = useState<{ src: string; name: string } | null>(null);
  const [editingRequest, setEditingRequest] = useState<Request | null>(null);
  const [editItems, setEditItems] = useState<RequestItem[]>([]);
  const [editComments, setEditComments] = useState("");
  const [editNeededBy, setEditNeededBy] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);

  useEffect(() => {
    Promise.allSettled([
      getPurchaseRequests(),
      getMaterialRequests(),
      fetchExpenses(),
      fetchLeaveRequests(),
      getIssues(),
    ])
      .then((results) => {
        const purchaseRequests =
          results[0].status === "fulfilled" && Array.isArray(results[0].value)
            ? results[0].value
            : [];
        const materialRequests =
          results[1].status === "fulfilled" && Array.isArray(results[1].value)
            ? results[1].value
            : [];
        const expenses =
          results[2].status === "fulfilled" && Array.isArray(results[2].value)
            ? results[2].value
            : [];
        const leaves =
          results[3].status === "fulfilled" && Array.isArray(results[3].value)
            ? results[3].value
            : [];
        const issues =
          results[4].status === "fulfilled" && Array.isArray(results[4].value)
            ? results[4].value
            : [];

        const byKey = `${(authUser.name || authUser.email || "").trim().toLowerCase()}`;

        /**
         * My Requests shows only what this user raised. Previously an
         * unidentifiable user fell through to seeing EVERY request in the system,
         * so this deliberately fails closed instead.
         */
        const raisedByMe = (...candidates: unknown[]) => {
          if (!byKey) return false;
          return candidates.some(
            (c) => String(c ?? "").trim().toLowerCase() === byKey,
          );
        };

        const materialGroups = new Map<string, typeof materialRequests>();
        materialRequests
          .filter((mr) => raisedByMe(mr.requestedBy))
          .forEach((mr) => {
            const base = baseMaterialRequestRef(mr.reference || mr.id);
            materialGroups.set(base, [...(materialGroups.get(base) ?? []), mr]);
          });
        // A Procurement Purchase Request generated from an ESS Material Request
        // is the downstream state of that same request, not a second request.
        // Keep it available for progress information, but do not render its
        // copied items again (the PR does not carry the original item images).
        const procurementByMaterialRef = new Map(
          purchaseRequests
            .filter((pr: any) => pr.mrRef && materialGroups.has(baseMaterialRequestRef(pr.mrRef)))
            .map((pr: any) => [baseMaterialRequestRef(pr.mrRef), pr] as const),
        );
        const mappedPurchase: Request[] = purchaseRequests
          .filter((pr: any) => raisedByMe(pr.requestedBy, pr.createdBy))
          .filter((pr: any) => !pr.mrRef || !materialGroups.has(baseMaterialRequestRef(pr.mrRef)))
          .map((pr) => ({
            id: pr.prRef || pr.id,
            type: "Material Request",
            title: pr.title || "Purchase request",
            project: pr.projectName || "—",
            date: pr.createdAt?.slice(0, 10) || "",
            sortAt: pr.createdAt || "",
            status: toReqStatus(pr.status),
            items: (pr.items || []).map((i: any) => ({
              name: i.name || i.description || String(i),
              qty: i.quantity != null ? String(i.quantity) : undefined,
            })),
            comments: pr.notes || "",
            approvalHistory: [],
          }));
        const mappedMaterial: Request[] = Array.from(materialGroups.entries())
          .map(([base, rows]) => {
            const mr = rows[0];
            const procurement = procurementByMaterialRef.get(base);
            return {
            id: base,
            type: "Material Request",
            title: rows.length === 1 ? (mr.materialName || "Material request") : `${rows.length} materials requested`,
            project: mr.projectName || "—",
            date: mr.requestDate?.slice(0, 10) || "",
            sortAt: mr.requestDate || "",
            status: toReqStatus(mr.status),
            items: rows.map((item) => ({
                id: item.id,
                name: item.materialName || "Material",
                quantity: Number(item.qty),
                unit: item.unit,
                qty:
                  item.qty != null
                    ? `${item.qty} ${item.unit || ""}`.trim()
                    : undefined,
                imageUrl: item.imageUrl,
              })),
            comments: mr.purpose || mr.notes || "",
            approvalHistory: [],
            receiptRef: [mr.stockTransferRef, ...(mr.stockTransferRefs ?? [])].filter(Boolean)[0],
            procurementRef: procurement?.prRef,
            procurementStatus: procurement?.status,
            neededBy: mr.neededBy,
          }});

        const mappedExpenses: Request[] = expenses
          .filter((exp: any) => raisedByMe(exp.createdBy))
          .map((exp: any) => ({
            id: exp.id,
            type: "Expense Request",
            title: exp.description || "Expense request",
            project: exp.project || "—",
            date: exp.date || "",
            sortAt: exp.createdAt || exp.date || "",
            status: toReqStatus(exp.status),
            items: [
              {
                name: exp.category || "Expense",
                amount: exp.amount != null ? String(exp.amount) : undefined,
              },
            ],
            comments: exp.description || "",
            approvalHistory: [],
          }));

        const mappedLeaves: Request[] = leaves
          .filter((lv: any) => {
            if (!byKey) return false;
            // Leave rows carry the employee's display name, which may include a
            // middle name, so this stays a containment check.
            const employeeName = typeof lv.employee === "string"
              ? lv.employee
              : `${lv.employee?.firstName ?? ""} ${lv.employee?.lastName ?? ""}`;
            return employeeName.trim().toLowerCase().includes(byKey);
          })
          .map((lv: any) => ({
            id: lv.refId || lv.id,
            type: "Leave Request",
            title: lv.leaveType || "Leave request",
            project: lv.department || "HR",
            date: lv.submittedAt || lv.startDate || "",
            sortAt: lv.submittedAt || lv.createdAt || lv.startDate || "",
            status: toReqStatus(lv.status),
            items: [
              {
                name: `${lv.startDate || ""} - ${lv.endDate || ""}`.trim(),
                qty: lv.days != null ? `${lv.days} day(s)` : undefined,
              },
              ...(lv.handoverEmployeeName ? [{ name: `Handover to: ${lv.handoverEmployeeName}` }] : []),
            ],
            comments: lv.notes || "",
            approvalHistory: [],
          }));

        // Issues logged from ESS are requests too — the type filter already
        // offered "Issue Report" but nothing ever loaded them.
        const mappedIssues: Request[] = issues
          .filter((iss: any) => raisedByMe(iss.reportedBy))
          .map((iss: any) => ({
            id: iss.id,
            // Change requests are stored as issues with this category, so the
            // card reflects what the user actually raised.
            type: (String(iss.category ?? "").trim().toLowerCase() === "change request"
              ? "Change Request"
              : "Issue Report") as ReqType,
            title: iss.title || "Issue report",
            project: iss.projectName || "—",
            date: (iss.reportedAt || iss.createdAt || "").slice(0, 10),
            sortAt: iss.reportedAt || iss.createdAt || "",
            status: toReqStatus(iss.status),
            items: [{ name: iss.category || "Issue" }],
            comments: iss.description || "",
            approvalHistory: [],
          }));

        const merged = [
          ...mappedMaterial,
          ...mappedPurchase,
          ...mappedExpenses,
          ...mappedLeaves,
          ...mappedIssues,
        ].sort((a, b) => new Date(b.sortAt).getTime() - new Date(a.sortAt).getTime());

        setMyRequests(merged);
      })
      .catch(() => {
        setMyRequests([]);
      });
  }, [authUser.email, authUser.name]);

  const filtered = myRequests.filter((r) => {
    const matchSearch =
      !search ||
      r.title.toLowerCase().includes(search.toLowerCase()) ||
      r.id.toLowerCase().includes(search.toLowerCase());
    const matchStatus = statusFilter === "all" || r.status === statusFilter;
    const matchType = typeFilter === "all" || r.type === typeFilter;
    return matchSearch && matchStatus && matchType;
  });

  const counts = {
    all: myRequests.length,
    pending: myRequests.filter((r) => r.status === "pending").length,
    approved: myRequests.filter((r) => r.status === "approved").length,
    rejected: myRequests.filter((r) => r.status === "rejected").length,
  };

  function openEdit(request: Request) {
    setEditingRequest(request);
    setEditItems(request.items.map((item) => ({ ...item })));
    setEditComments(request.comments || "");
    setEditNeededBy(request.neededBy?.slice(0, 10) || todayInputValue());
  }

  function replaceEditImage(index: number, file?: File) {
    if (!file) return;
    if (!/^image\/(jpeg|png|webp)$/i.test(file.type)) {
      toast.error("Choose a JPG, PNG or WebP image.");
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      toast.error("Material image must be 2 MB or smaller.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setEditItems((items) => items.map((item, itemIndex) => itemIndex === index
      ? { ...item, imageUrl: String(reader.result ?? "") }
      : item));
    reader.onerror = () => toast.error("Could not read the selected image.");
    reader.readAsDataURL(file);
  }

  async function saveEdit() {
    if (!editingRequest) return;
    if (editNeededBy < todayInputValue()) {
      toast.error("Due date cannot be in the past.");
      return;
    }
    if (editItems.some((item) => !item.id || !item.unit || !Number.isFinite(Number(item.quantity)) || Number(item.quantity) <= 0)) {
      toast.error("Every material requires a unit and quantity greater than zero.");
      return;
    }
    setSavingEdit(true);
    try {
      await editPendingMaterialRequest(editItems[0].id!, {
        items: editItems.map((item) => ({ id: item.id!, qty: Number(item.quantity), unit: item.unit!, imageUrl: item.imageUrl })),
        purpose: editComments,
        neededBy: new Date(editNeededBy).toISOString(),
      });
      const updatedItems = editItems.map((item) => ({
        ...item,
        qty: `${Number(item.quantity)} ${item.unit}`,
      }));
      setMyRequests((requests) => requests.map((request) => request.id === editingRequest.id
        ? { ...request, items: updatedItems, comments: editComments, neededBy: new Date(editNeededBy).toISOString() }
        : request));
      setEditingRequest(null);
      toast.success("Material request updated.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not update the request.");
    } finally {
      setSavingEdit(false);
    }
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-gray-900">My Requests</h1>
          <p className="text-sm text-gray-500 mt-0.5">
            Track your requests and see live approval progress
          </p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => {
              const headers = [
                "Request ID",
                "Type",
                "Title",
                "Project",
                "Date",
                "Status",
                "Items",
              ];
              const rows = filtered.map((r) => [
                r.id,
                r.type,
                r.title,
                r.project,
                r.date,
                statusConfig[r.status].label,
                r.items
                  .map(
                    (i) =>
                      `${i.name}${i.qty ? ` (${i.qty})` : i.amount ? ` (${i.amount})` : ""}`,
                  )
                  .join("; "),
              ]);
              exportCSV("my-requests", headers, rows);
            }}
            className="flex items-center gap-1.5 px-3 py-1.5 border border-gray-300 rounded-md text-sm text-gray-700 hover:bg-gray-50"
          >
            <Download className="w-3.5 h-3.5" /> Export
          </button>
          <button
            onClick={() => navigate("/apps/ess/submit")}
            className="flex items-center gap-2 bg-teal-600 text-white px-4 py-2 rounded-md text-sm font-medium hover:bg-teal-700"
          >
            <Plus className="w-4 h-4" /> New Request
          </button>
        </div>
      </div>

      {/* Status tabs */}
      <div className="flex gap-1 border-b border-gray-200">
        {(["all", "pending", "approved", "rejected"] as const).map((s) => (
          <button
            key={s}
            onClick={() => setStatusFilter(s)}
            className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px capitalize transition-colors ${statusFilter === s ? "border-teal-600 text-teal-700" : "border-transparent text-gray-500 hover:text-gray-700"}`}
          >
            {s}{" "}
            <span className="ml-1 text-xs text-gray-400">
              ({counts[s as keyof typeof counts]})
            </span>
          </button>
        ))}
      </div>

      {/* Filters */}
      <div className="flex items-center gap-3">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search requests…"
            className="pl-9 pr-4 py-2 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-teal-500 w-56"
          />
        </div>
        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value as ReqType | "all")}
          className="border border-gray-300 rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
        >
          <option value="all">All Types</option>
          <option value="Material Request">Material Request</option>
          <option value="Expense Request">Expense Request</option>
          <option value="Leave Request">Leave Request</option>
          <option value="Issue Report">Issue Report</option>
          <option value="Change Request">Change Request</option>
        </select>
      </div>

      {/* Request cards */}
      <div className="space-y-3">
        {filtered.map((r) => {
          const pipeline = computePipeline(r);
          const activeStep = pipeline.find((s) => s.status === "active");
          const pendingLeft = pipeline.filter(
            (s) => s.status === "pending",
          ).length;
          const sc = statusConfig[r.status];
          const tc = typeConfig[r.type];
          const isExpanded = expandedId === r.id;

          return (
            <div
              key={r.id}
              className="bg-white rounded-xl border border-gray-200 overflow-hidden"
            >
              {/* Card header */}
              <div
                className="flex items-center gap-4 px-5 py-4 cursor-pointer hover:bg-gray-50 transition-colors"
                onClick={() => setExpandedId(isExpanded ? null : r.id)}
              >
                <div className="flex-shrink-0">{sc.icon}</div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 mb-0.5">
                    <span className="text-xs text-gray-400 font-mono">
                      {r.id}
                    </span>
                    <span
                      className={`flex items-center gap-1 text-xs px-1.5 py-0.5 rounded font-medium ${tc.badge}`}
                    >
                      {tc.icon}
                      {r.type}
                    </span>
                  </div>
                  <p className="text-sm font-semibold text-gray-900 truncate">
                    {r.title}
                  </p>
                  <div className="flex items-center gap-3 text-xs text-gray-400 mt-0.5 flex-wrap">
                    <span>{r.project}</span>
                    <span className="flex items-center gap-0.5">
                      <Calendar className="w-3 h-3" />
                      {r.date}
                    </span>
                    {activeStep && (
                      <span className="flex items-center gap-1 text-amber-600 font-medium">
                        <Clock className="w-3 h-3" />
                        Awaiting {activeStep.actor}
                        {pendingLeft > 0 && (
                          <span className="text-gray-400 font-normal">
                            {" "}
                            · {pendingLeft + 1} steps left
                          </span>
                        )}
                      </span>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-3 flex-shrink-0">
                  <span
                    className={`text-xs px-2.5 py-1 rounded-full font-medium ${sc.badge}`}
                  >
                    {sc.label}
                  </span>
                  {isExpanded ? (
                    <ChevronUp className="w-4 h-4 text-gray-400" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-gray-400" />
                  )}
                </div>
              </div>

              {/* Expanded detail */}
              {isExpanded && (
                <div className="border-t border-gray-100 px-5 py-4 space-y-5 bg-gray-50/50">
                  {r.type === "Material Request" && r.status === "pending" && r.items.every((item) => item.id) && (
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => openEdit(r)}
                        className="flex items-center gap-2 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
                      >
                        <Edit2 className="h-4 w-4" /> Edit request
                      </button>
                    </div>
                  )}
                  {/* Approval Pipeline */}
                  <div>
                    <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-3">
                      Approval Flow
                    </p>
                    <ApprovalPipeline steps={pipeline} />
                  </div>

                  {/* Re-submit banner for rejected */}
                  {r.status === "rejected" && (
                    <div className="flex items-start gap-2 bg-red-50 border border-red-200 rounded-lg px-3 py-2.5">
                      <AlertTriangle className="w-4 h-4 text-red-500 mt-0.5 flex-shrink-0" />
                      <p className="text-sm text-red-700">
                        This request was rejected. Review the feedback above and
                        <button
                          onClick={() => navigate("/apps/ess/submit")}
                          className="underline font-medium ml-1"
                        >
                          re-submit a new request
                        </button>
                        .
                      </p>
                    </div>
                  )}

                  {/* Items */}
                  <div>
                    <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-2">
                      Items / Details
                    </p>
                    <div className="space-y-1.5">
                      {r.items.map((item, i) => (
                        <div
                          key={i}
                          className="flex items-center justify-between bg-white border border-gray-200 rounded-lg px-4 py-2.5"
                        >
                          <div className="flex items-center gap-2">
                            {item.imageUrl ? (
                              <button
                                type="button"
                                onClick={() => setImagePreview({ src: item.imageUrl!, name: item.name })}
                                className="group relative rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-500"
                                title="View attachment"
                              >
                                <img src={item.imageUrl} alt={item.name} className="w-10 h-10 rounded-lg object-cover border border-gray-200" />
                                <span className="absolute inset-0 hidden items-center justify-center rounded-lg bg-black/40 text-white group-hover:flex"><Eye className="h-4 w-4" /></span>
                              </button>
                            ) : tc.icon}
                            <span className="text-sm text-gray-800">
                              {item.name}
                            </span>
                          </div>
                          {(item.qty || item.amount) && (
                            <span className="text-sm font-medium text-gray-700">
                              {item.qty ?? item.amount}
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Comments */}
                  {r.comments && (
                    <div>
                      <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-2">
                        Comments
                      </p>
                      <div className="flex items-start gap-2 bg-white border border-gray-200 rounded-lg px-4 py-3">
                        <MessageSquare className="w-3.5 h-3.5 text-gray-400 mt-0.5 flex-shrink-0" />
                        <p className="text-sm text-gray-700">{r.comments}</p>
                      </div>
                    </div>
                  )}
                  {r.procurementRef && (
                    <div>
                      <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-2">
                        Procurement progress
                      </p>
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm">
                        <span className="font-mono font-medium text-blue-900">{r.procurementRef}</span>
                        <span className="rounded-full bg-white px-2.5 py-1 text-xs font-medium capitalize text-blue-700">
                          {(r.procurementStatus || "pending").replace(/_/g, " ")}
                        </span>
                      </div>
                    </div>
                  )}
                  {r.type === "Material Request" && r.status === "approved" && r.receiptRef && (
                    <div className="rounded-xl border border-green-200 bg-green-50 p-4">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div><p className="text-xs font-semibold uppercase tracking-wide text-green-700">Stock Receipt Note</p><p className="mt-1 font-mono text-sm font-semibold text-green-950">{r.receiptRef}</p><p className="mt-1 text-xs text-green-800">The materials below were received for this ESS request.</p></div>
                        <button onClick={(event) => { event.stopPropagation(); window.print(); }} className="flex items-center gap-2 rounded-xl border border-green-300 bg-white px-3 py-2 text-sm font-medium text-green-800 hover:bg-green-100"><Download className="h-4 w-4" /> Print Receipt</button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}

        {filtered.length === 0 && (
          <div className="py-16 text-center bg-white rounded-xl border border-gray-200">
            <FileText className="w-10 h-10 text-gray-300 mx-auto mb-3" />
            <p className="text-sm font-medium text-gray-500">
              No requests found
            </p>
            <button
              onClick={() => navigate("/apps/ess/submit")}
              className="mt-3 text-teal-600 text-sm font-medium hover:text-teal-700"
            >
              Submit a new request →
            </button>
          </div>
        )}
      </div>

      {imagePreview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onClick={() => setImagePreview(null)}>
          <div className="relative max-h-[90vh] max-w-5xl" onClick={(event) => event.stopPropagation()}>
            <button type="button" onClick={() => setImagePreview(null)} className="absolute -right-3 -top-3 rounded-full bg-white p-1 text-gray-700 shadow"><XCircle className="h-6 w-6" /></button>
            <img src={imagePreview.src} alt={imagePreview.name} className="max-h-[85vh] max-w-full rounded-xl bg-white object-contain shadow-2xl" />
            <p className="mt-2 text-center text-sm font-medium text-white">{imagePreview.name}</p>
          </div>
        </div>
      )}

      {editingRequest && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-gray-100 px-6 py-5">
              <div><h2 className="text-lg font-semibold text-gray-900">Edit Material Request</h2><p className="mt-1 font-mono text-xs text-gray-500">{editingRequest.id}</p></div>
              <button type="button" onClick={() => setEditingRequest(null)} className="text-gray-400 hover:text-gray-600"><XCircle className="h-5 w-5" /></button>
            </div>
            <div className="flex-1 space-y-4 overflow-y-auto p-6">
              <p className="text-sm text-gray-600">Pending requests can be corrected before approval. Material names cannot be changed; create a new request if the wrong material was selected.</p>
              {editItems.map((item, index) => (
                <div key={item.id || index} className="rounded-xl border border-gray-200 p-4">
                  <div className="flex items-center gap-3">
                    {item.imageUrl ? <img src={item.imageUrl} alt={item.name} className="h-12 w-12 rounded-lg border object-cover" /> : <Package className="h-8 w-8 text-gray-300" />}
                    <div className="flex-1"><p className="text-sm font-semibold text-gray-900">{item.name}</p><p className="text-xs text-gray-500">Material {index + 1}</p></div>
                    <label className="cursor-pointer rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50">{item.imageUrl ? "Replace image" : "Add image"}<input type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(event) => { replaceEditImage(index, event.target.files?.[0]); event.currentTarget.value = ""; }} /></label>
                  </div>
                  <div className="mt-4 grid grid-cols-2 gap-3">
                    <div><label className="mb-1 block text-xs font-medium text-gray-600">Quantity</label><input type="number" min="1" value={item.quantity ?? ""} onChange={(event) => setEditItems((items) => items.map((row, rowIndex) => rowIndex === index ? { ...row, quantity: Number(event.target.value) } : row))} className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm" /></div>
                    <div><label className="mb-1 block text-xs font-medium text-gray-600">Unit</label><input value={item.unit || ""} onChange={(event) => setEditItems((items) => items.map((row, rowIndex) => rowIndex === index ? { ...row, unit: event.target.value } : row))} className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm" /></div>
                  </div>
                </div>
              ))}
              <div><label className="mb-1 block text-sm font-medium text-gray-700">Due date</label><input type="date" min={todayInputValue()} value={editNeededBy} onChange={(event) => setEditNeededBy(event.target.value)} className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm" /></div>
              <div><label className="mb-1 block text-sm font-medium text-gray-700">Comments</label><textarea rows={3} value={editComments} onChange={(event) => setEditComments(event.target.value)} className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm" /></div>
            </div>
            <div className="flex justify-end gap-3 border-t border-gray-100 px-6 py-4"><button type="button" onClick={() => setEditingRequest(null)} className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700">Cancel</button><button type="button" disabled={savingEdit} onClick={() => void saveEdit()} className="rounded-lg bg-teal-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">{savingEdit ? "Saving…" : "Save changes"}</button></div>
          </div>
        </div>
      )}
    </div>
  );
}
