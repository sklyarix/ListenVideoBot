#!/usr/bin/env python3
from flask import Flask, request, jsonify, send_file
import yt_dlp
import os
import tempfile
import logging
import time
from pathlib import Path
import ssl
import math
from pydub import AudioSegment

ssl._create_default_https_context = ssl._create_unverified_context

logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s - %(levelname)s - %(message)s'
)
logger = logging.getLogger(__name__)

app = Flask(__name__)

TEMP_DIR = Path(tempfile.gettempdir()) / 'youtube_downloads'
TEMP_DIR.mkdir(exist_ok=True)

# Константы
MAX_DURATION_SECONDS = None  # 1 час (теперь можем больше!)
MAX_PART_SIZE_MB = 45        # 45MB на часть (запас до 50MB)

logger.info(f"📁 Temp directory: {TEMP_DIR}")


@app.route('/health', methods=['GET'])
def health():
    try:
        import yt_dlp
        version = yt_dlp.version.__version__
        
        return jsonify({
            'status': 'healthy',
            'service': 'youtube-download',
            'yt_dlp_version': version
        }), 200
    except Exception as e:
        return jsonify({
            'status': 'unhealthy',
            'error': str(e)
        }), 500


@app.route('/info', methods=['POST'])
def get_info():
    try:
        if not request.json or 'url' not in request.json:
            return jsonify({
                'success': False,
                'error': 'URL is required'
            }), 400
        
        url = request.json['url']
        logger.info(f"📊 Getting info for: {url}")
        
        ydl_opts = {
            'quiet': True,
            'no_warnings': True,
            'nocheckcertificate': True,
        }
        
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            info = ydl.extract_info(url, download=False)
        
        duration = info.get('duration', 0)
        
        # ✅ УБРАЛИ ПРОВЕРКУ ДЛИТЕЛЬНОСТИ
        # Теперь принимаем видео любой длины
        
        result = {
            'success': True,
            'data': {
                'title': info.get('title'),
                'author': info.get('uploader') or info.get('channel'),
                'duration': duration,
                'view_count': info.get('view_count'),
                'thumbnail': info.get('thumbnail'),
            }
        }
        
        logger.info(f"✅ Info: {result['data']['title']} ({duration}s / {duration // 60} min)")
        return jsonify(result), 200
        
    except Exception as e:
        logger.error(f"❌ Error: {str(e)}")
        return jsonify({
            'success': False,
            'error': str(e)
        }), 500

@app.route('/download', methods=['POST'])
def download():
    """Скачивает аудио и разбивает на части если нужно"""
    full_file = None
    part_files = []
    
    try:
        if not request.json or 'url' not in request.json:
            return jsonify({
                'success': False,
                'error': 'URL is required'
            }), 400
        
        url = request.json['url']
        logger.info(f"⬇️ Starting download: {url}")
        
        timestamp = int(time.time() * 1000)
        temp_base = TEMP_DIR / f"audio_{timestamp}"
        full_file = TEMP_DIR / f"audio_{timestamp}.mp3"
        
        # Скачиваем полное аудио
        ydl_opts = {
            'format': 'bestaudio/best',
            'outtmpl': str(temp_base),
            'postprocessors': [{
                'key': 'FFmpegExtractAudio',
                'preferredcodec': 'mp3',
                'preferredquality': '128',
            }],
            'quiet': True,
            'no_warnings': True,
            'nocheckcertificate': True,
        }
        
        logger.info(f"📥 Downloading full audio...")
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            ydl.download([url])
        
        if not full_file.exists():
            raise Exception("Output file not created")
        
        file_size_mb = full_file.stat().st_size / 1024 / 1024
        logger.info(f"✅ Downloaded: {file_size_mb:.2f} MB")
        
        # Проверяем нужно ли разбивать
        if file_size_mb <= MAX_PART_SIZE_MB:
            # Файл маленький, не разбиваем
            logger.info(f"📦 File is small enough, sending as single file")
            
            return jsonify({
                'success': True,
                'total_parts': 1,
                'file_id': str(timestamp),
                'parts': [
                    {
                        'part_number': 1,
                        'filename': full_file.name,
                        'size_mb': round(file_size_mb, 2)
                    }
                ]
            }), 200
        
        else:
            # Файл большой, разбиваем
            logger.info(f"✂️ File is too large, splitting into parts...")
            
            # Загружаем аудио через pydub
            audio = AudioSegment.from_mp3(str(full_file))
            total_duration_ms = len(audio)
            
            # ✅ НОВЫЙ ПОДХОД: Разбиваем по размеру, а не по времени
            # Вычисляем битрейт (байт в миллисекунду)
            file_size_bytes = full_file.stat().st_size
            bytes_per_ms = file_size_bytes / total_duration_ms
            
            # Целевой размер части в байтах (40MB с запасом)
            target_part_size_bytes = 40 * 1024 * 1024
            
            # Длительность одной части в миллисекундах
            part_duration_ms = int(target_part_size_bytes / bytes_per_ms)
            
            # Количество частей
            num_parts = math.ceil(total_duration_ms / part_duration_ms)
            
            logger.info(f"📊 File stats:")
            logger.info(f"   Total size: {file_size_mb:.2f}MB")
            logger.info(f"   Total duration: {total_duration_ms / 1000 / 60:.1f} min")
            logger.info(f"   Bitrate: {bytes_per_ms * 1000:.0f} bytes/sec")
            logger.info(f"   Part duration: {part_duration_ms / 1000 / 60:.1f} min")
            logger.info(f"   Splitting into {num_parts} parts")
            
            parts_info = []
            
            for i in range(num_parts):
                start_ms = i * part_duration_ms
                end_ms = min((i + 1) * part_duration_ms, total_duration_ms)
                
                # Вырезаем часть
                chunk = audio[start_ms:end_ms]
                
                # Сохраняем часть
                part_file = TEMP_DIR / f"audio_{timestamp}_part{i+1}.mp3"
                chunk.export(
                    str(part_file),
                    format="mp3",
                    bitrate="128k",
                    parameters=["-q:a", "2"]
                )
                
                part_files.append(part_file)
                part_size_mb = part_file.stat().st_size / 1024 / 1024
                
                # ✅ ПРОВЕРКА: Если часть всё равно больше 45MB
                if part_size_mb > MAX_PART_SIZE_MB:
                    logger.warning(f"⚠️ Part {i+1} is too large ({part_size_mb:.2f}MB)! Re-splitting...")
                    
                    # Удаляем слишком большую часть
                    part_file.unlink()
                    part_files.pop()
                    
                    # Пересчитываем с меньшим целевым размером
                    # Это означает что битрейт выше чем ожидалось
                    # Нужно разбить эту часть ещё на части
                    
                    # Для простоты: снижаем целевой размер и пересоздаём ВСЁ
                    logger.info("🔄 Recalculating with smaller target size...")
                    
                    # Очищаем все созданные части
                    for pf in part_files:
                        if pf.exists():
                            pf.unlink()
                    part_files.clear()
                    parts_info.clear()
                    
                    # Пересчитываем с целевым размером 35MB
                    target_part_size_bytes = 35 * 1024 * 1024
                    part_duration_ms = int(target_part_size_bytes / bytes_per_ms)
                    num_parts = math.ceil(total_duration_ms / part_duration_ms)
                    
                    logger.info(f"📊 New calculation: {num_parts} parts")
                    
                    # Начинаем заново
                    break
                
                parts_info.append({
                    'part_number': i + 1,
                    'filename': part_file.name,
                    'size_mb': round(part_size_mb, 2)
                })
                
                logger.info(f"✅ Created part {i+1}/{num_parts}: {part_size_mb:.2f}MB")
            
            # Если была пересортировка, создаём части заново
            if not part_files:
                for i in range(num_parts):
                    start_ms = i * part_duration_ms
                    end_ms = min((i + 1) * part_duration_ms, total_duration_ms)
                    
                    chunk = audio[start_ms:end_ms]
                    part_file = TEMP_DIR / f"audio_{timestamp}_part{i+1}.mp3"
                    chunk.export(
                        str(part_file),
                        format="mp3",
                        bitrate="128k",
                        parameters=["-q:a", "2"]
                    )
                    
                    part_files.append(part_file)
                    part_size_mb = part_file.stat().st_size / 1024 / 1024
                    
                    parts_info.append({
                        'part_number': i + 1,
                        'filename': part_file.name,
                        'size_mb': round(part_size_mb, 2)
                    })
                    
                    logger.info(f"✅ Created part {i+1}/{num_parts}: {part_size_mb:.2f}MB")
            
            # Удаляем полный файл
            full_file.unlink()
            logger.info(f"🗑️ Deleted full file")
            
            return jsonify({
                'success': True,
                'total_parts': num_parts,
                'file_id': str(timestamp),
                'parts': parts_info
            }), 200
        
    except Exception as e:
        logger.error(f"❌ Error: {str(e)}")
        
        # Очистка при ошибке
        if full_file and full_file.exists():
            try:
                full_file.unlink()
            except:
                pass
        
        for part_file in part_files:
            if part_file.exists():
                try:
                    part_file.unlink()
                except:
                    pass
        
        return jsonify({
            'success': False,
            'error': str(e)
        }), 500

@app.route('/download-part/<file_id>/<int:part_number>', methods=['GET'])
def download_part(file_id, part_number):
    """Скачивает конкретную часть файла"""
    try:
        logger.info(f"📤 Sending part {part_number} of file {file_id}")
        
        # Ищем файл части
        part_file = TEMP_DIR / f"audio_{file_id}_part{part_number}.mp3"
        
        # Если это единственная часть (без суффикса _part)
        if not part_file.exists():
            part_file = TEMP_DIR / f"audio_{file_id}.mp3"
        
        if not part_file.exists():
            return jsonify({
                'success': False,
                'error': f'Part {part_number} not found'
            }), 404
        
        # Отправляем файл
        response = send_file(
            str(part_file),
            mimetype='audio/mpeg',
            as_attachment=True,
            download_name=f'audio_part{part_number}.mp3'
        )
        
        # Удаляем файл после отправки
        @response.call_on_close
        def cleanup():
            try:
                if part_file.exists():
                    part_file.unlink()
                    logger.info(f"🗑️ Deleted part {part_number}")
            except Exception as e:
                logger.error(f"Cleanup error: {e}")
        
        return response
        
    except Exception as e:
        logger.error(f"❌ Error sending part: {str(e)}")
        return jsonify({
            'success': False,
            'error': str(e)
        }), 500


if __name__ == '__main__':
    logger.info(f"🚀 Starting YouTube Download Service")
    logger.info(f"📏 Max duration: unlimited")  
    logger.info(f"📦 Max part size: {MAX_PART_SIZE_MB}MB")
    app.run(host='0.0.0.0', port=5001, debug=False)