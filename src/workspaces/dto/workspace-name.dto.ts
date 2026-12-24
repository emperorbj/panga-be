import { IsName } from '../../common/is-name.decorator.js';

export class WorkspaceNameDto {
  @IsName('Shop Team')
  name: string;
}
