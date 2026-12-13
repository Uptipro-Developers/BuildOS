import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ResponsibilitiesService } from '../responsibilities/responsibilities.service';
import { ContractorAccessService } from '../contractor-access/contractor-access.service';

@Injectable()
export class ProjectsService {
    constructor(private prisma: PrismaService, private responsibilities: ResponsibilitiesService, private contractorAccess: ContractorAccessService) { }

    async findAll(status?: string, type?: string, userId?: string) {
        const companyId = await this.companyIdForUser(userId);
        if (companyId) {
            const projects = await this.prisma.project.findMany({
                where: {
                    OR: [
                        { ownerCompanyId: companyId },
                        { companyShares: { some: { receivingCompanyId: companyId, status: 'active' } } },
                    ],
                    ...(status ? { status: status as any } : {}),
                    ...(type ? { type: type as any } : {}),
                },
                include: {
                    ownerCompany: { select: { id: true, companyCode: true, name: true } },
                    companyShares: {
                        where: { status: 'active' },
                        include: { receivingCompany: { select: { id: true, companyCode: true, name: true } } },
                    },
                },
                orderBy: { createdAt: 'desc' },
            });
            return projects.map((project) => ({
                ...project,
                accessType: project.ownerCompanyId === companyId ? 'Owned' : 'SharedWithUs',
                isSharedByUs: project.ownerCompanyId === companyId && project.companyShares.length > 0,
                sharedWithCompanies: project.ownerCompanyId === companyId
                    ? project.companyShares.map((share) => share.receivingCompany)
                    : [],
                sharedTaskIds: project.ownerCompanyId === companyId
                    ? []
                    : project.companyShares.find((share) => share.receivingCompanyId === companyId)?.taskIds ?? [],
            }));
        }
        const contractor = await this.contractorAccess.profileForUser(userId);
        if (contractor) {
            const projects = await this.prisma.project.findMany({
                where: {
                    OR: [
                        { ownerContractorId: contractor.id },
                        { contractorShares: { some: { contractorId: contractor.id, status: 'active' } } },
                    ],
                    ...(status ? { status: status as any } : {}),
                    ...(type ? { type: type as any } : {}),
                },
                orderBy: { createdAt: 'desc' },
            });
            return projects.map((project) => ({
                ...project,
                accessType: project.ownerContractorId === contractor.id ? 'Owned' : 'Shared',
            }));
        }
        const projectIds = userId ? await this.responsibilities.allowedScopeIds(userId, 'construction', 'project', 'p_projects') : null;
        return this.prisma.project.findMany({
            where: {
                ...(projectIds ? { id: { in: projectIds } } : {}),
                ...(status ? { status: status as any } : {}),
                ...(type ? { type: type as any } : {}),
            },
            orderBy: { createdAt: 'desc' },
        });
    }

    async findOne(id: string, userId?: string) {
        const companyId = await this.companyIdForUser(userId);
        if (companyId) {
            const project = await this.prisma.project.findUniqueOrThrow({
                where: { id },
                include: {
                    ownerCompany: { select: { id: true, companyCode: true, name: true } },
                    companyShares: { where: { status: 'active' } },
                },
            });
            if (project.ownerCompanyId === companyId) return { ...project, accessType: 'Owned' };
            const share = project.companyShares.find((row) => row.receivingCompanyId === companyId);
            if (!share) throw new ForbiddenException('This project has not been shared with your company');
            return { ...project, accessType: 'SharedWithUs', sharedTaskIds: share.taskIds };
        }
        const contractor = await this.contractorAccess.profileForUser(userId);
        if (contractor) {
            const accessType = await this.contractorAccess.accessType(userId, id);
            if (!accessType) throw new ForbiddenException('This project has not been shared with you');
            const project = await this.prisma.project.findUniqueOrThrow({ where: { id } });
            return { ...project, accessType };
        }
        if (userId) await this.responsibilities.assertProcessAction(userId, 'construction', 'p_projects', 'view', 'project', id);
        return this.prisma.project.findUniqueOrThrow({ where: { id } });
    }

    async create(data: any, userId?: string) {
        const companyId = await this.companyIdForUser(userId);
        const contractor = await this.contractorAccess.profileForUser(userId);
        if (userId && !contractor) {
            await this.responsibilities.assertProcessAction(userId, 'construction', 'p_projects', 'create');
        }
        // Provide safe defaults for required, no-default columns so a partial
        // payload (e.g. from the construction module, which uses a richer
        // project shape) cannot crash with a Prisma validation 500.
        return this.prisma.project.create({
            data: {
                location: '',
                state: '',
                city: '',
                type: 'Commercial',
                manager: '',
                budget: 0,
                startDate: new Date(),
                endDate: new Date(),
                ...data,
                ...(companyId ? { ownerCompanyId: companyId } : {}),
                ...(contractor ? { ownerType: 'contractor', ownerContractorId: contractor.id } : {}),
            },
        });
    }

    async update(id: string, data: any, userId?: string) {
        const companyId = await this.companyIdForUser(userId);
        if (companyId) {
            const project = await this.prisma.project.findUniqueOrThrow({ where: { id }, select: { ownerCompanyId: true } });
            if (project.ownerCompanyId !== companyId) throw new ForbiddenException('Projects shared with your company are view-only');
            return this.prisma.project.update({ where: { id }, data });
        }
        const contractor = await this.contractorAccess.profileForUser(userId);
        if (contractor) await this.contractorAccess.assertCanManage(userId, id);
        else if (userId) await this.responsibilities.assertProcessAction(userId, 'construction', 'p_projects', 'edit', 'project', id);
        return this.prisma.project.update({ where: { id }, data });
    }

    async remove(id: string, userId?: string) {
        const companyId = await this.companyIdForUser(userId);
        if (companyId) {
            const project = await this.prisma.project.findUniqueOrThrow({ where: { id }, select: { ownerCompanyId: true } });
            if (project.ownerCompanyId !== companyId) throw new ForbiddenException('Projects shared with your company cannot be deleted');
            return this.prisma.project.delete({ where: { id } });
        }
        const contractor = await this.contractorAccess.profileForUser(userId);
        if (contractor) await this.contractorAccess.assertCanManage(userId, id);
        else if (userId) await this.responsibilities.assertProcessAction(userId, 'construction', 'p_projects', 'delete', 'project', id);
        return this.prisma.project.delete({ where: { id } });
    }

    async companyShares(projectId: string, userId?: string) {
        const companyId = await this.assertOwningCompany(projectId, userId);
        return this.prisma.projectCompanyShare.findMany({
            where: { projectId, sharingCompanyId: companyId },
            include: { receivingCompany: { select: { id: true, companyCode: true, name: true, email: true, phone: true } } },
            orderBy: { sharedAt: 'desc' },
        });
    }

    async shareWithCompany(projectId: string, body: any, userId?: string) {
        const sharingCompanyId = await this.assertOwningCompany(projectId, userId);
        const receivingCompanyId = String(body?.receivingCompanyId ?? '').trim();
        if (!receivingCompanyId) throw new BadRequestException('Receiving company is required');
        if (receivingCompanyId === sharingCompanyId) throw new BadRequestException('A company cannot share a project with itself');
        const receiving = await this.prisma.company.findFirst({ where: { id: receivingCompanyId, status: 'active' }, select: { id: true } });
        if (!receiving) throw new BadRequestException('Receiving company was not found or is inactive');
        const taskIds: string[] = Array.from(
            new Set<string>((Array.isArray(body?.taskIds) ? body.taskIds : []).map((value: unknown) => String(value)).filter(Boolean)),
        );
        if (taskIds.length === 0) throw new BadRequestException('Select at least one task to share');
        return this.prisma.projectCompanyShare.upsert({
            where: { projectId_receivingCompanyId: { projectId, receivingCompanyId } },
            create: { projectId, sharingCompanyId, receivingCompanyId, taskIds, status: 'active' },
            update: { taskIds, status: 'active', revokedAt: null },
            include: { receivingCompany: { select: { id: true, companyCode: true, name: true } } },
        });
    }

    async updateCompanyShare(projectId: string, shareId: string, body: any, userId?: string) {
        await this.assertOwningCompany(projectId, userId);
        const existing = await this.prisma.projectCompanyShare.findFirstOrThrow({ where: { id: shareId, projectId } });
        const status = body?.status === 'revoked' ? 'revoked' : 'active';
        const taskIds: string[] = body?.taskIds === undefined
            ? existing.taskIds
            : Array.from(new Set<string>((Array.isArray(body.taskIds) ? body.taskIds : []).map((value: unknown) => String(value)).filter(Boolean)));
        return this.prisma.projectCompanyShare.update({
            where: { id: shareId },
            data: { status, taskIds, revokedAt: status === 'revoked' ? new Date() : null },
        });
    }

    private async companyIdForUser(userId?: string) {
        if (!userId) return null;
        const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { companyId: true } });
        return user?.companyId ?? null;
    }

    private async assertOwningCompany(projectId: string, userId?: string) {
        const companyId = await this.companyIdForUser(userId);
        if (!companyId) throw new ForbiddenException('A company account is required');
        const project = await this.prisma.project.findUniqueOrThrow({ where: { id: projectId }, select: { ownerCompanyId: true } });
        if (project.ownerCompanyId !== companyId) throw new ForbiddenException('Only the owning company can share this project');
        return companyId;
    }
}
