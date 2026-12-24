import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseFilePipe,
  ParseUUIDPipe,
  Post,
  Put,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConsumes,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiPayloadTooLargeResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { minutes, Throttle } from '@nestjs/throttler';
import { ApiProtected } from '../common/api-protected.decorator.js';
import { RequireWorkspaceRole } from '../workspaces/workspace-role.guard.js';
import { apiNotFound, invalidId } from './apis.controller.js';
import {
  EndpointChangesDto,
  EndpointDto,
  OpenApiLinkDto,
  SavePathValuesDto,
} from './dto/endpoint.dto.js';
import { EndpointsService } from './endpoints.service.js';

const FIVE_MEGABYTES = 5 * 1024 * 1024;

@ApiProtected()
@Controller('workspaces/:workspaceId/apis/:apiId')
export class EndpointsController {
  constructor(private readonly endpointsService: EndpointsService) {}

  @Post('openapi')
  @HttpCode(200)
  // Reading a large file keeps the app busy.
  @Throttle({ default: { limit: 20, ttl: minutes(1) } })
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: FIVE_MEGABYTES, files: 1, fields: 0 },
    }),
  )
  @ApiNotFoundResponse(apiNotFound)
  @RequireWorkspaceRole('MEMBER')
  @ApiOperation({
    summary: 'Upload an OpenAPI file (members and owners)',
    description:
      'OpenAPI 3 or Swagger 2, as JSON or YAML, up to 5 MB and 1000 endpoints. Returns what changed since the last import.',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @ApiOkResponse({ type: EndpointChangesDto })
  @ApiBadRequestResponse({
    description: 'No file, or a file we cannot read',
    example: {
      message: 'This is not an OpenAPI 3 or Swagger 2 file',
      error: 'Bad Request',
      statusCode: 400,
    },
  })
  @ApiPayloadTooLargeResponse({
    description: 'The file is larger than 5 MB',
    example: {
      message: 'File too large',
      error: 'Payload Too Large',
      statusCode: 413,
    },
  })
  importFile(
    @Param('workspaceId') workspaceId: string,
    @Param('apiId', ParseUUIDPipe) apiId: string,
    @UploadedFile(new ParseFilePipe()) file: { buffer: Buffer },
  ): Promise<EndpointChangesDto> {
    return this.endpointsService.importFile(
      workspaceId,
      apiId,
      file.buffer.toString('utf8'),
    );
  }

  @Post('openapi/link')
  @HttpCode(200)
  // Each call makes us visit someone's server.
  @Throttle({ default: { limit: 20, ttl: minutes(1) } })
  @ApiNotFoundResponse(apiNotFound)
  @RequireWorkspaceRole('MEMBER')
  @ApiOperation({
    summary: 'Import an OpenAPI file from a link (members and owners)',
    description:
      "The file must be public and at most 1 MB. We never send the API's saved credential. Returns what changed since the last import.",
  })
  @ApiOkResponse({ type: EndpointChangesDto })
  @ApiBadRequestResponse({
    description: 'Invalid link, or a file we cannot read',
    example: {
      message: ['url must be an https address without a login'],
      error: 'Bad Request',
      statusCode: 400,
    },
  })
  @ApiUnprocessableEntityResponse({
    description: 'Could not download the file. The message says what to fix',
    example: {
      message: 'File not found',
      error: 'Unprocessable Entity',
      statusCode: 422,
    },
  })
  importLink(
    @Param('workspaceId') workspaceId: string,
    @Param('apiId', ParseUUIDPipe) apiId: string,
    @Body() dto: OpenApiLinkDto,
  ): Promise<EndpointChangesDto> {
    return this.endpointsService.importLink(workspaceId, apiId, dto.url);
  }

  @Get('endpoints')
  @ApiNotFoundResponse(apiNotFound)
  @RequireWorkspaceRole('VIEWER')
  @ApiOperation({ summary: "List an API's endpoints" })
  @ApiOkResponse({ type: [EndpointDto] })
  @ApiBadRequestResponse(invalidId)
  list(
    @Param('workspaceId') workspaceId: string,
    @Param('apiId', ParseUUIDPipe) apiId: string,
  ): Promise<EndpointDto[]> {
    return this.endpointsService.list(workspaceId, apiId);
  }

  @Put('endpoints/:endpointId/path-values')
  @RequireWorkspaceRole('MEMBER')
  @ApiOperation({
    summary: 'Set example values for a path (members and owners)',
    description:
      'Lets a scan call a path such as /orders/{id}. Use the id of test data, not of a real customer. Scans only call GET endpoints.',
  })
  @ApiOkResponse({ type: EndpointDto })
  @ApiBadRequestResponse({
    description:
      'A value is missing, unknown or invalid, or an id is not a UUID',
    example: {
      message: 'Give a value for each of: id',
      error: 'Bad Request',
      statusCode: 400,
    },
  })
  @ApiNotFoundResponse({
    description: 'No such workspace, API or endpoint, or you are not a member',
    example: {
      message: 'Endpoint not found',
      error: 'Not Found',
      statusCode: 404,
    },
  })
  savePathValues(
    @Param('workspaceId') workspaceId: string,
    @Param('apiId', ParseUUIDPipe) apiId: string,
    @Param('endpointId', ParseUUIDPipe) endpointId: string,
    @Body() { values }: SavePathValuesDto,
  ): Promise<EndpointDto> {
    return this.endpointsService.savePathValues(
      workspaceId,
      apiId,
      endpointId,
      values,
    );
  }
}
