import { apiFetch } from './client';
import type { ProjectContractor } from '../pages/construction/types';

function mapProjectContractor(v: any): ProjectContractor {
    return {
        id: v.id,
        projectId: v.projectId ?? '',
        name: v.name,
        trade: v.trade,
        contractType: v.contractType ?? 'Labor-only',
        isNominated: v.isNominated ?? false,
        contractSum: v.contractSum ?? 0,
        assignedWorkPackages: v.assignedWorkPackages ?? [],
        blockAssignment: v.blockAssignment ?? '',
        skilledCount: v.skilledCount ?? 0,
        unskilledCount: v.unskilledCount ?? 0,
        mandaysEstimate: v.mandaysEstimate ?? 0,
        status: v.status ?? 'Awarded',
        skilledDays: v.skilledDays ?? undefined,
        skilledRate: v.skilledRate ?? undefined,
        unskilledDays: v.unskilledDays ?? undefined,
        unskilledRate: v.unskilledRate ?? undefined,
        vendorMargin: v.vendorMargin ?? undefined,
        isMainContractor: v.isMainContractor ?? undefined,
        subcontractorIds: v.subcontractorIds ?? undefined,
        parentContractorId: v.parentContractorId ?? undefined,
        contactPerson: v.contactPerson ?? undefined,
        email: v.email ?? undefined,
        phone: v.phone ?? undefined,
        address: v.address ?? undefined,
        representatives: v.representatives ?? undefined,
    };
}

export async function listProjectContractors(projectId?: string): Promise<ProjectContractor[]> {
    const query = projectId ? `?projectId=${encodeURIComponent(projectId)}` : '';
    const data = await apiFetch<any[]>(`/vendors${query}`);
    return (data ?? []).map(mapProjectContractor);
}

export async function createProjectContractor(data: Record<string, any>): Promise<ProjectContractor> {
    const res = await apiFetch<any>('/vendors', { method: 'POST', body: JSON.stringify(data) });
    return mapProjectContractor(res);
}

export async function updateProjectContractor(id: string, data: Record<string, any>): Promise<ProjectContractor> {
    const res = await apiFetch<any>(`/vendors/${id}`, { method: 'PATCH', body: JSON.stringify(data) });
    return mapProjectContractor(res);
}

export async function deleteProjectContractor(id: string): Promise<void> {
    await apiFetch(`/vendors/${id}`, { method: 'DELETE' });
}

// Temporary aliases keep existing screens and stored `/vendors` API records
// operational while construction terminology migrates to Contractor.
export const listVendors = listProjectContractors;
export const createVendor = createProjectContractor;
export const updateVendor = updateProjectContractor;
export const deleteVendor = deleteProjectContractor;
