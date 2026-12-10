import { useState, useRef, useEffect } from "react";
import { useNavigate } from "react-router";
import { toast } from "sonner";
import {
  formatCurrencyByGeneralSettings,
  formatDateByGeneralSettings,
  getCurrencySymbol,
} from "../../utils/generalSettings";
import {
  CheckCircle,
  AlertTriangle,
  Send,
  ChevronDown,
  ArrowLeft,
  Upload,
  FileText,
  X,
  Search,
  Package,
  DollarSign,
  Calendar,
  Wrench,
  Edit2,
  Plus,
  Trash2,
} from "lucide-react";
import { searchMaterials, getStores, Material as MaterialSearchHit, type Store } from "../../api/materials";
import { getUnits } from "../../api/admin-extras";
import { IssueForm } from "../../components/IssueForm";
import { ChangeRequestForm } from "../../components/ChangeRequestForm";
import { AttachmentsSection } from "../../components/AttachmentsSection";
import { ApprovalPipeline } from "../../components/ApprovalPipeline";
import { ConfirmationModal } from "../../components/ConfirmationModal";
import {
  getPipelineForRequest,
  type PipelineStep,
} from "../../store/workflowConfig";
import { getProcessWorkflows, type ProcessWorkflow } from "../../api/admin-extras";
import { allocateNumber } from "../../api/numbering";
import { useHRConfig } from "../../store/hrConfig";
import { createExpense } from "../../api/expenses";
import { createLeaveRequest, getLeaveBalance, type LeaveBalance } from "../../api/leave-requests";
import { fetchEmployees } from "../../api/employees";
import { createMaterialRequest, createMaterialRequestBatch } from "../../api/materials";
import { fetchProjects } from "../../api/projects";
import { useAuthUser } from "../../utils/useAuthUser";
import { logActivity } from "../../utils/activityLog";

// Shared material catalogue with stock status — mirrors Storefront inventory
type StockLevel = "in_stock" | "low_stock" | "out_of_stock";

/** Today's calendar date in the user's local timezone for HTML date inputs. */
function todayInputValue(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

/** Stock level derived from the material's own quantities, not a fixed label. */
function stockLevelOf(m: { availableQty?: number; reorderLevel?: number }): StockLevel {
  const available = Number(m.availableQty ?? 0);
  if (available <= 0) return "out_of_stock";
  return available <= Number(m.reorderLevel ?? 0) ? "low_stock" : "in_stock";
}

/** Stock level for a catalogue Material hit, using its own reorder level. */
function stockLevelOfType(hit: MaterialSearchHit): StockLevel {
  return stockLevelOf({
    availableQty: hit.availableQty,
    reorderLevel: hit.reorderLevel,
  });
}

function MaterialCombobox({
  value,
  onChange,
  onStockChange,
  onUnitChange,
  error,
}: {
  value: string;
  onChange: (v: string) => void;
  onStockChange: (s: StockLevel | null) => void;
  /** Adopts the material type's stocking unit, so the requester never guesses. */
  onUnitChange?: (unit: string) => void;
  error?: string;
}) {
  const [query, setQuery] = useState(value);
  const [open, setOpen] = useState(false);
  const [results, setResults] = useState<MaterialSearchHit[]>([]);
  const [searching, setSearching] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onClickOutside(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node))
        setOpen(false);
    }
    document.addEventListener("mousedown", onClickOutside);
    return () => document.removeEventListener("mousedown", onClickOutside);
  }, []);

  // Searches the Material catalogue as the requester types — mirrors the
  // Material Request and Project Setup pickers.
  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setResults([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    const handle = setTimeout(() => {
      searchMaterials(q)
        .then(setResults)
        .catch(() => setResults([]))
        .finally(() => setSearching(false));
    }, 250);
    return () => clearTimeout(handle);
  }, [query]);

  function select(hit: MaterialSearchHit) {
    setQuery(hit.name);
    onChange(hit.name);
    onStockChange(stockLevelOfType(hit));
    if (hit.unit) onUnitChange?.(hit.unit);
    setOpen(false);
  }

  function clearField() {
    setQuery("");
    onChange("");
    onStockChange(null);
  }

  return (
    <div ref={ref} className="relative">
      <div
        className={`flex items-center border rounded-md px-3 py-2.5 gap-2 focus-within:ring-2 focus-within:ring-teal-500 ${error ? "border-red-400" : "border-gray-300"}`}
      >
        <Search className="w-4 h-4 text-gray-400 flex-shrink-0" />
        <input
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            onChange(e.target.value);
            onStockChange(null);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          placeholder="Search inventory…"
          className="flex-1 text-sm outline-none bg-transparent"
        />
        {query && (
          <button
            type="button"
            onClick={clearField}
            className="text-gray-400 hover:text-gray-600"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
      {open && (
        <div className="absolute z-50 top-full mt-1 w-full bg-white border border-gray-200 rounded-xl shadow-lg overflow-hidden">
          <div className="max-h-52 overflow-y-auto">
            {searching ? (
              <div className="px-4 py-3 text-sm text-gray-400">Searching…</div>
            ) : results.length > 0 ? (
              results.map((hit) => {
                return (
                  <button
                    key={hit.id}
                    type="button"
                    onMouseDown={() => select(hit)}
                    className={`w-full text-left px-4 py-2.5 text-sm hover:bg-teal-50 transition-colors ${value === hit.name ? "bg-teal-50 text-teal-700 font-medium" : "text-gray-700"}`}
                  >
                    <span>
                      {hit.name}
                      <span className="block text-xs text-gray-400 font-normal">
                        {hit.category}
                      </span>
                    </span>
                  </button>
                );
              })
            ) : query.trim() ? (
              <div className="px-4 py-3 text-sm text-gray-500">
                No materials found for "{query}"
              </div>
            ) : (
              <div className="px-4 py-3 text-sm text-gray-400">
                Start typing to search the material catalogue…
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

type Tab = "material" | "finance" | "leave" | "issue" | "change";

// ─── Shared Attachments Component ────────────────────────────────────────────
// (moved to src/app/components/AttachmentsSection.tsx)

const priorities = [
  { value: "low", label: "Low", color: "text-green-700 bg-green-50" },
  { value: "medium", label: "Medium", color: "text-yellow-700 bg-yellow-50" },
  { value: "high", label: "High", color: "text-orange-700 bg-orange-50" },
  { value: "urgent", label: "Urgent", color: "text-red-700 bg-red-50" },
];

function SuccessCard({
  title,
  id,
  onBack,
  pipelineSteps,
}: {
  title: string;
  id: string;
  onBack: () => void;
  pipelineSteps: PipelineStep[];
}) {
  const navigate = useNavigate();
  return (
    <div className="max-w-sm mx-auto mt-20 text-center">
      <div className="w-14 h-14 bg-green-100 rounded-full flex items-center justify-center mx-auto mb-5">
        <CheckCircle className="w-7 h-7 text-green-600" />
      </div>
      <h2 className="text-xl font-semibold text-gray-900">{title}</h2>
      <p className="text-sm text-gray-500 mt-2">
        Reference ID:{" "}
        <span className="font-mono font-medium text-gray-700">{id}</span>
      </p>
      <p className="text-sm text-gray-500 mt-1">
        Your request has been submitted and is pending approval.
      </p>
      {pipelineSteps.length > 0 && (
        <div className="mt-6">
          <ApprovalPipeline
            steps={pipelineSteps}
            accentClass="bg-teal-600 border-teal-600"
            accentTextClass="text-teal-700"
          />
        </div>
      )}
      <div className="flex gap-3 mt-8 justify-center">
        <button
          onClick={onBack}
          className="px-4 py-2 border border-gray-300 text-gray-700 rounded-md text-sm hover:bg-gray-50"
        >
          Submit Another
        </button>
        <button
          onClick={() => navigate("/apps/ess/requests")}
          className="px-4 py-2 bg-teal-600 text-white rounded-md text-sm hover:bg-teal-700"
        >
          View My Requests
        </button>
      </div>
    </div>
  );
}

// ─── Material Creation Request (Out-of-Stock) ────────────────────────────────
function MaterialCreationForm({
  onSuccess,
}: {
  onSuccess: (id: string) => void;
}) {
  const authUser = useAuthUser();
  const [formState, setFormState] = useState({
    materialName: "",
    description: "",
    estimatedQty: "",
    // Blank for the same reason as the Material Request form: "pcs" was not a
    // configured unit.
    unit: "",
    destinationStoreId: "",
    notes: "",
  });
  // The unit list was hardcoded here while Storefront configures units of
  // measurement, so a request could be raised in a unit the store does not
  // stock. Same defect that was fixed on the Material Request form.
  const [unitOptions, setUnitOptions] = useState<string[]>([]);
  const [stores, setStores] = useState<Store[]>([]);

  useEffect(() => {
    let alive = true;
    getUnits()
      .then((rows) => {
        if (!alive) return;
        const names = (rows ?? [])
          .map((u) => u.abbreviation || u.name)
          .filter(Boolean);
        if (names.length > 0) setUnitOptions(names);
      })
      .catch(() => {
        // Leave the list empty rather than offering units that may not exist.
      });
    return () => {
      alive = false;
    };
  }, []);
  useEffect(() => {
    getStores().then(setStores).catch(() => setStores([]));
  }, []);

  const [errors, setErrors] = useState<Record<string, string>>({});
  const [attachments, setAttachments] = useState<File[]>([]);
  const [showConfirm, setShowConfirm] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  function validate() {
    const e: Record<string, string> = {};
    if (!formState.materialName.trim()) e.materialName = "Required";
    if (!formState.destinationStoreId) e.destinationStoreId = "Required";
    if (!formState.estimatedQty || Number(formState.estimatedQty) <= 0)
      e.estimatedQty = "Enter a valid quantity";
    const photo = attachments[0];
    if (!photo || !photo.type.startsWith("image/")) e.photo = "A material photo is required";
    else if (photo.size > 2 * 1024 * 1024) e.photo = "Photo must be 2 MB or smaller";
    return e;
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const errs = validate();
    if (Object.keys(errs).length) {
      setErrors(errs);
      return;
    }
    setShowConfirm(true);
  }

  async function submitRequest() {
    const photo = attachments[0];
    if (!photo) return;
    setSubmitting(true);
    try {
      const imageUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result ?? ""));
        reader.onerror = () => reject(new Error("Could not read the selected photo."));
        reader.readAsDataURL(photo);
      });
      const { reference } = await allocateNumber("MaterialRequest");
      const created = await createMaterialRequest({
        reference,
        materialName: formState.materialName.trim(),
        unit: formState.unit,
        qty: Number(formState.estimatedQty),
        storeId: formState.destinationStoreId,
        storeName: stores.find((store) => store.id === formState.destinationStoreId)?.name || "",
        purpose: formState.description.trim() || "New catalogue material request",
        notes: formState.notes.trim() || undefined,
        priority: "Normal",
        status: "pending",
        requestedBy: authUser.name || authUser.email || "Employee",
        imageUrl,
        isNewMaterial: true,
      });
      setShowConfirm(false);
      onSuccess(created.reference || created.id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to submit the material creation request.");
    } finally {
      setSubmitting(false);
    }
  }

  function field(name: keyof typeof formState, value: string) {
    setFormState((prev) => ({ ...prev, [name]: value }));
    if (errors[name])
      setErrors((prev) => {
        const x = { ...prev };
        delete x[name];
        return x;
      });
  }

  return (
    <>
      <form onSubmit={handleSubmit} className="space-y-5">
        {/* Info banner */}
        <div className="flex gap-3 bg-orange-50 border border-orange-200 rounded-xl p-4">
          <AlertTriangle className="w-5 h-5 text-orange-500 flex-shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-semibold text-orange-800">
              Material Creation Request
            </p>
            <p className="text-xs text-orange-700 mt-0.5 leading-relaxed">
              This material is out of stock or does not exist in the catalogue.
              Your request will be sent to your <strong>Line Manager</strong>{" "}
              for approval, then the <strong>Store Manager</strong> will create
              and procure the material.
            </p>
          </div>
        </div>

        {/* Approval steps */}
        <div className="grid grid-cols-3 gap-2 text-center">
          {[
            { step: "1", label: "Your Request", sub: "ESS Submission" },
            { step: "2", label: "Line Manager", sub: "Approves request" },
            { step: "3", label: "Store Manager", sub: "Creates & Procures" },
          ].map((s) => (
            <div
              key={s.step}
              className="bg-gray-50 rounded-xl p-3 border border-gray-200"
            >
              <div className="w-6 h-6 bg-teal-600 text-white rounded-full text-xs font-bold flex items-center justify-center mx-auto mb-1.5">
                {s.step}
              </div>
              <p className="text-xs font-semibold text-gray-800">{s.label}</p>
              <p className="text-xs text-gray-500 mt-0.5">{s.sub}</p>
            </div>
          ))}
        </div>

        {/* Material Name */}
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">
            Material Name<span className="text-red-500">*</span>
          </label>
          <input
            value={formState.materialName}
            onChange={(e) => field("materialName", e.target.value)}
            placeholder="e.g. Aluminium Roofing Sheet 0.55mm"
            className={`w-full border rounded-md px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500 ${errors.materialName ? "border-red-400" : "border-gray-300"}`}
          />
          {errors.materialName && (
            <p className="text-xs text-red-500 mt-1">{errors.materialName}</p>
          )}
        </div>

        {/* Description */}
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">
            Description{" "}
            <span className="text-gray-400 font-normal">(optional)</span>
          </label>
          <textarea
            value={formState.description}
            onChange={(e) => field("description", e.target.value)}
            rows={2}
            placeholder="Describe the material, specifications, brand preference…"
            className="w-full border border-gray-300 rounded-md px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500 resize-none"
          />
        </div>

        {/* Estimated Quantity + Unit */}
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              Estimated Quantity<span className="text-red-500">*</span>
            </label>
            <input
              value={formState.estimatedQty}
              onChange={(e) => field("estimatedQty", e.target.value)}
              type="number"
              min="1"
              placeholder="0"
              className={`w-full border rounded-md px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500 ${errors.estimatedQty ? "border-red-400" : "border-gray-300"}`}
            />
            {errors.estimatedQty && (
              <p className="text-xs text-red-500 mt-1">{errors.estimatedQty}</p>
            )}
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              Unit
            </label>
            <div className="relative">
              <select
                value={formState.unit}
                onChange={(e) => field("unit", e.target.value)}
                className="w-full border border-gray-300 rounded-md px-3 py-2.5 text-sm appearance-none focus:outline-none focus:ring-2 focus:ring-teal-500"
              >
                {unitOptions.map((u) => (
                  <option key={u}>{u}</option>
                ))}
              </select>
              <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 pointer-events-none" />
            </div>
          </div>
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">
            Destination store<span className="text-red-500">*</span>
          </label>
          <select value={formState.destinationStoreId} onChange={(event) => field("destinationStoreId", event.target.value)}
            className={`w-full border rounded-md px-3 py-2.5 text-sm bg-white ${errors.destinationStoreId ? "border-red-400" : "border-gray-300"}`}>
            <option value="">Select the store that needs this material…</option>
            {stores.map((store) => <option key={store.id} value={store.id}>{store.name}</option>)}
          </select>
          {errors.destinationStoreId && <p className="text-xs text-red-500 mt-1">{errors.destinationStoreId}</p>}
        </div>

        {/* Additional Notes */}
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">
            Additional Notes{" "}
            <span className="text-gray-400 font-normal">(optional)</span>
          </label>
          <textarea
            value={formState.notes}
            onChange={(e) => field("notes", e.target.value)}
            rows={2}
            placeholder="Any urgency, site requirements, or suggested supplier…"
            className="w-full border border-gray-300 rounded-md px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500 resize-none"
          />
        </div>

        <AttachmentsSection files={attachments} onChange={(files) => {
          setAttachments(files);
          if (errors.photo) setErrors((current) => {
            const next = { ...current };
            delete next.photo;
            return next;
          });
        }} requiredImageOnly />
        {errors.photo && <p className="text-xs text-red-500 -mt-3">{errors.photo}</p>}

        <button
          type="submit"
          className="w-full bg-teal-600 text-white py-2.5 rounded-md text-sm font-medium hover:bg-teal-700 transition-colors flex items-center justify-center gap-2"
        >
          <Send className="w-4 h-4" />
          Submit Material Creation Request
        </button>
      </form>
      <ConfirmationModal
        isOpen={showConfirm}
        title="Submit Material Creation Request?"
        description={`This will request the creation of ${formState.estimatedQty || "0"} ${formState.unit} of "${formState.materialName}". Your line manager reviews it first, then the store manager creates and procures the material.`}
        confirmLabel="Submit Request"
        onConfirm={() => void submitRequest()}
        onCancel={() => setShowConfirm(false)}
        isLoading={submitting}
      />
    </>
  );
}

// ─── Material Form (Normal & Out-of-Stock path) ───────────────────────────────
function MaterialForm({
  onSuccess,
  projects,
}: {
  onSuccess: (id: string) => void;
  projects: string[];
}) {
  const authUser = useAuthUser();
  type MaterialRequestRow = {
    id: string;
    material: string;
    quantity: string;
    unit: string;
    stock: StockLevel | null;
    imageUrl: string;
    imageName: string;
  };
  const blankMaterialRow = (): MaterialRequestRow => ({
    id: crypto.randomUUID(),
    material: "",
    quantity: "",
    unit: "",
    stock: null,
    imageUrl: "",
    imageName: "",
  });
  const [requestKind, setRequestKind] = useState<"material" | "service">(
    "material",
  );
  const [selectedStock, setSelectedStock] = useState<StockLevel | null>(null);
  const [materialRows, setMaterialRows] = useState<MaterialRequestRow[]>([blankMaterialRow()]);
  /**
   * Units of Measurement configured in Storefront. This was a hardcoded list,
   * so the picker offered units that were never actually configured.
   */
  const [unitOptions, setUnitOptions] = useState<string[]>([]);
  const [stores, setStores] = useState<Store[]>([]);

  useEffect(() => {
    getUnits()
      .then((rows) =>
        setUnitOptions(
          rows.map((u) => u.abbreviation || u.name).filter(Boolean),
        ),
      )
      .catch(() => setUnitOptions([]));
  }, []);
  useEffect(() => {
    getStores().then(setStores).catch(() => setStores([]));
  }, []);
  const [showCreationForm, setShowCreationForm] = useState(false);
  const [formState, setFormState] = useState({
    project: "",
    destinationStoreId: "",
    material: "",
    quantity: "",
    // Blank, not "pcs". That default was not a configured unit of measurement,
    // and because the select merges the current value into its options it looked
    // like a valid choice, so a request submitted without touching the field
    // carried a unit the store does not stock.
    unit: "",
    neededDate: "",
    priority: "medium",
    comments: "",
    // service-specific
    serviceType: "",
    serviceProvider: "",
    estimatedCost: "",
    serviceDate: "",
  });
  const [attachments, setAttachments] = useState<File[]>([]);

  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);

  function validate() {
    const e: Record<string, string> = {};
    if (!formState.project) e.project = "Required";
    if (requestKind === "material") {
      if (!formState.destinationStoreId) e.destinationStoreId = "Required";
      materialRows.forEach((row, index) => {
        if (!row.material.trim()) e[`material_${index}`] = "Required";
        if (!row.quantity || Number(row.quantity) <= 0) e[`quantity_${index}`] = "Enter a valid quantity";
        if (!row.unit) e[`unit_${index}`] = "Required";
      });
      const names = materialRows.map((row) => row.material.trim().toLowerCase()).filter(Boolean);
      if (new Set(names).size !== names.length) e.materials = "The same material cannot be requested twice.";
      if (!formState.neededDate) e.neededDate = "Required";
      else if (formState.neededDate < todayInputValue()) e.neededDate = "Due date cannot be in the past";
    } else {
      if (!formState.serviceType) e.serviceType = "Required";
      if (!formState.serviceDate) e.serviceDate = "Required";
    }
    return e;
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const errs = validate();
    if (Object.keys(errs).length) {
      setErrors(errs);
      return;
    }
    setShowConfirm(true);
  }

  const confirmDescription =
    requestKind === "service"
      ? `This will submit a ${formState.serviceType || "service"} request for ${formState.project}, needed by ${formatDateByGeneralSettings(formState.serviceDate)}. It will be routed for approval once submitted.`
      : `This will request ${formState.quantity} ${formState.unit} of ${formState.material} for ${formState.project}. It will be routed for approval once submitted.`;
  const materialConfirmDescription = `This will submit ${materialRows.length} material${materialRows.length === 1 ? "" : "s"} for ${formState.project}. They will share one request reference and approval decision.`;

  async function submitRequest() {
    setSubmitting(true);
    try {
      // The reference comes from the MaterialRequest sequence in Settings →
      // Numbering ("MR-{N:4}"). `"MR-" + Date.now()` ignored that configuration
      // and produced references like MR-1754212800000. The server honours a
      // supplied reference, so allocating here is what makes the configured
      // convention land on the record.
      const { reference } = await allocateNumber("MaterialRequest");
      const priority =
        formState.priority === "high"
          ? "High"
          : formState.priority === "low"
            ? "Low"
            : "Normal";

      if (requestKind === "service") {
        // Service requests reuse the Material Request pipeline (Line Manager →
        // Procurement → Approved) so they persist, surface under My Requests, and
        // route for approval like every other ESS request. There is no separate
        // service-request entity, so the service nature is carried in the fields.
        const created: any = await createMaterialRequest({
          reference,
          materialName: formState.serviceType,
          unit: "Service",
          qty: 1,
          storeName: "General Store",
          projectName: formState.project,
          priority,
          // ISO, not the raw date-only value, which Prisma's DateTime rejects.
          neededBy: formState.serviceDate
            ? new Date(formState.serviceDate).toISOString()
            : undefined,
          purpose: [
            "Service request",
            formState.serviceProvider && `Provider: ${formState.serviceProvider}`,
            formState.estimatedCost && `Est. cost: ${formState.estimatedCost}`,
          ]
            .filter(Boolean)
            .join(" — "),
          notes: formState.comments || undefined,
          requestedBy: authUser.name || authUser.email || "Employee",
        });
        onSuccess(created?.reference ?? created?.id ?? "SVC");
        return;
      }

      const created = await createMaterialRequestBatch({
        reference,
        items: materialRows.map((row) => ({
          materialName: row.material.trim(),
          unit: row.unit,
          qty: Number(row.quantity),
          imageUrl: row.imageUrl || undefined,
        })),
        storeId: formState.destinationStoreId,
        storeName: stores.find((store) => store.id === formState.destinationStoreId)?.name || "",
        projectName: formState.project,
        priority,
        neededBy: formState.neededDate ? new Date(formState.neededDate).toISOString() : undefined,
        purpose: formState.comments,
        requestedBy: authUser.name || authUser.email || "Employee",
      });
      onSuccess(created.reference || "MR");
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : "Failed to submit request. Please try again.",
      );
    } finally {
      setSubmitting(false);
      setShowConfirm(false);
    }
  }

  function field(name: keyof typeof formState, value: string) {
    setFormState((prev) => ({ ...prev, [name]: value }));
    if (errors[name])
      setErrors((prev) => {
        const x = { ...prev };
        delete x[name];
        return x;
      });
  }

  function updateMaterialRow(id: string, patch: Partial<MaterialRequestRow>) {
    const index = materialRows.findIndex((row) => row.id === id);
    setMaterialRows((rows) => rows.map((row) => row.id === id ? { ...row, ...patch } : row));
    setErrors((current) => {
      const next = { ...current };
      delete next.materials;
      if (index >= 0) {
        if (patch.material !== undefined && patch.material.trim()) delete next[`material_${index}`];
        if (patch.quantity !== undefined && Number(patch.quantity) > 0) delete next[`quantity_${index}`];
        if (patch.unit !== undefined && patch.unit) delete next[`unit_${index}`];
      }
      return next;
    });
  }

  function addMaterialRow() {
    setMaterialRows((rows) => [...rows, blankMaterialRow()]);
  }

  function removeMaterialRow(id: string) {
    setMaterialRows((rows) => rows.length === 1 ? rows : rows.filter((row) => row.id !== id));
  }

  function attachMaterialImage(rowId: string, file?: File) {
    if (!file) return;
    if (!file.type.match(/^image\/(jpeg|png|webp)$/i)) {
      toast.error("Choose a JPG, PNG or WebP image.");
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      toast.error("Material image must be 2 MB or smaller.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => updateMaterialRow(rowId, {
      imageUrl: String(reader.result ?? ""),
      imageName: file.name,
    });
    reader.onerror = () => toast.error("Could not read the selected image.");
    reader.readAsDataURL(file);
  }

  return (
    <>
      <form onSubmit={handleSubmit} className="space-y-5">
        {/* Material / Service Toggle */}
        <div className="flex rounded-xl overflow-hidden border border-gray-200 bg-gray-50 p-1 gap-1">
          <button
            type="button"
            onClick={() => {
              setRequestKind("material");
              setShowCreationForm(false);
              setSelectedStock(null);
              field("material", "");
            }}
            className={`flex-1 flex items-center justify-center gap-2 py-2 rounded-lg text-sm font-medium transition-colors ${requestKind === "material"
              ? "bg-white text-teal-700 shadow-sm border border-gray-200"
              : "text-gray-500 hover:text-gray-700"
              }`}
          >
            <Package className="w-4 h-4" />
            Material Request
          </button>
          <button
            type="button"
            onClick={() => {
              setRequestKind("service");
              setShowCreationForm(false);
              setSelectedStock(null);
            }}
            className={`flex-1 flex items-center justify-center gap-2 py-2 rounded-lg text-sm font-medium transition-colors ${requestKind === "service"
              ? "bg-white text-teal-700 shadow-sm border border-gray-200"
              : "text-gray-500 hover:text-gray-700"
              }`}
          >
            <Wrench className="w-4 h-4" />
            Service Request
          </button>
        </div>

        {requestKind === "material" && showCreationForm ? (
          <div className="space-y-4">
            <button
              type="button"
              onClick={() => {
                setShowCreationForm(false);
                setSelectedStock(null);
                field("material", "");
              }}
              className="flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-700"
            >
              <ArrowLeft className="w-4 h-4" /> Back to material search
            </button>
            <MaterialCreationForm onSuccess={(id) => onSuccess(id)} />
          </div>
        ) : requestKind === "material" ? (
          <>
            {/* Project (shared) */}
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Project<span className="text-red-500">*</span>
              </label>
              <div className="relative">
                <select
                  value={formState.project}
                  onChange={(e) => field("project", e.target.value)}
                  className={`w-full border rounded-md px-3 py-2.5 text-sm appearance-none focus:outline-none focus:ring-2 focus:ring-teal-500 ${errors.project ? "border-red-400" : "border-gray-300"}`}
                >
                  <option value="">Select a project…</option>
                  {projects.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
                <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 pointer-events-none" />
              </div>
              {errors.project && (
                <p className="text-xs text-red-500 mt-1">{errors.project}</p>
              )}
            </div>

            <>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Destination store<span className="text-red-500">*</span>
                  </label>
                  <div className="relative">
                    <select
                      value={formState.destinationStoreId}
                      onChange={(event) => field("destinationStoreId", event.target.value)}
                      className={`w-full border rounded-md px-3 py-2.5 text-sm appearance-none bg-white focus:outline-none focus:ring-2 focus:ring-teal-500 ${errors.destinationStoreId ? "border-red-400" : "border-gray-300"}`}
                    >
                      <option value="">Select the store that needs these materials…</option>
                      {stores.map((store) => <option key={store.id} value={store.id}>{store.name}</option>)}
                    </select>
                    <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 pointer-events-none" />
                  </div>
                  {errors.destinationStoreId && <p className="text-xs text-red-500 mt-1">{errors.destinationStoreId}</p>}
                  <p className="text-xs text-gray-500 mt-1">Approved stock movements and procurement receipts will be fulfilled to this store.</p>
                </div>
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <label className="text-sm font-medium text-gray-700">Materials<span className="text-red-500">*</span></label>
                    <button type="button" onClick={addMaterialRow} className="flex items-center gap-1 text-sm font-medium text-teal-700 hover:text-teal-800">
                      <Plus className="w-4 h-4" /> Add another material
                    </button>
                  </div>
                  {errors.materials && <p className="text-xs text-red-500">{errors.materials}</p>}
                  {materialRows.map((row, index) => (
                    <div key={row.id} className="border border-gray-200 rounded-xl p-4 space-y-3 bg-gray-50/50">
                      <div className="flex items-center justify-between">
                        <p className="text-xs font-semibold text-gray-500">Material {index + 1}</p>
                        <button type="button" disabled={materialRows.length === 1} onClick={() => removeMaterialRow(row.id)} className="p-1 text-gray-400 hover:text-red-600 disabled:opacity-30" title="Remove material">
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                      <MaterialCombobox
                        value={row.material}
                        onChange={(material) => updateMaterialRow(row.id, { material })}
                        onStockChange={(stock) => updateMaterialRow(row.id, { stock })}
                        onUnitChange={(unit) => updateMaterialRow(row.id, { unit })}
                        error={errors[`material_${index}`]}
                      />
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <input value={row.quantity} onChange={(event) => updateMaterialRow(row.id, { quantity: event.target.value })} type="number" min="1" placeholder="Quantity" className={`w-full border rounded-md px-3 py-2.5 text-sm ${errors[`quantity_${index}`] ? "border-red-400" : "border-gray-300"}`} />
                          {errors[`quantity_${index}`] && <p className="text-xs text-red-500 mt-1">{errors[`quantity_${index}`]}</p>}
                        </div>
                        <div className="relative">
                          <select value={row.unit} onChange={(event) => updateMaterialRow(row.id, { unit: event.target.value })} className={`w-full border rounded-md px-3 py-2.5 text-sm appearance-none bg-white ${errors[`unit_${index}`] ? "border-red-400" : "border-gray-300"}`}>
                            <option value="">Select unit…</option>
                            {Array.from(new Set([...unitOptions, row.unit].filter(Boolean))).map((unit) => <option key={unit}>{unit}</option>)}
                          </select>
                          <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 pointer-events-none" />
                        </div>
                      </div>
                      <div className="rounded-lg border border-dashed border-gray-300 bg-white p-3">
                        <div className="flex items-center gap-3">
                          {row.imageUrl ? (
                            <img
                              src={row.imageUrl}
                              alt={`${row.material || `Material ${index + 1}`} attachment`}
                              className="h-12 w-12 flex-none rounded-lg border border-gray-200 object-cover"
                            />
                          ) : (
                            <div className="flex h-12 w-12 flex-none items-center justify-center rounded-lg bg-gray-100">
                              <Upload className="h-5 w-5 text-gray-400" />
                            </div>
                          )}
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-xs font-medium text-gray-700">
                              {row.imageName || "Attach a material image"}
                            </p>
                            <p className="mt-0.5 text-[11px] text-gray-400">Optional · JPG, PNG or WebP · Max 2 MB</p>
                          </div>
                          <label className="cursor-pointer rounded-lg border border-gray-200 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50">
                            {row.imageUrl ? "Replace" : "Choose image"}
                            <input
                              type="file"
                              accept="image/jpeg,image/png,image/webp"
                              className="hidden"
                              onChange={(event) => {
                                attachMaterialImage(row.id, event.target.files?.[0]);
                                event.currentTarget.value = "";
                              }}
                            />
                          </label>
                          {row.imageUrl && (
                            <button
                              type="button"
                              onClick={() => updateMaterialRow(row.id, { imageUrl: "", imageName: "" })}
                              className="p-1.5 text-gray-400 hover:text-red-600"
                              title="Remove image"
                            >
                              <X className="h-4 w-4" />
                            </button>
                          )}
                        </div>
                      </div>
                      {row.stock === "low_stock" && <p className="text-xs text-amber-700">Low stock — Storefront will decide the fulfilment route.</p>}
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">
                      Due date<span className="text-red-500">*</span>
                    </label>
                    <input
                      value={formState.neededDate}
                      onChange={(e) => field("neededDate", e.target.value)}
                      type="date"
                      min={todayInputValue()}
                      className={`w-full border rounded-md px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500 ${errors.neededDate ? "border-red-400" : "border-gray-300"}`}
                    />
                    {errors.neededDate && (
                      <p className="text-xs text-red-500 mt-1">
                        {errors.neededDate}
                      </p>
                    )}
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">
                      Priority
                    </label>
                    <div className="relative">
                      <select
                        value={formState.priority}
                        onChange={(e) => field("priority", e.target.value)}
                        className="w-full border border-gray-300 rounded-md px-3 py-2.5 text-sm appearance-none focus:outline-none focus:ring-2 focus:ring-teal-500"
                      >
                        {priorities.map((p) => (
                          <option key={p.value} value={p.value}>
                            {p.label}
                          </option>
                        ))}
                      </select>
                      <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 pointer-events-none" />
                    </div>
                  </div>
                </div>

                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Comments{" "}
                    <span className="text-gray-400 font-normal">
                      (optional)
                    </span>
                  </label>
                  <textarea
                    value={formState.comments}
                    onChange={(e) => field("comments", e.target.value)}
                    rows={3}
                    placeholder="Any additional context or urgency notes…"
                    className="w-full border border-gray-300 rounded-md px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500 resize-none"
                  />
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full bg-teal-600 text-white py-2.5 rounded-md text-sm font-medium hover:bg-teal-700 transition-colors disabled:opacity-60"
                >
                  {submitting ? "Submitting…" : "Submit Material Request"}
                </button>
            </>
          </>
        ) : (
          // Service request branch
          <>
            {/* Project (shared) */}
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Project<span className="text-red-500">*</span>
              </label>
              <div className="relative">
                <select
                  value={formState.project}
                  onChange={(e) => field("project", e.target.value)}
                  className={`w-full border rounded-md px-3 py-2.5 text-sm appearance-none focus:outline-none focus:ring-2 focus:ring-teal-500 ${errors.project ? "border-red-400" : "border-gray-300"}`}
                >
                  <option value="">Select a project…</option>
                  {projects.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
                <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 pointer-events-none" />
              </div>
              {errors.project && (
                <p className="text-xs text-red-500 mt-1">{errors.project}</p>
              )}
            </div>

            {/* Service Type */}
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Service Type<span className="text-red-500">*</span>
              </label>
              <div className="relative">
                <select
                  value={formState.serviceType}
                  onChange={(e) => field("serviceType", e.target.value)}
                  className={`w-full border rounded-md px-3 py-2.5 text-sm appearance-none focus:outline-none focus:ring-2 focus:ring-teal-500 ${errors.serviceType ? "border-red-400" : "border-gray-300"}`}
                >
                  <option value="">Select service type…</option>
                  {[
                    "Electrical Work",
                    "Plumbing",
                    "Civil / Masonry",
                    "IT / Technical Support",
                    "Cleaning / Janitorial",
                    "Security",
                    "Equipment Repair",
                    "Landscaping",
                    "Other",
                  ].map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
                <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 pointer-events-none" />
              </div>
              {errors.serviceType && (
                <p className="text-xs text-red-500 mt-1">
                  {errors.serviceType}
                </p>
              )}
            </div>

            {/* Service Provider */}
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Preferred Service Provider{" "}
                <span className="text-gray-400 font-normal">(optional)</span>
              </label>
              <input
                value={formState.serviceProvider}
                onChange={(e) => field("serviceProvider", e.target.value)}
                placeholder="e.g. Tech Solutions Ltd"
                className="w-full border border-gray-300 rounded-md px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
              />
            </div>

            {/* Service Date + Estimated Cost */}
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Due date<span className="text-red-500">*</span>
                </label>
                <input
                  value={formState.serviceDate}
                  onChange={(e) => field("serviceDate", e.target.value)}
                  type="date"
                  className={`w-full border rounded-md px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500 ${errors.serviceDate ? "border-red-400" : "border-gray-300"}`}
                />
                {errors.serviceDate && (
                  <p className="text-xs text-red-500 mt-1">
                    {errors.serviceDate}
                  </p>
                )}
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Estimated Cost{" "}
                  <span className="text-gray-400 font-normal">
                    ({getCurrencySymbol()})
                  </span>
                </label>
                <input
                  value={formState.estimatedCost}
                  onChange={(e) => field("estimatedCost", e.target.value)}
                  type="number"
                  min="0"
                  placeholder="0.00"
                  className="w-full border border-gray-300 rounded-md px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
                />
              </div>
            </div>

            {/* Comments (shared) */}
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Comments{" "}
                <span className="text-gray-400 font-normal">(optional)</span>
              </label>
              <textarea
                value={formState.comments}
                onChange={(e) => field("comments", e.target.value)}
                rows={3}
                placeholder="Any additional context or urgency notes…"
                className="w-full border border-gray-300 rounded-md px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500 resize-none"
              />
            </div>

            <AttachmentsSection files={attachments} onChange={setAttachments} />

            <button
              type="submit"
              className="w-full bg-teal-600 text-white py-2.5 rounded-md text-sm font-medium hover:bg-teal-700 transition-colors"
            >
              Submit Service Request
            </button>
          </>
        )}
      </form>
      <ConfirmationModal
        isOpen={showConfirm}
        title={
          requestKind === "service"
            ? "Submit Service Request?"
            : "Submit Material Request?"
        }
        description={requestKind === "material" ? materialConfirmDescription : confirmDescription}
        confirmLabel="Submit Request"
        isLoading={submitting}
        onConfirm={submitRequest}
        onCancel={() => setShowConfirm(false)}
      />
    </>
  );
}

function ExpenseForm({
  onSuccess,
  projects,
}: {
  onSuccess: (id: string) => void;
  projects: string[];
}) {
  const authUser = useAuthUser();
  const [formState, setFormState] = useState({
    project: "",
    amount: "",
    description: "",
    receiptName: "",
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  function validate() {
    const e: Record<string, string> = {};
    if (!formState.project) e.project = "Required";
    if (!formState.amount || Number(formState.amount) <= 0)
      e.amount = "Enter a valid amount";
    if (!formState.description) e.description = "Required";
    return e;
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const errs = validate();
    if (Object.keys(errs).length) {
      setErrors(errs);
      return;
    }
    setShowConfirm(true);
  }

  async function submitRequest() {
    setSubmitting(true);
    try {
      const created: any = await createExpense({
        category: "General",
        amount: Number(formState.amount),
        description: formState.description,
        createdBy: authUser.name || authUser.email || "Employee",
        date: new Date().toISOString(),
      });
      onSuccess(created?.id ?? "EXP");
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : "Failed to submit expense. Please try again.",
      );
    } finally {
      setSubmitting(false);
      setShowConfirm(false);
    }
  }

  function field(name: keyof typeof formState, value: string) {
    setFormState((prev) => ({ ...prev, [name]: value }));
    if (errors[name])
      setErrors((prev) => {
        const x = { ...prev };
        delete x[name];
        return x;
      });
  }

  function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (f) field("receiptName", f.name);
  }

  return (
    <>
      <form onSubmit={handleSubmit} className="space-y-5">
        {/* Project */}
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">
            Project<span className="text-red-500">*</span>
          </label>
          <div className="relative">
            <select
              value={formState.project}
              onChange={(e) => field("project", e.target.value)}
              className={`w-full border rounded-md px-3 py-2.5 text-sm appearance-none focus:outline-none focus:ring-2 focus:ring-teal-500 ${errors.project ? "border-red-400" : "border-gray-300"}`}
            >
              <option value="">Select a project…</option>
              {projects.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
            <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 pointer-events-none" />
          </div>
          {errors.project && (
            <p className="text-xs text-red-500 mt-1">{errors.project}</p>
          )}
        </div>

        {/* Amount */}
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">
            Amount<span className="text-red-500">*</span>
          </label>
          <div className="relative">
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 text-sm">
              {getCurrencySymbol()}
            </span>
            <input
              value={formState.amount}
              onChange={(e) => field("amount", e.target.value)}
              type="number"
              min="0"
              step="0.01"
              placeholder="0.00"
              className={`w-full border rounded-md pl-7 pr-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500 ${errors.amount ? "border-red-400" : "border-gray-300"}`}
            />
          </div>
          {errors.amount && (
            <p className="text-xs text-red-500 mt-1">{errors.amount}</p>
          )}
        </div>

        {/* Description */}
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">
            Description<span className="text-red-500">*</span>
          </label>
          <textarea
            value={formState.description}
            onChange={(e) => field("description", e.target.value)}
            rows={3}
            placeholder="Describe what this expense is for…"
            className={`w-full border rounded-md px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500 resize-none ${errors.description ? "border-red-400" : "border-gray-300"}`}
          />
          {errors.description && (
            <p className="text-xs text-red-500 mt-1">{errors.description}</p>
          )}
        </div>

        {/* Receipt Upload */}
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">
            Receipt{" "}
            <span className="text-gray-400 font-normal">(optional)</span>
          </label>
          <input
            ref={fileRef}
            type="file"
            accept=".jpg,.jpeg,.png,.pdf"
            className="hidden"
            onChange={handleFile}
          />
          {formState.receiptName ? (
            <div className="flex items-center gap-2 border border-gray-300 rounded-md px-4 py-2.5 bg-gray-50">
              <Upload className="w-4 h-4 text-teal-600" />
              <span className="text-sm text-gray-700 flex-1 truncate">
                {formState.receiptName}
              </span>
              <button
                type="button"
                onClick={() => {
                  setFormState((p) => ({ ...p, receiptName: "" }));
                  if (fileRef.current) fileRef.current.value = "";
                }}
              >
                <X className="w-4 h-4 text-gray-400 hover:text-gray-600" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="w-full flex items-center gap-2 border border-dashed border-gray-300 rounded-md px-4 py-4 hover:bg-gray-50 transition-colors justify-center"
            >
              <Upload className="w-4 h-4 text-gray-400" />
              <span className="text-sm text-gray-500">
                Click to upload receipt (JPG, PNG, PDF)
              </span>
            </button>
          )}
        </div>

        <button
          type="submit"
          disabled={submitting}
          className="w-full bg-teal-600 text-white py-2.5 rounded-md text-sm font-medium hover:bg-teal-700 transition-colors disabled:opacity-60"
        >
          {submitting ? "Submitting…" : "Submit Expense Request"}
        </button>
      </form>
      <ConfirmationModal
        isOpen={showConfirm}
        title="Submit Expense Claim?"
        description={`This will submit an expense claim of ${formatCurrencyByGeneralSettings(Number(formState.amount || 0))} under the "General" category for ${formState.project}. It will be routed for approval once submitted.`}
        confirmLabel="Submit Request"
        isLoading={submitting}
        onConfirm={submitRequest}
        onCancel={() => setShowConfirm(false)}
      />
    </>
  );
}

// ─── Leave Form ────────────────────────────────────────────────────────────────

function countWorkingDays(start: string, end: string): number {
  if (!start || !end) return 0;
  const s = new Date(start);
  const e = new Date(end);
  if (s > e) return 0;
  let count = 0;
  const cur = new Date(s);
  while (cur <= e) {
    const day = cur.getDay();
    if (day !== 0 && day !== 6) count++;
    cur.setDate(cur.getDate() + 1);
  }
  return count;
}

function LeaveForm({ onSuccess }: { onSuccess: (id: string) => void }) {
  const authUser = useAuthUser();
  const { leaveTypes } = useHRConfig();
  const [leaveType, setLeaveType] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [notes, setNotes] = useState("");
  const [handoverEmployeeId, setHandoverEmployeeId] = useState("");
  const [employees, setEmployees] = useState<{ id: string; name: string; department: string }[]>([]);
  const [balance, setBalance] = useState<LeaveBalance | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [attachments, setAttachments] = useState<File[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);

  const workingDays = countWorkingDays(startDate, endDate);

  useEffect(() => {
    fetchEmployees({ status: "active" }).then((rows) => setEmployees(rows.filter((employee: any) => employee.id !== authUser.employeeId).map((employee: any) => ({ id: employee.id, name: `${employee.firstName} ${employee.lastName}`.trim(), department: employee.department })))).catch(() => setEmployees([]));
  }, [authUser.employeeId]);

  useEffect(() => {
    const leaveTypeId = leaveTypes.find((type) => type.name === leaveType)?.id;
    if (!authUser.employeeId || !leaveTypeId) { setBalance(null); return; }
    getLeaveBalance(authUser.employeeId, leaveTypeId).then((value) => setBalance(Array.isArray(value) ? null : value)).catch(() => setBalance(null));
  }, [authUser.employeeId, leaveType, leaveTypes]);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!leaveType) errs.leaveType = "Required";
    if (!startDate) errs.startDate = "Required";
    if (!endDate) errs.endDate = "Required";
    if (!handoverEmployeeId) errs.handoverEmployeeId = "Select a handover employee";
    if (startDate && endDate && endDate < startDate)
      errs.endDate = "End date must be after start date";
    if (Object.keys(errs).length) {
      setErrors(errs);
      return;
    }
    if (balance && workingDays > balance.availableDays) {
      setErrors({ leaveType: `Only ${balance.availableDays} days remain for this leave type` });
      return;
    }
    const leaveTypeId = leaveTypes.find((t) => t.name === leaveType)?.id ?? "";
    if (!leaveTypeId) {
      setErrors({ leaveType: "Select a valid leave type" });
      return;
    }
    if (!authUser.employeeId) {
      toast.error(
        "Your account isn't linked to an employee profile, so leave can't be submitted.",
      );
      return;
    }
    setShowConfirm(true);
  }

  async function submitRequest() {
    // Re-resolved here because validation runs before the confirmation step.
    const leaveTypeId = leaveTypes.find((t) => t.name === leaveType)?.id ?? "";
    setSubmitting(true);
    try {
      const created: any = await createLeaveRequest({
        refId: "LR-" + Date.now(),
        leaveTypeId,
        employeeId: authUser.employeeId,
        startDate: new Date(startDate).toISOString(),
        endDate: new Date(endDate).toISOString(),
        days: workingDays,
        reason: notes,
        handoverEmployeeId,
      });
      onSuccess(created?.data?.id ?? created?.id ?? "LEAVE");
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : "Failed to submit leave request. Please try again.",
      );
    } finally {
      setSubmitting(false);
      setShowConfirm(false);
    }
  }

  return (
    <>
      <form onSubmit={handleSubmit} className="space-y-5">
        {/* Leave type */}
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">
            Leave Type<span className="text-red-500">*</span>
          </label>
          <div className="relative">
            <select
              value={leaveType}
              onChange={(e) => setLeaveType(e.target.value)}
              className="w-full border border-gray-300 rounded-md px-3 py-2.5 text-sm appearance-none focus:outline-none focus:ring-2 focus:ring-teal-500"
            >
              <option value="">Select leave type…</option>
              {leaveTypes.map((t) => (
                <option key={t.id} value={t.name}>
                  {t.name}
                </option>
              ))}
            </select>
            <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 pointer-events-none" />
          </div>
        </div>

        {balance && <div className={`rounded-lg border px-4 py-3 ${workingDays > balance.availableDays ? "border-red-200 bg-red-50" : "border-blue-200 bg-blue-50"}`}><p className="text-sm font-semibold text-gray-800">{balance.availableDays} of {balance.totalAllowed} days remaining</p><p className="mt-0.5 text-xs text-gray-600">{balance.usedDays} used{balance.employeeGrade ? ` · Grade ${balance.employeeGrade}` : ""}</p></div>}

        <div><label className="block text-sm font-medium text-gray-700 mb-1">Handover To<span className="text-red-500">*</span></label><div className="relative"><select value={handoverEmployeeId} onChange={(event) => { setHandoverEmployeeId(event.target.value); setErrors((current) => ({ ...current, handoverEmployeeId: "" })); }} className={`w-full appearance-none rounded-md border px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500 ${errors.handoverEmployeeId ? "border-red-400" : "border-gray-300"}`}><option value="">Select active employee…</option>{employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.name}{employee.department ? ` — ${employee.department}` : ""}</option>)}</select><ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" /></div>{errors.handoverEmployeeId && <p className="mt-1 text-xs text-red-500">{errors.handoverEmployeeId}</p>}</div>

        {/* Date range */}
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              Start Date<span className="text-red-500">*</span>
            </label>
            <input
              type="date"
              value={startDate}
              onChange={(e) => {
                setStartDate(e.target.value);
                if (errors.startDate)
                  setErrors((p) => {
                    const x = { ...p };
                    delete x.startDate;
                    return x;
                  });
              }}
              className={`w-full border rounded-md px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500 ${errors.startDate ? "border-red-400" : "border-gray-300"}`}
            />
            {errors.startDate && (
              <p className="text-xs text-red-500 mt-1">{errors.startDate}</p>
            )}
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              End Date<span className="text-red-500">*</span>
            </label>
            <input
              type="date"
              value={endDate}
              onChange={(e) => {
                setEndDate(e.target.value);
                if (errors.endDate)
                  setErrors((p) => {
                    const x = { ...p };
                    delete x.endDate;
                    return x;
                  });
              }}
              className={`w-full border rounded-md px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500 ${errors.endDate ? "border-red-400" : "border-gray-300"}`}
            />
            {errors.endDate && (
              <p className="text-xs text-red-500 mt-1">{errors.endDate}</p>
            )}
          </div>
        </div>

        {/* Duration display */}
        {startDate && endDate && !errors.endDate && (
          <div className="flex items-center gap-2.5 bg-teal-50 border border-teal-200 rounded-lg px-4 py-3">
            <Calendar className="w-4 h-4 text-teal-600 flex-shrink-0" />
            <div>
              <p className="text-sm font-semibold text-teal-800">
                {workingDays} working {workingDays === 1 ? "day" : "days"}
              </p>
              <p className="text-xs text-teal-600">
                Weekends excluded · Public holidays not applied
              </p>
            </div>
          </div>
        )}

        {/* Notes */}
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">
            Notes <span className="text-gray-400 font-normal">(optional)</span>
          </label>
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={3}
            placeholder="Any additional context for your manager…"
            className="w-full border border-gray-300 rounded-md px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500 resize-none"
          />
        </div>

        <AttachmentsSection files={attachments} onChange={setAttachments} />

        <button
          type="submit"
          disabled={submitting}
          className="w-full bg-teal-600 text-white py-2.5 rounded-md text-sm font-medium hover:bg-teal-700 transition-colors disabled:opacity-60"
        >
          {submitting ? "Submitting…" : "Submit Leave Request"}
        </button>
      </form>
      <ConfirmationModal
        isOpen={showConfirm}
        title="Submit Leave Request?"
        description={`This will submit a ${leaveType} request from ${formatDateByGeneralSettings(startDate)} to ${formatDateByGeneralSettings(endDate)} — ${workingDays} working ${workingDays === 1 ? "day" : "days"}. It will be routed for approval once submitted.`}
        confirmLabel="Submit Request"
        isLoading={submitting}
        onConfirm={submitRequest}
        onCancel={() => setShowConfirm(false)}
      />
    </>
  );
}

// ─── Change Request Form ────────────────────────────────────────────────────
// (moved to src/app/components/ChangeRequestForm.tsx)

// ─── Issue Form ─────────────────────────────────────────────────────────────
// (moved to src/app/components/IssueForm.tsx)

export function SubmitRequestPage() {
  const navigate = useNavigate();
  const [tab, setTab] = useState<Tab>("material");
  const [projectOptions, setProjectOptions] = useState<string[]>([]);
  const [successState, setSuccessState] = useState<{
    type: string;
    id: string;
  } | null>(null);
  /** The configured approval workflows, which drive the submitted-request
      pipeline. Loaded up front so the pipeline is ready the moment a request
      is submitted. */
  const [workflows, setWorkflows] = useState<ProcessWorkflow[]>([]);

  // Records the submission to Activity History, then shows the success screen.
  function recordSubmission(type: string, id: string) {
    logActivity({
      action: `Submitted ${type}`,
      module: "ESS",
      description: id ? `Reference ${id}` : undefined,
    });
    setSuccessState({ type, id });
  }

  useEffect(() => {
    getProcessWorkflows()
      .then((rows) => setWorkflows(Array.isArray(rows) ? rows : []))
      // An unreachable config endpoint yields the generic pipeline rather than
      // an invented one.
      .catch(() => setWorkflows([]));
  }, []);

  useEffect(() => {
    fetchProjects()
      .then((data) => {
        const names = Array.isArray(data)
          ? data
            .map((p) => p?.name)
            .filter(
              (name): name is string =>
                typeof name === "string" && name.trim().length > 0,
            )
          : [];
        setProjectOptions(names);
      })
      .catch(() => {
        setProjectOptions([]);
      });
  }, []);

  if (successState) {
    const tabKey =
      successState.type === "Material Request"
        ? "material"
        : successState.type === "Finance Request"
          ? "finance"
          : successState.type === "Leave Request"
            ? "leave"
            : successState.type === "Issue Reported"
              ? "issue"
              : successState.type === "Change Request"
                ? "change"
                : "material";
    const pipelineSteps = getPipelineForRequest(tabKey, workflows);
    return (
      <SuccessCard
        title={`${successState.type} Submitted`}
        id={successState.id}
        onBack={() => setSuccessState(null)}
        pipelineSteps={pipelineSteps}
      />
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center gap-3">
        <button
          onClick={() => navigate("/apps/ess/requests")}
          className="text-gray-400 hover:text-gray-600 transition-colors"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <div>
          <h1 className="text-2xl font-semibold text-gray-900">
            Create Request
          </h1>
          <p className="text-sm text-gray-500">
            Choose a request type and fill in the details
          </p>
        </div>
      </div>

      {/* Two-column layout: form card (left) + info panel (right) */}
      <div className="flex gap-6 items-start">
        {/* Main form card */}
        <div className="flex-1 min-w-0 bg-white rounded-xl border border-gray-200 overflow-hidden">
          {/* Type selector — 5 tabs */}
          <div className="grid grid-cols-5 border-b border-gray-200">
            <button
              onClick={() => setTab("material")}
              className={`flex items-center justify-center gap-2 py-4 text-sm font-medium transition-colors border-b-2 ${tab === "material"
                ? "border-teal-600 text-teal-700 bg-teal-50/50"
                : "border-transparent text-gray-500 hover:text-gray-700"
                }`}
            >
              <Package className="w-4 h-4" /> Material
            </button>
            <button
              onClick={() => setTab("finance")}
              className={`flex items-center justify-center gap-2 py-4 text-sm font-medium transition-colors border-b-2 ${tab === "finance"
                ? "border-teal-600 text-teal-700 bg-teal-50/50"
                : "border-transparent text-gray-500 hover:text-gray-700"
                }`}
            >
              <DollarSign className="w-4 h-4" /> Finance
            </button>
            <button
              onClick={() => setTab("leave")}
              className={`flex items-center justify-center gap-2 py-4 text-sm font-medium transition-colors border-b-2 ${tab === "leave"
                ? "border-teal-600 text-teal-700 bg-teal-50/50"
                : "border-transparent text-gray-500 hover:text-gray-700"
                }`}
            >
              <FileText className="w-4 h-4" /> Leave
            </button>
            <button
              onClick={() => setTab("issue")}
              className={`flex items-center justify-center gap-2 py-4 text-sm font-medium transition-colors border-b-2 ${tab === "issue"
                ? "border-teal-600 text-teal-700 bg-teal-50/50"
                : "border-transparent text-gray-500 hover:text-gray-700"
                }`}
            >
              <AlertTriangle className="w-4 h-4" /> Issues
            </button>
            <button
              onClick={() => setTab("change")}
              className={`flex items-center justify-center gap-2 py-4 text-sm font-medium transition-colors border-b-2 ${tab === "change"
                ? "border-teal-600 text-teal-700 bg-teal-50/50"
                : "border-transparent text-gray-500 hover:text-gray-700"
                }`}
            >
              <Edit2 className="w-4 h-4" /> Changes
            </button>
          </div>

          {/* Form body */}
          <div className="p-6">
            {tab === "material" && (
              <MaterialForm
                projects={projectOptions}
                onSuccess={(id) =>
                  recordSubmission("Material Request", id)
                }
              />
            )}
            {tab === "finance" && (
              <ExpenseForm
                projects={projectOptions}
                onSuccess={(id) =>
                  recordSubmission("Finance Request", id)
                }
              />
            )}
            {tab === "leave" && (
              <LeaveForm
                onSuccess={(id) =>
                  recordSubmission("Leave Request", id)
                }
              />
            )}
            {tab === "issue" && (
              <IssueForm
                onSuccess={(id) =>
                  recordSubmission("Issue Reported", id)
                }
              />
            )}
            {tab === "change" && (
              <ChangeRequestForm
                onSuccess={(id) =>
                  recordSubmission("Change Request", id)
                }
              />
            )}
          </div>
        </div>

        {/* Info panel — contextual help per tab */}
        <div className="w-72 flex-shrink-0 space-y-4">
          {tab === "material" && (
            <div className="bg-teal-50 border border-teal-100 rounded-xl p-4 space-y-3">
              <h3 className="text-sm font-semibold text-teal-800">
                Material Request
              </h3>
              <p className="text-xs text-teal-700 leading-relaxed">
                Search the inventory catalogue to select an existing material.
                If your item doesn't exist yet, use the "Create new material"
                option to raise it in Procurement.
              </p>
              <ul className="text-xs text-teal-700 space-y-1 list-disc list-inside">
                <li>Requests route to the Storefront for fulfillment</li>
                <li>If out of stock, Procurement is notified</li>
                <li>Urgent requests are escalated automatically</li>
              </ul>
            </div>
          )}
          {tab === "finance" && (
            <div className="bg-blue-50 border border-blue-100 rounded-xl p-4 space-y-3">
              <h3 className="text-sm font-semibold text-blue-800">
                Finance Request
              </h3>
              <p className="text-xs text-blue-700 leading-relaxed">
                Submit expense reimbursements, activity cost requests, or claim
                specific allowances against your entitlements.
              </p>
              <ul className="text-xs text-blue-700 space-y-1 list-disc list-inside">
                <li>Attach receipts or evidence where required</li>
                <li>Claims are validated against HR entitlements</li>
                <li>
                  Approved amounts are processed in the next payroll cycle
                </li>
              </ul>
            </div>
          )}
          {tab === "leave" && (
            <div className="bg-purple-50 border border-purple-100 rounded-xl p-4 space-y-3">
              <h3 className="text-sm font-semibold text-purple-800">
                Leave Request
              </h3>
              <p className="text-xs text-purple-700 leading-relaxed">
                Apply for annual leave, sick leave, or any other type configured
                by HR. Working days are calculated automatically.
              </p>
              <ul className="text-xs text-purple-700 space-y-1 list-disc list-inside">
                <li>Weekends are excluded from the count</li>
                <li>Check your leave balance in My Profile</li>
                <li>Requests go to your line manager for approval</li>
              </ul>
            </div>
          )}
          {tab === "issue" && (
            <div className="bg-orange-50 border border-orange-100 rounded-xl p-4 space-y-3">
              <h3 className="text-sm font-semibold text-orange-800">
                Log an Issue
              </h3>
              <p className="text-xs text-orange-700 leading-relaxed">
                Report safety hazards, incidents, complaints, or suggestions.
                Anonymous reporting is available.
              </p>
              <ul className="text-xs text-orange-700 space-y-1 list-disc list-inside">
                <li>Safety hazards are escalated immediately</li>
                <li>All issues are tracked through to resolution</li>
                <li>Anonymous issues remain fully confidential</li>
              </ul>
            </div>
          )}
          {tab === "change" && (
            <div className="bg-gray-50 border border-gray-200 rounded-xl p-4 space-y-3">
              <h3 className="text-sm font-semibold text-gray-800">
                Change Request
              </h3>
              <p className="text-xs text-gray-700 leading-relaxed">
                Submit a formal change request with full impact assessment —
                scope, schedule, cost, quality, and stakeholder implications.
              </p>
              <ul className="text-xs text-gray-700 space-y-1 list-disc list-inside">
                <li>All change requests are reviewed before approval</li>
                <li>Include impact assessment for faster processing</li>
                <li>Upload supporting documents where needed</li>
              </ul>
            </div>
          )}

          <div className="bg-white border border-gray-200 rounded-xl p-4 space-y-2">
            <h3 className="text-xs font-semibold text-gray-500 uppercase tracking-wider">
              Quick Links
            </h3>
            <a
              href="/apps/ess"
              className="flex items-center gap-2 text-sm text-gray-600 hover:text-teal-700 py-1"
            >
              <FileText className="w-4 h-4 text-gray-400" /> My Requests
            </a>
            <a
              href="/apps/procurement/material-requests"
              className="flex items-center gap-2 text-sm text-gray-600 hover:text-teal-700 py-1"
            >
              <Package className="w-4 h-4 text-gray-400" /> Procurement — New
              Material
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
