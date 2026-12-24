import { applyDecorators } from '@nestjs/common';
import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsString, Matches, MaxLength, MinLength } from 'class-validator';

/** The rules for a display name, shared by every DTO that has one. */
export const IsName = (example: string) =>
  applyDecorators(
    ApiProperty({ example, minLength: 1, maxLength: 100 }),
    Transform(({ value }) =>
      typeof value === 'string' ? value.trim() : value,
    ),
    IsString(),
    MinLength(1),
    MaxLength(100),
    Matches(/^\P{Cc}*$/u, {
      message: '$property must not contain control characters',
    }),
  );
