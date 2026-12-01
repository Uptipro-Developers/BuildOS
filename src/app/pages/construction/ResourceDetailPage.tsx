import { useParams, useNavigate } from "react-router";
import { useState, useEffect } from "react";
import { getCurrencySymbol, formatNumberByGeneralSettings } from "../../utils/generalSettings";
import { ArrowLeft, CheckCircle, XCircle, AlertTriangle, DollarSign, Briefcase, Calculator, Plus, BadgeCheck, Check } from "lucide-react";
import { getProjectById, fmtCurrency } from "./mockData";
import { listVendors } from "../../api/vendors";
import { listConstructionTasks } from "../../api/construction-tasks";
import type { Vendor, Task } from "./types";

const statusStyles: Record<string, { badge: string; label: string }> = {
  Awarded: { badge: "bg-blue-100 text-blue-700", label: "Awarded" },
  Active: { badge: "bg-green-100 text-green-700", label: "Active" },
  Completed: { badge: "bg-gray-100 text-gray-600", label: "Completed" },
  Terminated: { badge: "bg-red-100 text-red-700", label: "Terminated" },
};

export function ResourceDetailPage() {
  // This route also declares `:resourceId`; keep the page parameter aligned
  // with the router so project contractor details resolve correctly.
  const { id, resourceId } = useParams<{ id: string; resourceId: string }>();
  const projectId = id;
  const navigate = useNavigate();
  const project = getProjectById(projectId!);
  const [vendor, setVendor] = useState<Vendor | null>(null);
  const [loading, setLoading] = useState(true);
  const [projectTasks, setProjectTasks] = useState<Task[]>([]);

  const [skilledCount, setSkilledCount] = useState(0);
  const [skilledDays, setSkilledDays] = useState(0);
  const [skilledRate, setSkilledRate] = useState(0);
  const [unskilledCount, setUnskilledCount] = useState(0);
  const [unskilledDays, setUnskilledDays] = useState(0);
  const [unskilledRate, setUnskilledRate] = useState(0);
  const [margin, setMargin] = useState(30);
  const [result, setResult] = useState<{
    expectedCost: number;
    quotedCost: number;
    ratio: number;
    verdict: "within" | "slightly-over" | "significantly-over";
  } | null>(null);
  const [selectedWPs, setSelectedWPs] = useState<string[]>([]);
  const [, setTick] = useState(0);

  useEffect(() => {
    if (!projectId) return;
    let active = true;
    setLoading(true);
    listVendors(projectId)
      .then((vs) => {
        if (!active) return;
        const v = vs.find((x) => x.id === resourceId) ?? null;
        setVendor(v);
        if (v) {
          setSkilledCount(v.skilledCount ?? 0);
          setSkilledDays(v.skilledDays ?? 0);
          setSkilledRate(v.skilledRate ?? 0);
          setUnskilledCount(v.unskilledCount ?? 0);
          setUnskilledDays(v.unskilledDays ?? 0);
          setUnskilledRate(v.unskilledRate ?? 0);
          setMargin(v.vendorMargin ?? 30);
        }
      })
      .catch(() => {
        if (active) setVendor(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    listConstructionTasks(projectId)
      .then((d) => {
        if (active) setProjectTasks(d);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [projectId, resourceId]);

  if (loading) {
    return (
      <div style={{ backgroundColor: "#F7F8FA" }} className="min-h-screen p-6 flex items-center justify-center">
        <p className="text-sm text-gray-500">Loading contractor...</p>
      </div>
    );
  }

  if (!vendor) {
    return (
      <div style={{ backgroundColor: "#F7F8FA" }} className="min-h-screen p-6 flex items-center justify-center">
        <div className="text-center text-gray-400">
          <Briefcase className="w-16 h-16 mx-auto mb-4 opacity-50" />
          <p className="text-xl font-medium">Resource not found</p>
          <p className="text-sm">The resource you're looking for doesn't exist in this project.</p>
          <div className="flex items-center justify-center gap-3 mt-4">
            <button
              onClick={() => navigate(`/apps/construction/projects/${projectId}/resources`)}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium border"
              style={{ borderColor: "#E2E8F0", backgroundColor: "white", color: "#374151" }}
            >
              <ArrowLeft className="w-4 h-4" />
              Back to Resources
            </button>
            <button
              onClick={() => navigate(`/apps/construction/projects/${projectId}/resources`)}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium text-white"
              style={{ backgroundColor: "#E8973A" }}
            >
              <Plus className="w-4 h-4" />
              Create Resource
            </button>
          </div>
        </div>
      </div>
    );
  }

  const tasks = projectTasks.filter(t => t.vendorId === resourceId);
  const workPackages = tasks.filter(t => t.level === 4);

  function handleCalculate() {
    const skilledLabor = skilledCount * skilledDays * skilledRate;
    const unskilledLabor = unskilledCount * unskilledDays * unskilledRate;
    const expectedCost = (skilledLabor + unskilledLabor) * (1 + margin / 100);
    const quotedCost = vendor?.contractSum ?? 0;
    const ratio = quotedCost / expectedCost;
    let verdict: "within" | "slightly-over" | "significantly-over";
    if (ratio <= 1.1) verdict = "within";
    else if (ratio <= 1.25) verdict = "slightly-over";
    else verdict = "significantly-over";
    setResult({ expectedCost, quotedCost, ratio, verdict });
  }

  const verdictConfig = {
    within: {
      icon: <CheckCircle className="w-5 h-5 text-green-600" />,
      label: "Within Range",
      desc: "Quoted cost is within acceptable market range",
      bg: "bg-green-50",
      border: "border-green-200",
      text: "text-green-800",
    },
    "slightly-over": {
      icon: <AlertTriangle className="w-5 h-5 text-amber-600" />,
      label: "Slightly Over",
      desc: "Quoted cost is moderately above market estimate",
      bg: "bg-amber-50",
      border: "border-amber-200",
      text: "text-amber-800",
    },
    "significantly-over": {
      icon: <XCircle className="w-5 h-5 text-red-600" />,
      label: "Significantly Over",
      desc: "Quoted cost exceeds market estimate by a wide margin",
      bg: "bg-red-50",
      border: "border-red-200",
      text: "text-red-800",
    },
  };

  const certifiedPct = 0.85;
  const paidPct = 0.75;
  const certified = vendor.contractSum * certifiedPct;
  const paid = vendor.contractSum * paidPct;
  const balance = vendor.contractSum - paid;

  return (
    <div style={{ backgroundColor: "#F7F8FA" }} className="min-h-screen p-6">
      {/* Back + Header */}
      <div className="flex items-center justify-between mb-6">
        <div className="flex items-center gap-4">
          <button
            onClick={() => navigate(`/apps/construction/projects/${projectId}/resources`)}
            className="w-9 h-9 rounded-lg flex items-center justify-center border"
            style={{ borderColor: "#E2E8F0", backgroundColor: "white" }}
          >
            <ArrowLeft className="w-4 h-4 text-gray-500" />
          </button>
          <div>
            <div className="flex items-center gap-3">
              <h1 className="text-xl font-bold text-gray-900">{vendor.name}</h1>
              <span className={`px-2 py-0.5 rounded text-xs font-medium ${statusStyles[vendor.status]?.badge}`}>
                {statusStyles[vendor.status]?.label}
              </span>
              {vendor.isNominated && (
                <span className="px-2 py-0.5 rounded text-xs font-medium bg-amber-100 text-amber-700">
                  Nominated by HAUZ
                </span>
              )}
            </div>
            <p className="text-sm text-gray-500">Project: {project?.name || projectId}</p>
          </div>
        </div>
        {!vendor.isNominated && (
          <button
            onClick={() => {
              vendor.isNominated = true;
              vendor.contractType = "Nominated Subcontractor";
              setTick(t => t + 1);
            }}
            className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium text-white"
            style={{ backgroundColor: "#E8973A" }}
          >
            <BadgeCheck className="w-4 h-4" />
            Nominate as Subcontractor
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left Column — Info + Work Packages */}
        <div className="lg:col-span-2 space-y-6">
          {/* Vendor Info Card */}
          <div className="rounded-xl border p-5" style={{ borderColor: "#E2E8F0", backgroundColor: "white" }}>
            <h2 className="text-base font-bold text-gray-900 mb-4">Resource Information</h2>
            <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
              <div>
                <p className="text-xs text-gray-500 mb-0.5">Trade</p>
                <p className="text-sm font-medium text-gray-900">{vendor.trade}</p>
              </div>
              <div>
                <p className="text-xs text-gray-500 mb-0.5">Contract Type</p>
                <p className="text-sm font-medium text-gray-900">{vendor.contractType}</p>
              </div>
              <div>
                <p className="text-xs text-gray-500 mb-0.5">Contact Person</p>
                <p className="text-sm font-medium text-gray-900">{vendor.contactPerson || "—"}</p>
              </div>
              <div>
                <p className="text-xs text-gray-500 mb-0.5">Email</p>
                <p className="text-sm font-medium text-gray-900 break-all">{vendor.email || "—"}</p>
              </div>
              <div>
                <p className="text-xs text-gray-500 mb-0.5">Phone</p>
                <p className="text-sm font-medium text-gray-900">{vendor.phone || "—"}</p>
              </div>
              <div>
                <p className="text-xs text-gray-500 mb-0.5">Address</p>
                <p className="text-sm font-medium text-gray-900">{vendor.address || "—"}</p>
              </div>
              <div>
                <p className="text-xs text-gray-500 mb-0.5">Block / Section Assignment</p>
                <p className="text-sm font-medium text-gray-900">{vendor.blockAssignment || "—"}</p>
              </div>
              <div>
                <p className="text-xs text-gray-500 mb-0.5">Contract Sum</p>
                <p className="text-sm font-semibold" style={{ color: "#E8973A" }}>{fmtCurrency(vendor.contractSum)}</p>
              </div>
              <div>
                <p className="text-xs text-gray-500 mb-0.5">Skilled Workers</p>
                <p className="text-sm font-medium text-gray-900">{vendor.skilledCount}</p>
              </div>
              <div>
                <p className="text-xs text-gray-500 mb-0.5">Unskilled Workers</p>
                <p className="text-sm font-medium text-gray-900">{vendor.unskilledCount}</p>
              </div>
              <div>
                <p className="text-xs text-gray-500 mb-0.5">Man-days Estimate</p>
                <p className="text-sm font-medium text-gray-900">{formatNumberByGeneralSettings(vendor.mandaysEstimate)}</p>
              </div>
            </div>
          </div>

          {/* Assigned Work Packages */}
          <div className="rounded-xl border p-5" style={{ borderColor: "#E2E8F0", backgroundColor: "white" }}>
            <div className="flex items-center gap-2 mb-4">
              <Briefcase className="w-4 h-4" style={{ color: "#E8973A" }} />
              <h2 className="text-base font-bold text-gray-900">Assigned Work Packages</h2>
              <span className="px-2 py-0.5 rounded text-xs font-medium" style={{ backgroundColor: "#F7F8FA", color: "#E8973A" }}>
                {workPackages.length}
              </span>
            </div>
            {workPackages.length === 0 ? (
              <p className="text-sm text-gray-400 py-4 text-center">No work packages assigned</p>
            ) : (
              <div className="space-y-2">
                {workPackages.map(wp => (
                  <div
                    key={wp.id}
                    className="flex items-center justify-between px-4 py-3 rounded-lg text-sm"
                    style={{ backgroundColor: "#F7F8FA" }}
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-2 h-2 rounded-full" style={{ backgroundColor: "#E8973A" }} />
                      <span className="font-medium text-gray-900">{wp.name}</span>
                    </div>
                    <span className="text-gray-400 text-xs">{wp.id}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Available Work Packages */}
          {(() => {
            const allTasks = projectTasks;
            const availableWPs = allTasks.filter(t => t.level === 4 && !vendor.assignedWorkPackages.includes(t.id));
            if (availableWPs.length === 0) return null;
            return (
              <div className="rounded-xl border p-5" style={{ borderColor: "#E2E8F0", backgroundColor: "white" }}>
                <div className="flex items-center gap-2 mb-4">
                  <Briefcase className="w-4 h-4" style={{ color: "#E8973A" }} />
                  <h2 className="text-base font-bold text-gray-900">Available Work Packages</h2>
                </div>
                <div className="space-y-2 mb-3">
                  {availableWPs.map(wp => (
                    <label
                      key={wp.id}
                      className="flex items-center gap-3 px-3 py-2 rounded-lg text-sm cursor-pointer"
                      style={{ backgroundColor: selectedWPs.includes(wp.id) ? "#FFF5E6" : "#F7F8FA" }}
                    >
                      <input
                        type="checkbox"
                        checked={selectedWPs.includes(wp.id)}
                        onChange={() =>
                          setSelectedWPs(prev =>
                            prev.includes(wp.id) ? prev.filter(x => x !== wp.id) : [...prev, wp.id]
                          )
                        }
                        className="rounded"
                        style={{ accentColor: "#E8973A" }}
                      />
                      <div className="flex items-center gap-2 flex-1">
                        <div className="w-2 h-2 rounded-full" style={{ backgroundColor: "#E8973A" }} />
                        <span className="font-medium text-gray-900">{wp.name}</span>
                        <span className="text-gray-400 text-xs ml-auto">{wp.id}</span>
                      </div>
                    </label>
                  ))}
                </div>
                {selectedWPs.length > 0 && (
                  <button
                    onClick={() => {
                      vendor.assignedWorkPackages.push(...selectedWPs);
                      setSelectedWPs([]);
                      setTick(t => t + 1);
                    }}
                    className="w-full py-2 rounded-lg text-sm font-medium text-white flex items-center justify-center gap-2"
                    style={{ backgroundColor: "#E8973A" }}
                  >
                    <Check className="w-4 h-4" />
                    Assign {selectedWPs.length} Work Package{selectedWPs.length > 1 ? "s" : ""}
                  </button>
                )}
              </div>
            );
          })()}
        </div>

        {/* Right Column — Calculator + Contract Summary */}
        <div className="space-y-6">
          {/* Rate Benchmarking Calculator */}
          <div className="rounded-xl border p-5" style={{ borderColor: "#E2E8F0", backgroundColor: "white" }}>
            <div className="flex items-center gap-2 mb-4">
              <Calculator className="w-4 h-4" style={{ color: "#E8973A" }} />
              <h2 className="text-base font-bold text-gray-900">Rate Benchmarking</h2>
            </div>
            <div className="space-y-3">
              <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider">Skilled Labour</p>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-xs text-gray-500 mb-0.5">Workers</label>
                  <input
                    type="number" value={skilledCount}
                    onChange={e => setSkilledCount(Number(e.target.value))}
                    className="w-full px-2 py-1.5 rounded-lg border text-sm"
                    style={{ borderColor: "#E2E8F0", backgroundColor: "#F7F8FA" }}
                  />
                </div>
                <div>
                  <label className="block text-xs text-gray-500 mb-0.5">Days</label>
                  <input
                    type="number" value={skilledDays}
                    onChange={e => setSkilledDays(Number(e.target.value))}
                    className="w-full px-2 py-1.5 rounded-lg border text-sm"
                    style={{ borderColor: "#E2E8F0", backgroundColor: "#F7F8FA" }}
                  />
                </div>
                <div>
                  <label className="block text-xs text-gray-500 mb-0.5">Rate ({getCurrencySymbol()}/day)</label>
                  <input
                    type="number" value={skilledRate}
                    onChange={e => setSkilledRate(Number(e.target.value))}
                    className="w-full px-2 py-1.5 rounded-lg border text-sm"
                    style={{ borderColor: "#E2E8F0", backgroundColor: "#F7F8FA" }}
                  />
                </div>
              </div>
              <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider pt-2">Unskilled Labour</p>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-xs text-gray-500 mb-0.5">Workers</label>
                  <input
                    type="number" value={unskilledCount}
                    onChange={e => setUnskilledCount(Number(e.target.value))}
                    className="w-full px-2 py-1.5 rounded-lg border text-sm"
                    style={{ borderColor: "#E2E8F0", backgroundColor: "#F7F8FA" }}
                  />
                </div>
                <div>
                  <label className="block text-xs text-gray-500 mb-0.5">Days</label>
                  <input
                    type="number" value={unskilledDays}
                    onChange={e => setUnskilledDays(Number(e.target.value))}
                    className="w-full px-2 py-1.5 rounded-lg border text-sm"
                    style={{ borderColor: "#E2E8F0", backgroundColor: "#F7F8FA" }}
                  />
                </div>
                <div>
                  <label className="block text-xs text-gray-500 mb-0.5">Rate ({getCurrencySymbol()}/day)</label>
                  <input
                    type="number" value={unskilledRate}
                    onChange={e => setUnskilledRate(Number(e.target.value))}
                    className="w-full px-2 py-1.5 rounded-lg border text-sm"
                    style={{ borderColor: "#E2E8F0", backgroundColor: "#F7F8FA" }}
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs text-gray-500 mb-0.5">Resource Margin (%)</label>
                <input
                  type="number" value={margin}
                  onChange={e => setMargin(Number(e.target.value))}
                  className="w-full px-2 py-1.5 rounded-lg border text-sm"
                  style={{ borderColor: "#E2E8F0", backgroundColor: "#F7F8FA" }}
                />
              </div>
              <button
                onClick={handleCalculate}
                className="w-full py-2 rounded-lg text-sm font-medium text-white"
                style={{ backgroundColor: "#E8973A" }}
              >
                Calculate
              </button>
            </div>

            {/* Results */}
            {result && (
              <div className="mt-4 pt-4 border-t space-y-3" style={{ borderColor: "#E2E8F0" }}>
                <div className="flex items-center justify-between text-sm">
                  <span className="text-gray-500">Expected Cost</span>
                  <span className="font-semibold text-gray-900">{fmtCurrency(Math.round(result.expectedCost))}</span>
                </div>
                <div className="flex items-center justify-between text-sm">
                  <span className="text-gray-500">Quoted Cost</span>
                  <span className="font-semibold text-gray-900">{fmtCurrency(result.quotedCost)}</span>
                </div>
                <div className="flex items-center justify-between text-sm">
                  <span className="text-gray-500">Ratio (Quoted / Expected)</span>
                  <span className="font-medium text-gray-900">{(result.ratio * 100).toFixed(1)}%</span>
                </div>
                <div
                  className={`mt-3 p-3 rounded-lg border ${verdictConfig[result.verdict].bg} ${verdictConfig[result.verdict].border}`}
                >
                  <div className="flex items-center gap-2">
                    {verdictConfig[result.verdict].icon}
                    <div>
                      <p className={`text-sm font-semibold ${verdictConfig[result.verdict].text}`}>
                        {verdictConfig[result.verdict].label}
                      </p>
                      <p className={`text-xs ${verdictConfig[result.verdict].text} opacity-75`}>
                        {verdictConfig[result.verdict].desc}
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Contract Summary */}
          <div className="rounded-xl border p-5" style={{ borderColor: "#E2E8F0", backgroundColor: "white" }}>
            <div className="flex items-center gap-2 mb-4">
              <DollarSign className="w-4 h-4" style={{ color: "#E8973A" }} />
              <h2 className="text-base font-bold text-gray-900">Contract Summary</h2>
            </div>
            <div className="space-y-3">
              <div className="flex items-center justify-between text-sm">
                <span className="text-gray-500">Contract Sum (Budget)</span>
                <span className="font-semibold text-gray-900">{fmtCurrency(vendor.contractSum)}</span>
              </div>
              <div className="flex items-center justify-between text-sm">
                <span className="text-gray-500">Certified to Date</span>
                <span className="font-medium text-blue-600">{fmtCurrency(Math.round(certified))}</span>
              </div>
              <div className="flex items-center justify-between text-sm">
                <span className="text-gray-500">Paid to Date</span>
                <span className="font-medium text-green-600">{fmtCurrency(Math.round(paid))}</span>
              </div>
              <div className="pt-3 border-t flex items-center justify-between text-sm" style={{ borderColor: "#E2E8F0" }}>
                <span className="font-medium text-gray-700">Outstanding Balance</span>
                <span className="font-bold" style={{ color: "#E8973A" }}>{fmtCurrency(Math.round(balance))}</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
