import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { from, Observable, switchMap } from 'rxjs';
import { TenancyService } from './tenancy.service';

@Injectable()
export class TenantContextInterceptor implements NestInterceptor {
  constructor(private readonly tenancy: TenancyService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<any>();
    const user = request?.user;
    const role = String(user?.role ?? '').toLowerCase();
    if (!user || role === 'platform_admin' || request?.serviceClient) {
      return next.handle();
    }

    return from(this.tenancy.companyId(request)).pipe(
      switchMap((companyId) => new Observable((subscriber) =>
        this.tenancy.runWithCompany(companyId, () => next.handle().subscribe(subscriber)),
      )),
    );
  }
}
