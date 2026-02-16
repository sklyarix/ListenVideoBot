// src/telegram/telegram.update.ts
import { Injectable, Logger } from '@nestjs/common';
import { Ctx, Help, On, Start, Update } from 'nestjs-telegraf';
import { Context } from 'telegraf';
import { YouTubePythonService } from '../youtube/youtube-python.service';

@Update()
@Injectable()
export class TelegramUpdate {
  private readonly logger = new Logger(TelegramUpdate.name);

  constructor(private readonly youtubeService: YouTubePythonService) {}

  @Start()
  async onStart(@Ctx() ctx: Context): Promise<void> {
    const welcomeMessage = [
      '👋 Привет! Я помогу скачать аудио из YouTube.',
      '',
      '📝 Просто отправь мне ссылку на видео.',
      '',
      '✨ Поддержка длинных видео!',
      '• Видео любой длины',
      '• Автоматическое разбиение на части',
      '',
      'Используй /help для помощи.',
    ].join('\n');

    await ctx.reply(welcomeMessage);
    this.logger.log(`User ${ctx.from?.id} started the bot`);
  }

  @Help()
  async onHelp(@Ctx() ctx: Context): Promise<void> {
    const helpMessage = [
      '📖 Как использовать:',
      '',
      '1️⃣ Скопируй ссылку на YouTube видео',
      '2️⃣ Отправь её мне',
      '3️⃣ Получи аудиофайл',
      '',
      '✅ Поддерживаемые ссылки:',
      '• youtube.com/watch?v=...',
      '• youtu.be/...',
      '• youtube.com/shorts/...',
      '',
      '📦 Длинные видео:',
      '• ✨ Без ограничений по длине!',
      '• Автоматически разбиваются на части по 45MB',
      '',
      '⏱ Время обработки:',
      '• Короткие видео (<10 мин): ~30 сек',
      '• Средние видео (10-60 мин): ~3-5 мин',
      '• Длинные видео (>60 мин): ~10-30 мин',
    ].join('\n');

    await ctx.reply(helpMessage);
  }

  @On('text')
  async onText(@Ctx() ctx: Context): Promise<void> {
    if (!ctx.message || !('text' in ctx.message)) {
      return;
    }

    const url = ctx.message.text.trim();

    // ✅ ИСПРАВЛЕНИЕ: Проверяем и приводим типы
    const userId = ctx.from?.id ?? 0; // Если undefined, используем 0
    const chatId = ctx.chat?.id;

    // Проверка что chatId существует
    if (!chatId) {
      this.logger.error('Chat ID is undefined');
      return;
    }

    this.logger.log(`Received URL from user ${userId}: ${url}`);

    try {
      const isValid = await this.youtubeService.validateUrl(url);

      if (!isValid) {
        await ctx.reply(
          '❌ Это не похоже на ссылку YouTube.\n\n' +
            'Примеры:\n' +
            '• youtube.com/watch?v=dQw4w9WgXcQ\n' +
            '• youtu.be/dQw4w9WgXcQ',
        );
        return;
      }

      await ctx.reply(
        '⏳ Принято в обработку! Это может занять несколько минут...',
      );

      // Запускаем обработку в фоне
      this.processVideoAsync(url, chatId, userId).catch((error) => {
        this.logger.error(`Async processing error for user ${userId}:`, error);
      });
    } catch (error: any) {
      this.logger.error(`Error for user ${userId}:`, error);
      await ctx.reply(`❌ Ошибка: ${error.message}`);
    }
  }

  /**
   * Обрабатывает видео асинхронно (в фоне)
   */
  private async processVideoAsync(
    url: string,
    chatId: number,
    userId: number,
  ): Promise<void> {
    try {
      this.logger.log(`[Async] Processing video for user ${userId}`);

      const statusMessage = await this.sendMessage(
        chatId,
        '⏳ Получаю информацию о видео...',
      );

      const info = await this.youtubeService.getVideoInfo(url);

      const durationMinutes = Math.floor(parseInt(info.lengthSeconds) / 60);

      await this.editMessage(
        chatId,
        statusMessage.message_id,
        [
          '📹 Информация о видео:',
          `📝 ${info.title}`,
          `👤 ${info.author}`,
          `⏱ ${this.youtubeService.formatDuration(info.lengthSeconds)} (${durationMinutes} мин)`,
          '',
          '⬇️ Загружаю аудио...',
          durationMinutes > 30 ? '⚠️ Длинное видео, это займёт время' : '',
        ].join('\n'),
      );

      const result = await this.youtubeService.downloadAudioMultiPart(url);

      await this.deleteMessage(chatId, statusMessage.message_id);

      if (result.totalParts === 1) {
        await this.sendAudio(chatId, {
          source: result.parts[0],
          filename: this.sanitizeFilename(result.info.title) + '.mp3',
          title: result.info.title,
          performer: result.info.author,
          caption: `🎵 ${result.info.title}\n👤 ${result.info.author}`,
        });
      } else {
        await this.sendMessage(
          chatId,
          `📦 Видео длинное (${durationMinutes} мин), файл разбит на ${result.totalParts} частей.\n` +
            `Отправляю по очереди...`,
        );

        for (let i = 0; i < result.totalParts; i++) {
          const partNumber = i + 1;

          await this.sendAudio(chatId, {
            source: result.parts[i],
            filename: `${this.sanitizeFilename(result.info.title)}_part${partNumber}.mp3`,
            title: `${result.info.title} (Часть ${partNumber}/${result.totalParts})`,
            performer: result.info.author,
            caption: `🎵 ${result.info.title}\n📦 Часть ${partNumber}/${result.totalParts}`,
          });

          this.logger.log(
            `[Async] Sent part ${partNumber}/${result.totalParts} to user ${userId}`,
          );

          if (i < result.totalParts - 1) {
            await new Promise((resolve) => setTimeout(resolve, 500));
          }
        }

        await this.sendMessage(
          chatId,
          `✅ Все ${result.totalParts} частей отправлены!`,
        );
      }

      this.logger.log(`[Async] Successfully completed for user ${userId}`);
    } catch (error: any) {
      this.logger.error(`[Async] Error for user ${userId}:`, error);

      await this.sendMessage(
        chatId,
        `❌ Ошибка при обработке: ${error.message}`,
      ).catch((err) => {
        this.logger.error(`Failed to send error message: ${err.message}`);
      });
    }
  }

  /**
   * Вспомогательные методы для работы с Telegram API
   */

  private async sendMessage(chatId: number, text: string): Promise<any> {
    const { Telegraf } = require('telegraf');
    const bot = new Telegraf(process.env.TELEGRAM_BOT_TOKEN);

    return await bot.telegram.sendMessage(chatId, text);
  }

  private async editMessage(
    chatId: number,
    messageId: number,
    text: string,
  ): Promise<void> {
    const { Telegraf } = require('telegraf');
    const bot = new Telegraf(process.env.TELEGRAM_BOT_TOKEN);

    try {
      await bot.telegram.editMessageText(chatId, messageId, undefined, text);
    } catch (error: any) {
      // Игнорируем ошибки редактирования (сообщение могло быть удалено)
      this.logger.warn(`Failed to edit message: ${error.message}`);
    }
  }

  private async deleteMessage(
    chatId: number,
    messageId: number,
  ): Promise<void> {
    const { Telegraf } = require('telegraf');
    const bot = new Telegraf(process.env.TELEGRAM_BOT_TOKEN);

    try {
      await bot.telegram.deleteMessage(chatId, messageId);
    } catch (error: any) {
      // Игнорируем ошибки удаления
      this.logger.warn(`Failed to delete message: ${error.message}`);
    }
  }

  private async sendAudio(
    chatId: number,
    options: {
      source: Buffer;
      filename: string;
      title: string;
      performer: string;
      caption: string;
    },
  ): Promise<void> {
    const { Telegraf } = require('telegraf');
    const bot = new Telegraf(process.env.TELEGRAM_BOT_TOKEN);

    await bot.telegram.sendAudio(
      chatId,
      { source: options.source, filename: options.filename },
      {
        title: options.title,
        performer: options.performer,
        caption: options.caption,
      },
    );
  }

  private sanitizeFilename(filename: string): string {
    return filename
      .replace(/[^\p{L}\p{N}\s]/gu, '')
      .replace(/\s+/g, '_')
      .substring(0, 40)
      .trim();
  }
}
