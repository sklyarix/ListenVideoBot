// src/youtube/youtube.module.ts
import { Module } from '@nestjs/common';
import { YouTubePythonService } from './youtube-python.service';

@Module({
  providers: [YouTubePythonService],
  exports: [YouTubePythonService],
})
export class YouTubeModule {}
