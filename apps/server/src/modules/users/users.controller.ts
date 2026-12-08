import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import { IsBoolean, IsEmail, IsIn, IsInt, IsOptional, IsString, Max, Min, MinLength } from 'class-validator';
import { AuthUser, CurrentUser, Roles } from '../../common/auth.decorators';
import { UsersService } from './users.service';

class UserDto {
  @IsOptional() @IsString() name?: string;
  @IsOptional() @IsString() familyName?: string;
  @IsOptional() @IsString() givenName?: string;
  @IsOptional() @IsEmail() email?: string;
  @IsOptional() @IsString() @MinLength(6) password?: string;
  @IsOptional() @IsIn(['SUPER_ADMIN', 'ADMIN', 'AGENT']) role?: 'SUPER_ADMIN' | 'ADMIN' | 'AGENT';
  @IsOptional() @IsInt() @Min(1) @Max(100) maxConcurrent?: number;
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @IsBoolean() autoAssign?: boolean;
}

@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get() list() { return this.users.list(); }

  @Roles('ADMIN') @Post()
  create(@Body() dto: UserDto, @CurrentUser() me: AuthUser) { return this.users.create(dto, me.id, me); }

  @Roles('ADMIN') @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UserDto, @CurrentUser() me: AuthUser) { return this.users.update(id, dto, me.id, me); }
}
