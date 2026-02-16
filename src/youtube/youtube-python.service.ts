// src/youtube/youtube-python.service.ts
import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as http from 'http';
import { IYouTubeVideoInfo } from './interfaces/youtube.interface';

/**
 * Интерфейс ответа от Python при разбиении на части
 */
interface IPythonDownloadResponse {
  success: boolean;
  total_parts: number;
  file_id: string;
  parts: Array<{
    part_number: number;
    filename: string;
    size_mb: number;
  }>;
  error?: string;
}

/**
 * Результат загрузки с разбиением на части
 */
export interface IMultiPartAudioResult {
  parts: Buffer[];
  info: IYouTubeVideoInfo;
  totalParts: number;
}

@Injectable()
export class YouTubePythonService {
  private readonly logger = new Logger(YouTubePythonService.name);
  private readonly pythonServiceUrl: string;
  private readonly pythonServiceHost: string;
  private readonly pythonServicePort: number;

  constructor(private configService: ConfigService) {
    const serviceUrl = this.configService.get<string>(
      'YOUTUBE_SERVICE_URL',
      'http://localhost:5001',
    );

    this.pythonServiceUrl = serviceUrl;

    const url = new URL(serviceUrl);
    this.pythonServiceHost = url.hostname;
    this.pythonServicePort = parseInt(url.port) || 5001;

    this.logger.log(`Python service configured: ${this.pythonServiceUrl}`);
  }

  async checkHealth(): Promise<boolean> {
    try {
      const response = await this.makeGetRequest('/health');
      return response.status === 'healthy';
    } catch (error) {
      this.logger.error(`Health check failed: ${error.message}`);
      return false;
    }
  }

  async validateUrl(url: string): Promise<boolean> {
    const youtubeRegex =
      /^(https?:\/\/)?(www\.)?(youtube\.com\/(watch\?v=|shorts\/)|youtu\.be\/).+$/;
    return youtubeRegex.test(url);
  }

  async getVideoInfo(url: string): Promise<IYouTubeVideoInfo> {
    try {
      this.logger.log(`Getting video info via Python: ${url}`);

      const response = await this.makePostRequest<any>('/info', { url });

      if (!response.success || !response.data) {
        throw new Error(response.error || 'Failed to get video info');
      }

      const data = response.data;

      return {
        title: data.title,
        author: data.author,
        lengthSeconds: data.duration.toString(),
        viewCount: data.view_count?.toString() || '0',
        thumbnailUrl: data.thumbnail,
      };
    } catch (error) {
      this.logger.error(`Failed to get video info: ${error.message}`);
      throw new BadRequestException(
        'Не удалось получить информацию о видео через Python сервис',
      );
    }
  }

  /**
   * Скачивает аудио (может быть разбито на части)
   */
  async downloadAudioMultiPart(url: string): Promise<IMultiPartAudioResult> {
    try {
      this.logger.log(`Downloading audio via Python: ${url}`);

      // Получаем информацию о видео
      const info = await this.getVideoInfo(url);

      // Запускаем загрузку (Python разобьёт если нужно)
      const downloadResponse =
        await this.makePostRequest<IPythonDownloadResponse>('/download', {
          url,
        });

      if (!downloadResponse.success) {
        throw new Error(downloadResponse.error || 'Download failed');
      }

      const { total_parts, file_id } = downloadResponse;

      this.logger.log(`File split into ${total_parts} part(s), downloading...`);

      // Скачиваем все части
      const parts: Buffer[] = [];

      for (let i = 1; i <= total_parts; i++) {
        this.logger.log(`Downloading part ${i}/${total_parts}...`);

        const partBuffer = await this.downloadFilePart(file_id, i);
        parts.push(partBuffer);

        this.logger.log(
          `Part ${i}/${total_parts} downloaded (${(partBuffer.length / 1024 / 1024).toFixed(2)}MB)`,
        );
      }

      this.logger.log(
        `All ${total_parts} part(s) downloaded successfully: ${info.title}`,
      );

      return {
        parts,
        info,
        totalParts: total_parts,
      };
    } catch (error) {
      this.logger.error(`Download error: ${error.message}`);

      if (error instanceof BadRequestException) {
        throw error;
      }

      throw new BadRequestException(
        `Не удалось скачать аудио через Python сервис: ${error.message}`,
      );
    }
  }

  /**
   * Скачивает конкретную часть файла
   */
  private async downloadFilePart(
    fileId: string,
    partNumber: number,
  ): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const path = `/download-part/${fileId}/${partNumber}`;

      const options = {
        hostname: this.pythonServiceHost,
        port: this.pythonServicePort,
        path: path,
        method: 'GET',
        timeout: 300000, // ← 5 минут на скачивание одной части
      };

      const req = http.request(options, (res) => {
        const chunks: Buffer[] = [];

        res.on('data', (chunk: Buffer) => {
          chunks.push(chunk);
        });

        res.on('end', () => {
          const contentType = res.headers['content-type'];

          if (contentType?.includes('application/json')) {
            try {
              const error = JSON.parse(Buffer.concat(chunks).toString());
              reject(new Error(error.error || 'Download part failed'));
            } catch (e) {
              reject(new Error('Unknown error'));
            }
          } else {
            resolve(Buffer.concat(chunks));
          }
        });
      });

      req.on('error', reject);
      req.on('timeout', () => {
        req.destroy();
        reject(new Error('Request timeout'));
      });

      req.end();
    });
  }

  private async makeGetRequest(path: string): Promise<any> {
    return new Promise((resolve, reject) => {
      const options = {
        hostname: this.pythonServiceHost,
        port: this.pythonServicePort,
        path: path,
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
        },
      };

      const req = http.request(options, (res) => {
        let data = '';

        res.on('data', (chunk) => {
          data += chunk;
        });

        res.on('end', () => {
          try {
            resolve(JSON.parse(data));
          } catch (e) {
            reject(new Error('Invalid JSON response'));
          }
        });
      });

      req.on('error', reject);
      req.end();
    });
  }

  private async makePostRequest<T>(path: string, body: any): Promise<T> {
    return new Promise((resolve, reject) => {
      const postData = JSON.stringify(body);

      const options = {
        hostname: this.pythonServiceHost,
        port: this.pythonServicePort,
        path: path,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(postData),
        },
        timeout: 1800000, // ← Увеличили до 30 минут (было 300000 = 5 минут)
      };

      const req = http.request(options, (res) => {
        let data = '';

        res.on('data', (chunk) => {
          data += chunk;
        });

        res.on('end', () => {
          try {
            resolve(JSON.parse(data));
          } catch (e) {
            reject(new Error('Invalid JSON response'));
          }
        });
      });

      req.on('error', reject);
      req.on('timeout', () => {
        req.destroy();
        reject(new Error('Request timeout (30 minutes exceeded)'));
      });

      req.write(postData);
      req.end();
    });
  }

  private sanitizeFilename(filename: string): string {
    return filename
      .replace(/[^\p{L}\p{N}\s]/gu, '')
      .replace(/\s+/g, '_')
      .substring(0, 50)
      .trim();
  }

  formatDuration(seconds: string): string {
    const sec = parseInt(seconds, 10);
    const minutes = Math.floor(sec / 60);
    const remainingSeconds = sec % 60;
    return `${minutes}:${remainingSeconds.toString().padStart(2, '0')}`;
  }
}
