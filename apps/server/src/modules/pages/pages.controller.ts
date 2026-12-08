import { Body, Controller, Delete, Get, Param, Post } from '@nestjs/common';
import { IsString, MinLength } from 'class-validator';
import { AuthUser, CurrentUser, Roles } from '../../common/auth.decorators';
import { PagesService } from './pages.service';

class ConnectPageDto {
  @IsString() pageId: string;
  @IsString() @MinLength(20) accessToken: string;
}

@Controller('pages')
export class PagesController {
  constructor(private readonly pages: PagesService) {}

  @Get() list() { return this.pages.list(); }

  /* FR-6.12 */ @Roles('SUPER_ADMIN') @Post()
  connect(@Body() dto: ConnectPageDto, @CurrentUser() me: AuthUser) { return this.pages.connect(dto.pageId.trim(), dto.accessToken.trim(), me.id); }

  @Roles('SUPER_ADMIN') @Post(':id/subscribe')
  subscribe(@Param('id') id: string) { return this.pages.resubscribe(id); }

  @Roles('SUPER_ADMIN') @Delete(':id')
  remove(@Param('id') id: string, @CurrentUser() me: AuthUser) { return this.pages.remove(id, me.id); }
}
