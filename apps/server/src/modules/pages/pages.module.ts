import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Page, User } from '../../database/entities';
import { AuthModule } from '../auth/auth.module';
import { PagesService } from './pages.service';
import { PagesController } from './pages.controller';
import { FacebookLoginController, FacebookLoginService } from './facebook-login';

@Module({
  imports: [TypeOrmModule.forFeature([Page, User]), AuthModule],
  controllers: [PagesController, FacebookLoginController],
  providers: [PagesService, FacebookLoginService],
  exports: [PagesService],
})
export class PagesModule {}
