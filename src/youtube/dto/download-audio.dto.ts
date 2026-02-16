import { IsNotEmpty, IsString, IsUrl, Matches } from 'class-validator';

/**
 * DTO для валидации YouTube URL
 */
export class DownloadAudioDto {
  @IsNotEmpty({ message: 'URL не может быть пустым' })
  @IsString({ message: 'URL должен быть строкой' })
  @IsUrl({}, { message: 'Некорректный формат URL' })
  @Matches(
    /^(https?:\/\/)?(www\.)?(youtube\.com\/(watch\?v=|shorts\/)|youtu\.be\/).+$/,
    {
      message: 'URL должен быть корректной ссылкой на YouTube видео',
    },
  )
  url: string;
}
