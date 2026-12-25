import { Controller, Get, Post, Body, Param, UseGuards, Req, BadRequestException } from '@nestjs/common';
import { BackupService } from './backup.service';
import { AuthGuard } from '../common/guards/auth.guard';
import { PermissionsGuard } from '../common/guards/permissions.guard';
import { RequirePermission } from '../common/decorators/require-permission.decorator';

@Controller('backup')
@UseGuards(AuthGuard, PermissionsGuard)
export class BackupController {
  constructor(private readonly backupService: BackupService) {}

  /** List businesses with their latest backup package info (BK-1) */
  @Get('packages')
  @RequirePermission('backup.view')
  listPackages() {
    return this.backupService.listPackages();
  }

  /** Trigger a backup job for selected businesses (BK-3, BK-4) */
  @Post('jobs')
  @RequirePermission('backup.create')
  triggerBackup(
    @Body() body: { businessIds: string[] },
    @Req() req: { user: { sub: string } },
  ) {
    if (!Array.isArray(body?.businessIds) || body.businessIds.length === 0) {
      throw new BadRequestException('businessIds must be a non-empty array');
    }
    return this.backupService.triggerBackup(body.businessIds, req.user.sub);
  }

  /** Check job status */
  @Get('jobs/:jobId')
  @RequirePermission('backup.view')
  getJobStatus(@Param('jobId') jobId: string) {
    return this.backupService.getJobStatus(jobId);
  }
}

