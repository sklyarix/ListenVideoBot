// src/telegram/telegram.module.ts
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TelegrafModule } from 'nestjs-telegraf';
import { YouTubeModule } from '../youtube/youtube.module';
import { TelegramUpdate } from './telegram.update';

/**
 * Модуль для Telegram бота
 */
@Module({
  imports: [
    // Настройка Telegraf с асинхронной конфигурацией
    TelegrafModule.forRootAsync({
      imports: [ConfigModule],
      useFactory: (configService: ConfigService) => {
        const token = configService.get<string>('TELEGRAM_BOT_TOKEN');

        if (!token) {
          throw new Error('TELEGRAM_BOT_TOKEN не найден в .env');
        }

        return {
          token,
          launchOptions: {
            webhook: undefined, // Используем long polling
          },
          options: {
            handlerTimeout: 1800000, // 30 минут (было 90 секунд по умолчанию)
          },
        };
      },
      inject: [ConfigService],
    }),
    YouTubeModule, // Импортируем YouTube модуль
  ],
  providers: [TelegramUpdate],
})
export class TelegramModule {}
