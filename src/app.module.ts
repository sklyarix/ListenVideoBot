import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TelegramModule } from './telegram/telegram.module';
import { YouTubeModule } from './youtube/youtube.module'; // Импортируем

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: '.env',
    }),
    TelegramModule,
    YouTubeModule,
  ],
  controllers: [],
})
export class AppModule {}
