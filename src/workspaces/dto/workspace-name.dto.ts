import { IsWorkspaceName } from './workspace-name.decorator.js';

export class WorkspaceNameDto {
  @IsWorkspaceName()
  name: string;
}
