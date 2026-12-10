import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class CompaniesService {
  constructor(private readonly prisma: PrismaService) {}

  async me(userId: string) {
    return this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        companyRole: true,
        company: { select: { id: true, companyCode: true, name: true, email: true, phone: true, address: true, status: true } },
      },
    });
  }

  async directory(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { companyId: true } });
    return this.prisma.company.findMany({
      where: { status: 'active', ...(user?.companyId ? { id: { not: user.companyId } } : {}) },
      select: { id: true, companyCode: true, name: true, email: true, phone: true },
      orderBy: { name: 'asc' },
    });
  }
}
