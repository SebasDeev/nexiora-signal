import {
  BadRequestException,
  Body,
  Controller,
  Get,
  MaxFileSizeValidator,
  Param,
  ParseFilePipe,
  Patch,
  Post,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { FileInterceptor } from '@nestjs/platform-express';
import { Request } from 'express';
import { memoryStorage } from 'multer';
import { JwtAuthGuard } from '../auth/jwt/jwt.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { AddEvidenceDto } from './dto/add-evidence.dto';
import { AssignTechnicianDto } from './dto/assign-technician.dto';
import { CreateReportDto } from './dto/create-report.dto';
import { UpdateWorkDto } from './dto/update-work.dto';
import { ValidateReportDto } from './dto/validate-report.dto';
import { AuthenticatedUser, ReportsService } from './reports.service';
import { ReportMediaService, StoredReportMedia } from '../storage/report-media.service';

type AuthenticatedRequest = Request & { user: AuthenticatedUser };

const imageUploadOptions = {
  storage: memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_request: Request, file: Express.Multer.File, callback: (error: Error | null, acceptFile: boolean) => void) => {
    const isSupportedImage = ['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype);
    callback(
      isSupportedImage ? null : new BadRequestException('La imagen debe ser JPG, PNG o WEBP.'),
      isSupportedImage,
    );
  },
};

@Controller('reports')
export class ReportsController {
  constructor(
    private readonly reportsService: ReportsService,
    private readonly reportMedia: ReportMediaService,
  ) {}

  @Get()
  async findAll() {
    const reports = await this.reportsService.findAll();
    return Promise.all(reports.map((report) => this.withAccessibleMedia(report)));
  }

  @Get('mine')
  @UseGuards(JwtAuthGuard)
  async findMine(@Req() request: AuthenticatedRequest) {
    const reports = await this.reportsService.findMine(request.user);
    return Promise.all(reports.map((report) => this.withAccessibleMedia(report)));
  }

  @Post()
  @UseGuards(JwtAuthGuard)
  @UseInterceptors(FileInterceptor('image', imageUploadOptions))
  async create(
    @Body() dto: CreateReportDto,
    @Req() request: AuthenticatedRequest,
    @UploadedFile(
      new ParseFilePipe({
        fileIsRequired: false,
        validators: [new MaxFileSizeValidator({ maxSize: 5 * 1024 * 1024 })],
      }),
    )
    image?: Express.Multer.File,
  ) {
    let uploadedImage: StoredReportMedia | undefined;

    try {
      uploadedImage = image
        ? await this.reportMedia.upload(image, 'reports')
        : undefined;
      const report = await this.reportsService.create(
        dto,
        request.user.id,
        uploadedImage?.reference,
      );
      return this.withAccessibleMedia(report);
    } catch (error) {
      await this.reportMedia.remove(uploadedImage);
      throw error;
    }
  }

  @Patch(':id/validation')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.LEADER, UserRole.ADMIN)
  async validate(@Param('id') id: string, @Body() dto: ValidateReportDto) {
    return this.withAccessibleMedia(await this.reportsService.validate(id, dto));
  }

  @Patch(':id/assignment')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.LEADER, UserRole.ADMIN)
  async assign(@Param('id') id: string, @Body() dto: AssignTechnicianDto) {
    return this.withAccessibleMedia(
      await this.reportsService.assignTechnician(id, dto),
    );
  }

  @Patch(':id/work')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.TECHNICIAN, UserRole.ADMIN)
  async updateWork(
    @Param('id') id: string,
    @Body() dto: UpdateWorkDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.withAccessibleMedia(
      await this.reportsService.updateTechnicalWork(id, dto, request.user),
    );
  }

  @Post(':id/evidence')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.TECHNICIAN, UserRole.ADMIN)
  @UseInterceptors(FileInterceptor('image', imageUploadOptions))
  async addEvidence(
    @Param('id') id: string,
    @Body() dto: AddEvidenceDto,
    @Req() request: AuthenticatedRequest,
    @UploadedFile(
      new ParseFilePipe({
        fileIsRequired: true,
        validators: [new MaxFileSizeValidator({ maxSize: 5 * 1024 * 1024 })],
      }),
    )
    image: Express.Multer.File,
  ) {
    let uploadedImage: StoredReportMedia | undefined;

    try {
      uploadedImage = await this.reportMedia.upload(image, 'evidence');
      const evidence = await this.reportsService.addEvidence(
        id,
        uploadedImage.reference,
        dto.note,
        request.user,
      );
      return {
        ...evidence,
        imageUrl: await this.reportMedia.getAccessibleUrl(evidence.imageUrl),
      };
    } catch (error) {
      await this.reportMedia.remove(uploadedImage);
      throw error;
    }
  }

  private async withAccessibleMedia<T extends {
    imageUrl: string | null;
    evidence: Array<{ imageUrl: string }>;
  }>(report: T) {
    const [imageUrl, evidence] = await Promise.all([
      this.reportMedia.getAccessibleUrl(report.imageUrl),
      Promise.all(
        report.evidence.map(async (item) => ({
          ...item,
          imageUrl: await this.reportMedia.getAccessibleUrl(item.imageUrl),
        })),
      ),
    ]);

    return { ...report, imageUrl: imageUrl ?? null, evidence };
  }
}
