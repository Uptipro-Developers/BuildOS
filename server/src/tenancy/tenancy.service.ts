import { ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AsyncLocalStorage } from 'node:async_hooks';

interface TenantContext { companyId: string }

@Injectable()
export class TenancyService {
  private readonly context = new AsyncLocalStorage<TenantContext>();

  constructor(private readonly prisma: PrismaService) {}

  async companyIdForUser(userId: string): Promise<string> {
    if (!userId) throw new UnauthorizedException('Authentication required');
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { companyId: true } });
    if (!user?.companyId) throw new ForbiddenException('Your account is not assigned to a company');
    return user.companyId;
  }

  userId(req: any): string { return String(req?.user?.sub ?? req?.user?.id ?? ''); }
  companyId(req: any): Promise<string> { return this.companyIdForUser(this.userId(req)); }
  currentCompanyId(): string | undefined { return this.context.getStore()?.companyId; }
  runWithCompany<T>(companyId: string, callback: () => T): T {
    return this.context.run({ companyId }, callback);
  }
  settingsKey(base = 'admin-settings'): string {
    const companyId = this.currentCompanyId();
    return companyId ? `${base}:${companyId}` : base;
  }

  async accessibleProjectIds(includeShared = true): Promise<string[]> {
    const companyId = this.currentCompanyId() || 'company_default';
    const projects = await this.prisma.project.findMany({
      where: {
        OR: [
          { ownerCompanyId: companyId },
          ...(includeShared ? [{ companyShares: { some: { receivingCompanyId: companyId, status: 'active' } } }] : []),
        ],
      },
      select: { id: true },
    });
    return projects.map((project) => project.id);
  }

  async assertProjectAccess(projectId: string, edit = false, allowSharedView = true): Promise<void> {
    const companyId = this.currentCompanyId() || 'company_default';
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: {
        ownerCompanyId: true,
        companyShares: {
          where: { receivingCompanyId: companyId, status: 'active' },
          select: { id: true },
        },
      },
    });
    if (!project) throw new ForbiddenException('Project not found');
    if (project.ownerCompanyId === companyId) return;
    if (!edit && allowSharedView && project.companyShares.length > 0) return;
    throw new ForbiddenException(edit
      ? 'Projects shared with your company are view-only'
      : 'This project is not available to your company');
  }
}
