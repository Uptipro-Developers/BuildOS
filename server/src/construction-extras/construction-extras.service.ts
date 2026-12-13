import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { TenancyService } from '../tenancy/tenancy.service';

@Injectable()
export class ConstructionExtrasService {
    constructor(private prisma: PrismaService, private tenancy: TenancyService) { }

    private companyId() { return this.tenancy.currentCompanyId() || 'company_default'; }

    // ── Project Config (types + statuses), stored in the systemSetting KV store ──
    private async readSetting<T>(key: string, fallback: T): Promise<T> {
        const row = await this.prisma.systemSetting.findUnique({ where: { key: this.tenancy.settingsKey(key) } });
        return (row?.value as T) ?? fallback;
    }
    private async writeSetting(key: string, value: unknown): Promise<void> {
        const clean = JSON.parse(JSON.stringify(value ?? null));
        const scopedKey = this.tenancy.settingsKey(key);
        await this.prisma.systemSetting.upsert({
            where: { key: scopedKey },
            create: { key: scopedKey, value: clean },
            update: { value: clean },
        });
    }
    getProjectTypes() {
        return this.readSetting<any[]>('construction-project-types', []);
    }
    async saveProjectTypes(types: any[]) {
        const list = Array.isArray(types) ? types : [];
        await this.writeSetting('construction-project-types', list);
        return list;
    }
    getProjectStatuses() {
        return this.readSetting<any[]>('construction-project-statuses', []);
    }
    async saveProjectStatuses(statuses: any[]) {
        const list = Array.isArray(statuses) ? statuses : [];
        await this.writeSetting('construction-project-statuses', list);
        return list;
    }

    /**
     * Project roles and their permissions, from Construction › Settings.
     *
     * These lived only in React state, so adding a role, editing its
     * permissions or deleting one lasted until the next page refresh.
     */
    getProjectRoles() {
        return this.readSetting<any[]>('construction-project-roles', []);
    }
    async saveProjectRoles(roles: any[]) {
        const list = (Array.isArray(roles) ? roles : [])
            .filter((role) => role && String(role.id ?? '').trim())
            .map((role) => ({
                id: String(role.id),
                name: String(role.name ?? '').trim(),
                description: String(role.description ?? '').trim(),
                permissions: Array.isArray(role.permissions)
                    ? role.permissions.map((p: unknown) => String(p))
                    : [],
            }));
        await this.writeSetting('construction-project-roles', list);
        return list;
    }

    // ── Project Documents ──
    findAllDocs(projectId?: string) {
        return this.prisma.projectDocument.findMany({
            where: { companyId: this.companyId(), ...(projectId ? { projectId } : {}) },
            orderBy: { createdAt: 'desc' },
        });
    }
    findDoc(id: string) {
        return this.prisma.projectDocument.findFirstOrThrow({ where: { id, companyId: this.companyId() } });
    }
    async createDoc(data: any) {
        if (data?.projectId) await this.tenancy.assertProjectAccess(String(data.projectId), true);
        const { companyId: _ignored, ...safeData } = data ?? {};
        return this.prisma.projectDocument.create({ data: { ...safeData, companyId: this.companyId() } });
    }
    async updateDoc(id: string, data: any) {
        await this.findDoc(id);
        const { companyId: _ignoredCompany, projectId: _ignoredProject, ...safeData } = data ?? {};
        return this.prisma.projectDocument.update({ where: { id }, data: safeData });
    }
    async deleteDoc(id: string) {
        await this.findDoc(id);
        return this.prisma.projectDocument.delete({ where: { id } });
    }

    // ── Construction Approvals ──
    findAllApprovals(status?: string, projectId?: string) {
        return this.prisma.constructionApproval.findMany({
            where: {
                ...(status ? { status } : {}),
                ...(projectId ? { projectId } : {}),
                companyId: this.companyId(),
            },
            orderBy: { requestDate: 'desc' },
        });
    }
    findApproval(id: string) {
        return this.prisma.constructionApproval.findFirstOrThrow({ where: { id, companyId: this.companyId() } });
    }
    async createApproval(data: any) {
        if (data?.projectId) await this.tenancy.assertProjectAccess(String(data.projectId), true);
        const { companyId: _ignored, ...safeData } = data ?? {};
        return this.prisma.constructionApproval.create({ data: { ...safeData, companyId: this.companyId() } });
    }
    async updateApproval(id: string, data: any) {
        await this.findApproval(id);
        const { companyId: _ignoredCompany, projectId: _ignoredProject, ...safeData } = data ?? {};
        return this.prisma.constructionApproval.update({ where: { id }, data: safeData });
    }
    async deleteApproval(id: string) {
        await this.findApproval(id);
        return this.prisma.constructionApproval.delete({ where: { id } });
    }

    // ── Timelines ──
    findAllTimelines(projectId?: string) {
        return this.prisma.timeline.findMany({
            where: { companyId: this.companyId(), ...(projectId ? { projectId } : {}) },
            orderBy: { createdAt: 'desc' },
        });
    }
    findTimeline(id: string) {
        return this.prisma.timeline.findFirstOrThrow({ where: { id, companyId: this.companyId() } });
    }
    async createTimeline(data: any) {
        if (data?.projectId) await this.tenancy.assertProjectAccess(String(data.projectId), true);
        const { companyId: _ignored, ...safeData } = data ?? {};
        return this.prisma.timeline.create({ data: { ...safeData, companyId: this.companyId() } });
    }
    async updateTimeline(id: string, data: any) {
        await this.findTimeline(id);
        const { companyId: _ignoredCompany, projectId: _ignoredProject, ...safeData } = data ?? {};
        return this.prisma.timeline.update({ where: { id }, data: safeData });
    }
    async deleteTimeline(id: string) {
        await this.findTimeline(id);
        return this.prisma.timeline.delete({ where: { id } });
    }
}
