import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class PaymentsService {
    constructor(private prisma: PrismaService) { }

    findAll(companyId: string, status?: string, type?: string) {
        return this.prisma.payment.findMany({
            where: {
                companyId,
                ...(status ? { status: status as any } : {}),
                ...(type ? { type: type as any } : {}),
            },
            orderBy: { date: 'desc' },
        });
    }

    findOne(id: string, companyId: string) {
        return this.prisma.payment.findFirstOrThrow({ where: { id, companyId } });
    }

    create(data: any, companyId: string) {
        const { companyId: _ignored, ...input } = data ?? {};
        return this.prisma.payment.create({ data: { ...input, companyId } });
    }

    async update(id: string, data: any, companyId: string) {
        const payment = await this.prisma.payment.findFirst({ where: { id, companyId }, select: { id: true } });
        if (!payment) throw new NotFoundException('Payment not found');
        const { companyId: _ignored, ...input } = data ?? {};
        return this.prisma.payment.update({ where: { id }, data: input });
    }

    async remove(id: string, companyId: string) {
        const payment = await this.prisma.payment.findFirst({ where: { id, companyId }, select: { id: true } });
        if (!payment) throw new NotFoundException('Payment not found');
        return this.prisma.payment.delete({ where: { id } });
    }
}
