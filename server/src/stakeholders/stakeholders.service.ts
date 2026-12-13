import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AdminExtrasService } from '../admin-extras/admin-extras.service';
import { TenancyService } from '../tenancy/tenancy.service';

@Injectable()
export class StakeholdersService {
    constructor(private prisma: PrismaService, private admin: AdminExtrasService, private tenancy: TenancyService) { }

    async findAll(projectId?: string) {
        if (projectId) await this.tenancy.assertProjectAccess(projectId, false, false);
        const projectIds = projectId ? [projectId] : await this.tenancy.accessibleProjectIds(false);
        return this.prisma.stakeholder.findMany({
            where: { projectId: { in: projectIds } },
            orderBy: { name: 'asc' },
        });
    }

    async findOne(id: string) {
        const record = await this.prisma.stakeholder.findUniqueOrThrow({ where: { id } });
        await this.tenancy.assertProjectAccess(record.projectId, false, false);
        return record;
    }

    async create(data: any) {
        await this.tenancy.assertProjectAccess(String(data?.projectId ?? ''), true);
        return this.prisma.stakeholder.create({ data });
    }

    async update(id: string, data: any) {
        const current = await this.findOne(id);
        await this.tenancy.assertProjectAccess(current.projectId, true);
        const { projectId: _ignored, ...safeData } = data ?? {};
        return this.prisma.stakeholder.update({ where: { id }, data: safeData });
    }

    async remove(id: string) {
        const current = await this.findOne(id);
        await this.tenancy.assertProjectAccess(current.projectId, true);
        return this.prisma.stakeholder.delete({ where: { id } });
    }

    async invite(id: string) {
        const partner = await this.findOne(id);
        await this.tenancy.assertProjectAccess(partner.projectId, true);
        if (!partner.isPartner || !partner.email) throw new BadRequestException('Partner name and email are required before inviting.');
        const project = await this.prisma.project.findUnique({ where: { id: partner.projectId }, select: { ownerCompanyId: true } });
        if (!project?.ownerCompanyId) throw new BadRequestException('The project is not assigned to a company.');
        await this.prisma.appRole.upsert({
            where: { companyId_name: { companyId: project.ownerCompanyId, name: 'Project Partner' } },
            create: { companyId: project.ownerCompanyId, name: 'Project Partner', description: 'External consortium project partner', appScope: ['ess'] },
            update: {},
        });
        const invited = await this.admin.inviteUser({ email: partner.email, name: partner.name, role: 'Project Partner', assignedApps: ['ess'], department: partner.organization }, project.ownerCompanyId);
        const updated = await this.prisma.stakeholder.update({ where: { id }, data: { inviteStatus: 'invited', invitedAt: new Date(), partnerUserId: invited.id } });
        return { ...updated, activationLink: invited.activationLink };
    }

    async partnerWorkspace(email: string) {
        const assignments = await this.prisma.stakeholder.findMany({ where: { isPartner: true, email: { equals: email, mode: 'insensitive' } }, orderBy: { createdAt: 'desc' } });
        const projectIds = Array.from(new Set(assignments.map((item) => item.projectId)));
        const [projects, attendance, communications] = await Promise.all([
            this.prisma.project.findMany({ where: { id: { in: projectIds } }, select: { id: true, name: true, status: true, location: true, startDate: true, endDate: true } }),
            this.prisma.attendanceRecord.findMany({ where: { partnerId: { in: assignments.map((item) => item.id) } }, orderBy: { date: 'desc' } }),
            this.prisma.communicationLog.findMany({ where: { partnerId: { in: assignments.map((item) => item.id) } }, orderBy: { createdAt: 'asc' } }),
        ]);
        return { assignments, projects, attendance, communications };
    }
}
