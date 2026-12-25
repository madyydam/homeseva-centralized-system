import { Controller, Get, Param, UseGuards, Req, ForbiddenException } from '@nestjs/common';
import { EmployeesService } from './employees.service';
import { AuthGuard } from '../common/guards/auth.guard';
import { PermissionsGuard } from '../common/guards/permissions.guard';
import { RequirePermission } from '../common/decorators/require-permission.decorator';

@Controller('employees')
@UseGuards(AuthGuard, PermissionsGuard)
export class EmployeesController {
  constructor(private readonly employeesService: EmployeesService) {}

  @Get('business/:businessId')
  @RequirePermission('employee.view')
  getByBusiness(
    @Param('businessId') businessId: string,
    @Req() req: { user: { businessId?: string | null; isSuperAdmin?: boolean } },
  ) {
    if (!req.user.isSuperAdmin && req.user.businessId !== businessId) {
      throw new ForbiddenException('Cross-tenant employee access denied');
    }
    return this.employeesService.findByBusiness(businessId);
  }
}

