import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { MailQueueService } from '../queue/mail-queue.service';
import { NotificationService } from '../notifications/notification.service';

/**
 * Central contractor application policy. Until subscription plans are enabled,
 * a linked contractor receives every operational module. Admin stays the
 * control plane and is intentionally never granted by this policy.
 */
export const DEFAULT_CONTRACTOR_APPS = [
  'construction', 'finance', 'hr', 'procurement', 'storefront', 'ess',
] as const;

@Injectable()
export class ContractorAccessService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mailQueue: MailQueueService,
    private readonly notifications: NotificationService,
  ) {}

  async profileForUser(userId?: string) {
    if (!userId) return null;
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { id: true, email: true } });
    if (!user?.email) return null;
    return this.prisma.vendor.findFirst({ where: { email: { equals: user.email, mode: 'insensitive' } } });
  }

  moduleAccess(profile: { moduleAccess?: string[] | null; subscriptionStatus?: string | null }) {
    // `not_configured` is the launch state: all operational modules are open.
    // Once subscriptions are introduced, an explicit list becomes the gate.
    if (profile.subscriptionStatus === 'active' && profile.moduleAccess?.length) return profile.moduleAccess;
    return [...DEFAULT_CONTRACTOR_APPS];
  }

  async accessType(userId: string | undefined, projectId: string): Promise<'Owned' | 'Shared' | null> {
    const contractor = await this.profileForUser(userId);
    if (!contractor) return null;
    const project = await this.prisma.project.findUnique({ where: { id: projectId }, select: { ownerContractorId: true } });
    if (!project) throw new NotFoundException('Project not found');
    if (project.ownerContractorId === contractor.id) return 'Owned';
    const share = await this.prisma.projectContractorShare.findFirst({
      where: { projectId, contractorId: contractor.id, status: 'active' }, select: { id: true },
    });
    return share ? 'Shared' : null;
  }

  async assertCanManage(userId: string | undefined, projectId: string) {
    const contractor = await this.profileForUser(userId);
    if (!contractor) return false;
    if ((await this.accessType(userId, projectId)) !== 'Owned') {
      throw new ForbiddenException('Shared projects are view-only; only the owning contractor can change this project');
    }
    return true;
  }

  async allowedTaskIds(userId: string | undefined, projectId: string): Promise<string[] | null> {
    const contractor = await this.profileForUser(userId);
    if (!contractor) return null;
    if ((await this.accessType(userId, projectId)) === 'Owned') return null;
    const share = await this.prisma.projectContractorShare.findUnique({
      where: { projectId_contractorId: { projectId, contractorId: contractor.id } },
      select: { taskIds: true, status: true },
    });
    if (!share || share.status !== 'active') throw new ForbiddenException('This project has not been shared with you');
    return share.taskIds;
  }

  async syncProjectShares(projectId: string, rawTasks: any[] = []) {
    const tasks = Array.isArray(rawTasks) ? rawTasks : [];
    const assignments = new Map<string, string[]>();
    for (const task of tasks) {
      const taskId = String(task?.id ?? '').trim();
      if (!taskId || (!task?.plannedStart && !task?.plannedEnd)) continue;
      const contractorIds = [task?.vendorId, ...(Array.isArray(task?.subVendorIds) ? task.subVendorIds : [])]
        .map(String).filter(Boolean);
      for (const contractorId of contractorIds) {
        const ids = assignments.get(contractorId) ?? [];
        if (!ids.includes(taskId)) ids.push(taskId);
        assignments.set(contractorId, ids);
      }
    }

    const existing = await this.prisma.projectContractorShare.findMany({ where: { projectId } });
    const project = await this.prisma.project.findUnique({ where: { id: projectId }, select: { name: true } });
    for (const [contractorId, taskIds] of assignments) {
      const previous = existing.find((share) => share.contractorId === contractorId);
      await this.prisma.projectContractorShare.upsert({
        where: { projectId_contractorId: { projectId, contractorId } },
        create: { projectId, contractorId, taskIds, status: 'active' },
        update: { taskIds, status: 'active' },
      });
      if (!previous || previous.status !== 'active') await this.notifyShare(contractorId, projectId, project?.name ?? 'Project');
    }
    const activeIds = [...assignments.keys()];
    await this.prisma.projectContractorShare.updateMany({
      where: { projectId, ...(activeIds.length ? { contractorId: { notIn: activeIds } } : {}) },
      data: { status: 'revoked', taskIds: [] },
    });
  }

  private async notifyShare(contractorId: string, projectId: string, projectName: string) {
    const contractor = await this.prisma.vendor.findUnique({ where: { id: contractorId }, select: { email: true, name: true } });
    if (!contractor?.email) return;
    const user = await this.prisma.user.findUnique({ where: { email: contractor.email }, select: { id: true } });
    if (user) await this.notifications.createNotification(user.id, 'contractor.project-shared', { projectName, projectId });
    await this.mailQueue.enqueueEmail({
      to: contractor.email,
      subject: `Project shared with you: ${projectName}`,
      text: `Hello ${contractor.name},\n\n${projectName} has been shared with you because you were assigned a scheduled task. Sign in to BuildOS to view the project and your assigned tasks.`,
    }).catch(() => undefined);
  }
}
