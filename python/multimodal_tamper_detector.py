import argparse
import json
import math
import os
import subprocess
import zipfile
import xml.etree.ElementTree as ET
from pathlib import Path

import cv2
import librosa
import numpy as np
import torch
from PIL import Image, ImageDraw
from transformers import (
    AutoFeatureExtractor,
    AutoImageProcessor,
    AutoModelForAudioClassification,
    AutoModelForSequenceClassification,
    AutoTokenizer,
    SiglipForImageClassification,
)


FACE_MODEL_ID = os.getenv('FACE_MODEL_ID', 'prithivMLmods/deepfake-detector-model-v1')
AUDIO_MODEL_ID = os.getenv('AUDIO_MODEL_ID', 'Hemgg/Deepfake-audio-detection')
TEXT_EN_MODEL_ID = os.getenv('TEXT_EN_MODEL_ID', 'fakespot-ai/roberta-base-ai-text-detection-v1')
TEXT_ZH_MODEL_ID = os.getenv('TEXT_ZH_MODEL_ID', 'Hello-SimpleAI/chatgpt-detector-roberta-chinese')
CODE_MODEL_ID = os.getenv('CODE_MODEL_ID', 'project-droid/DroidDetect-Base')
HF_CACHE_DIR = os.getenv('HF_CACHE_DIR', str(Path(__file__).resolve().parents[1] / '.hf_cache'))


def get_device() -> torch.device:
    return torch.device('cuda' if torch.cuda.is_available() else 'cpu')


def tensor_softmax(logits: torch.Tensor) -> np.ndarray:
    return torch.softmax(logits, dim=-1).detach().cpu().numpy()[0]


def load_face_components(device: torch.device):
    processor = AutoImageProcessor.from_pretrained(FACE_MODEL_ID, cache_dir=HF_CACHE_DIR)
    model = SiglipForImageClassification.from_pretrained(FACE_MODEL_ID, cache_dir=HF_CACHE_DIR)
    model.to(device)
    model.eval()
    return processor, model


def classify_face_crop(image: Image.Image, processor, model, device: torch.device):
    inputs = processor(images=image.convert('RGB'), return_tensors='pt')
    inputs = {key: value.to(device) for key, value in inputs.items()}
    with torch.no_grad():
        outputs = model(**inputs)
    probs = tensor_softmax(outputs.logits)
    id2label = getattr(model.config, 'id2label', None) or {0: 'fake', 1: 'real'}
    label_probs = {}
    for idx, prob in enumerate(probs.tolist()):
        label = id2label.get(idx, id2label.get(str(idx), str(idx)))
        label_probs[str(label).lower()] = float(prob)
    fake_prob = label_probs.get('fake')
    if fake_prob is None:
        fake_prob = float(probs[0]) if len(probs) >= 1 else 0.0
    return fake_prob, label_probs


def detect_faces(image_bgr: np.ndarray):
    detector = cv2.CascadeClassifier(cv2.data.haarcascades + 'haarcascade_frontalface_default.xml')
    gray = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2GRAY)
    faces = detector.detectMultiScale(gray, scaleFactor=1.1, minNeighbors=4, minSize=(40, 40))
    regions = []
    for x, y, w, h in faces:
        regions.append((int(x), int(y), int(w), int(h)))
    return regions


def save_face_overlay(image_rgb: np.ndarray, scored_regions: list, output_dir: Path) -> str:
    output_dir.mkdir(parents=True, exist_ok=True)
    image = Image.fromarray(image_rgb)
    draw = ImageDraw.Draw(image)
    for region in scored_regions:
        x = region['x']
        y = region['y']
        w = region['width']
        h = region['height']
        score = region['fake_score']
        draw.rectangle((x, y, x + w, y + h), outline=(255, 0, 0), width=3)
        draw.text((x, max(0, y - 14)), f"fake={score:.3f}", fill=(255, 0, 0))
    evidence_path = output_dir / 'face_detection_overlay.png'
    image.save(evidence_path)
    return str(evidence_path)


def run_face_detection(input_path: str, task_id: str, output_dir: str):
    device = get_device()
    processor, model = load_face_components(device)

    image = Image.open(input_path).convert('RGB')
    image_rgb = np.asarray(image)
    image_bgr = cv2.cvtColor(image_rgb, cv2.COLOR_RGB2BGR)
    faces = detect_faces(image_bgr)
    if not faces:
        faces = [(0, 0, image.width, image.height)]

    regions = []
    for x, y, w, h in faces:
        crop = image.crop((x, y, x + w, y + h))
        fake_prob, label_probs = classify_face_crop(crop, processor, model, device)
        regions.append({
            'x': int(x),
            'y': int(y),
            'width': int(w),
            'height': int(h),
            'area': int(w * h),
            'fake_score': round(float(fake_prob), 4),
            'label_probs': {key: round(float(value), 4) for key, value in label_probs.items()}
        })

    regions.sort(key=lambda item: item['fake_score'], reverse=True)
    risk_score = round(float(regions[0]['fake_score']) if regions else 0.0, 4)
    evidence_path = save_face_overlay(image_rgb, regions, Path(output_dir))
    return {
        'task_id': task_id,
        'data_type': 'face',
        'detect_mode': 'face_ai_tamper_detection',
        'summary': 'The current implementation uses a local face deepfake classifier on detected face regions.',
        'risk_score': risk_score,
        'is_tampered': bool(risk_score >= 0.5),
        'tamper_regions': regions,
        'evidence': [
            {
                'type': 'face_overlay',
                'path': evidence_path
            }
        ],
        'evidence_path': evidence_path,
        'details': {
            'model_id': FACE_MODEL_ID,
            'region_count': len(regions)
        }
    }


def make_contact_sheet(frames: list, captions: list, output_path: Path):
    if not frames:
        return None
    tile_width = 320
    tile_height = 180
    cols = 2
    rows = math.ceil(len(frames) / cols)
    canvas = Image.new('RGB', (cols * tile_width, rows * tile_height), (0, 0, 0))

    for idx, frame in enumerate(frames):
        resized = Image.fromarray(frame).resize((tile_width, tile_height))
        draw = ImageDraw.Draw(resized)
        draw.rectangle((0, tile_height - 24, tile_width, tile_height), fill=(0, 0, 0))
        draw.text((8, tile_height - 20), captions[idx], fill=(255, 255, 255))
        x_offset = (idx % cols) * tile_width
        y_offset = (idx // cols) * tile_height
        canvas.paste(resized, (x_offset, y_offset))

    output_path.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(output_path)
    return str(output_path)


def sample_video_frames(video_path: str, max_frames: int = 8):
    cap = cv2.VideoCapture(video_path)
    if not cap.isOpened():
        raise RuntimeError('Unable to open video file.')

    frame_count = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    if frame_count <= 0:
        frame_count = max_frames
    indices = sorted(set(np.linspace(0, max(frame_count - 1, 0), num=max_frames, dtype=int).tolist()))

    frames = []
    current_idx = 0
    target_set = set(indices)
    while True:
        ok, frame = cap.read()
        if not ok:
            break
        if current_idx in target_set:
            frames.append((current_idx, frame))
        current_idx += 1
        if len(frames) == len(indices):
            break

    cap.release()
    return frames


def run_video_detection(input_path: str, task_id: str, output_dir: str):
    device = get_device()
    processor, model = load_face_components(device)
    sampled = sample_video_frames(input_path)
    if not sampled:
        raise RuntimeError('No frames could be sampled from the video.')

    per_frame = []
    sheet_frames = []
    captions = []

    for frame_index, frame_bgr in sampled:
        frame_rgb = cv2.cvtColor(frame_bgr, cv2.COLOR_BGR2RGB)
        pil_frame = Image.fromarray(frame_rgb)
        faces = detect_faces(frame_bgr)
        if faces:
            x, y, w, h = faces[0]
            crop = pil_frame.crop((x, y, x + w, y + h))
        else:
            x, y, w, h = 0, 0, pil_frame.width, pil_frame.height
            crop = pil_frame
        fake_prob, label_probs = classify_face_crop(crop, processor, model, device)
        per_frame.append({
            'frame_index': int(frame_index),
            'x': int(x),
            'y': int(y),
            'width': int(w),
            'height': int(h),
            'fake_score': round(float(fake_prob), 4),
            'label_probs': {key: round(float(value), 4) for key, value in label_probs.items()}
        })

        overlay = frame_rgb.copy()
        cv2.rectangle(overlay, (x, y), (x + w, y + h), (255, 0, 0), 2)
        sheet_frames.append(overlay)
        captions.append(f"frame={frame_index} fake={fake_prob:.3f}")

    per_frame.sort(key=lambda item: item['fake_score'], reverse=True)
    risk_score = round(float(per_frame[0]['fake_score']) if per_frame else 0.0, 4)
    evidence_path = make_contact_sheet(sheet_frames, captions, Path(output_dir) / 'video_contact_sheet.png')
    return {
        'task_id': task_id,
        'data_type': 'video',
        'detect_mode': 'video_ai_tamper_detection',
        'summary': 'The current implementation samples video frames and applies the local face deepfake classifier frame by frame.',
        'risk_score': risk_score,
        'is_tampered': bool(risk_score >= 0.5),
        'tamper_regions': per_frame,
        'evidence': [
            {
                'type': 'video_contact_sheet',
                'path': evidence_path
            }
        ] if evidence_path else [],
        'evidence_path': evidence_path,
        'details': {
            'model_id': FACE_MODEL_ID,
            'sampled_frame_count': len(per_frame)
        }
    }


def load_audio_components(device: torch.device):
    extractor = AutoFeatureExtractor.from_pretrained(AUDIO_MODEL_ID, cache_dir=HF_CACHE_DIR)
    model = AutoModelForAudioClassification.from_pretrained(AUDIO_MODEL_ID, cache_dir=HF_CACHE_DIR)
    model.to(device)
    model.eval()
    return extractor, model


def infer_ai_score_from_probs(probs: np.ndarray, id2label: dict, fallback_positive_index: int = 1):
    pairs = []
    for idx, prob in enumerate(probs.tolist()):
        label = id2label.get(idx, id2label.get(str(idx), str(idx)))
        pairs.append((str(label).lower(), float(prob)))

    ai_keywords = ('ai', 'fake', 'machine', 'generated', 'chatgpt', 'synthetic', 'deepfake', 'refined', 'adversarial')
    ai_scores = [prob for label, prob in pairs if any(keyword in label for keyword in ai_keywords)]
    if ai_scores:
        return max(ai_scores), {label: round(prob, 4) for label, prob in pairs}

    fallback_index = min(fallback_positive_index, len(probs) - 1)
    return float(probs[fallback_index]), {str(id2label.get(idx, id2label.get(str(idx), str(idx)))): round(float(prob), 4) for idx, prob in enumerate(probs.tolist())}


def load_audio_mono_16k(input_path: str):
    try:
        return librosa.load(input_path, sr=16000, mono=True)
    except Exception as original_error:
        try:
            import imageio_ffmpeg
        except ImportError as import_error:
            raise RuntimeError(
                'Unable to decode this audio file. Install imageio-ffmpeg or convert the file to wav/mp3 first.'
            ) from import_error

        ffmpeg_exe = imageio_ffmpeg.get_ffmpeg_exe()
        command = [
            ffmpeg_exe,
            '-hide_banner',
            '-loglevel',
            'error',
            '-i',
            input_path,
            '-vn',
            '-ac',
            '1',
            '-ar',
            '16000',
            '-f',
            'f32le',
            'pipe:1'
        ]
        completed = subprocess.run(command, stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=False)
        if completed.returncode != 0:
            message = completed.stderr.decode('utf-8', errors='ignore').strip()
            raise RuntimeError(f'Unable to decode audio file with librosa or ffmpeg. {message}') from original_error

        audio = np.frombuffer(completed.stdout, dtype=np.float32)
        return audio, 16000


def run_audio_detection(input_path: str, task_id: str):
    device = get_device()
    extractor, model = load_audio_components(device)
    audio, sr = load_audio_mono_16k(input_path)
    if audio.size == 0:
        raise RuntimeError('Audio file is empty.')
    max_samples = 16000 * 30
    audio = audio[:max_samples]
    inputs = extractor(audio, sampling_rate=16000, return_tensors='pt')
    inputs = {key: value.to(device) for key, value in inputs.items()}
    with torch.no_grad():
        outputs = model(**inputs)
    probs = tensor_softmax(outputs.logits)
    ai_score, label_probs = infer_ai_score_from_probs(probs, getattr(model.config, 'id2label', {}), fallback_positive_index=1)
    risk_score = round(float(ai_score), 4)
    return {
        'task_id': task_id,
        'data_type': 'audio',
        'detect_mode': 'audio_ai_tamper_detection',
        'summary': 'The current implementation uses a local wav2vec2-based audio deepfake classifier.',
        'risk_score': risk_score,
        'is_tampered': bool(risk_score >= 0.5),
        'tamper_regions': [],
        'evidence': [],
        'evidence_path': None,
        'details': {
            'model_id': AUDIO_MODEL_ID,
            'label_probs': label_probs,
            'duration_seconds_used': round(len(audio) / 16000.0, 2)
        }
    }


def contains_chinese(text: str) -> bool:
    return any('\u4e00' <= ch <= '\u9fff' for ch in text)


def load_text_components(model_id: str):
    tokenizer = AutoTokenizer.from_pretrained(model_id, cache_dir=HF_CACHE_DIR)
    model = AutoModelForSequenceClassification.from_pretrained(model_id, cache_dir=HF_CACHE_DIR)
    device = get_device()
    model.to(device)
    model.eval()
    return tokenizer, model, device


def classify_text_content(text: str, model_id: str):
    tokenizer, model, device = load_text_components(model_id)
    inputs = tokenizer(text, return_tensors='pt', truncation=True, max_length=512)
    inputs = {key: value.to(device) for key, value in inputs.items()}
    with torch.no_grad():
        outputs = model(**inputs)
    probs = tensor_softmax(outputs.logits)
    return infer_ai_score_from_probs(probs, getattr(model.config, 'id2label', {}), fallback_positive_index=1)


def run_text_detection(text: str, task_id: str):
    normalized = text.strip()
    if not normalized:
        raise RuntimeError('Text content is empty.')
    model_id = TEXT_ZH_MODEL_ID if contains_chinese(normalized) else TEXT_EN_MODEL_ID
    ai_score, label_probs = classify_text_content(normalized, model_id)
    risk_score = round(float(ai_score), 4)
    return {
        'task_id': task_id,
        'data_type': 'text',
        'detect_mode': 'text_ai_tamper_detection',
        'summary': 'The current implementation uses a local AI-generated text classifier.',
        'risk_score': risk_score,
        'is_tampered': bool(risk_score >= 0.5),
        'tamper_regions': [],
        'evidence': [],
        'evidence_path': None,
        'details': {
            'model_id': model_id,
            'label_probs': label_probs,
            'character_count': len(normalized)
        }
    }


def run_code_detection(text: str, task_id: str):
    normalized = text.strip()
    if not normalized:
        raise RuntimeError('Code content is empty.')

    engine = 'code-model'
    model_id = CODE_MODEL_ID
    fallback_reason = None
    try:
        tokenizer = AutoTokenizer.from_pretrained(CODE_MODEL_ID, cache_dir=HF_CACHE_DIR, trust_remote_code=True)
        model = AutoModelForSequenceClassification.from_pretrained(CODE_MODEL_ID, cache_dir=HF_CACHE_DIR, trust_remote_code=True)
        device = get_device()
        model.to(device)
        model.eval()
        inputs = tokenizer(normalized, return_tensors='pt', truncation=True, max_length=1024)
        inputs = {key: value.to(device) for key, value in inputs.items()}
        with torch.no_grad():
            outputs = model(**inputs)
        probs = tensor_softmax(outputs.logits)
        id2label = getattr(model.config, 'id2label', {})
        label_probs = {}
        human_prob = 0.0
        for idx, prob in enumerate(probs.tolist()):
            label = str(id2label.get(idx, id2label.get(str(idx), str(idx))))
            label_probs[label] = round(float(prob), 4)
            if label.upper() == 'HUMAN_GENERATED':
                human_prob = float(prob)
        risk_score = round(float(1.0 - human_prob), 4)
    except Exception as error:
        engine = 'text-model-fallback'
        model_id = TEXT_EN_MODEL_ID
        fallback_reason = str(error)
        ai_score, label_probs = classify_text_content(normalized, TEXT_EN_MODEL_ID)
        risk_score = round(float(ai_score), 4)

    details = {
        'model_id': model_id,
        'engine': engine,
        'label_probs': label_probs,
        'character_count': len(normalized)
    }
    if fallback_reason:
        details['fallback_from'] = CODE_MODEL_ID
        details['fallback_reason'] = fallback_reason

    return {
        'task_id': task_id,
        'data_type': 'code',
        'detect_mode': 'code_ai_tamper_detection',
        'summary': 'The current implementation uses a local AI-generated code classifier when available, with a text-classifier fallback.',
        'risk_score': risk_score,
        'is_tampered': bool(risk_score >= 0.5),
        'tamper_regions': [],
        'evidence': [],
        'evidence_path': None,
        'details': details
    }


def extract_docx_text(input_path: str) -> str:
    text_parts = []
    namespaces = {'w': 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'}
    xml_prefixes = (
        'word/document.xml',
        'word/header',
        'word/footer',
        'word/footnotes.xml',
        'word/endnotes.xml',
        'word/comments.xml',
    )

    try:
        with zipfile.ZipFile(input_path) as archive:
            names = [
                name for name in archive.namelist()
                if name.endswith('.xml') and any(name.startswith(prefix) for prefix in xml_prefixes)
            ]
            for name in names:
                root = ET.fromstring(archive.read(name))
                for paragraph in root.findall('.//w:p', namespaces):
                    fragments = []
                    for node in paragraph.iter():
                        tag = node.tag.rsplit('}', 1)[-1]
                        if tag == 't' and node.text:
                            fragments.append(node.text)
                        elif tag == 'tab':
                            fragments.append('\t')
                        elif tag == 'br':
                            fragments.append('\n')
                    paragraph_text = ''.join(fragments).strip()
                    if paragraph_text:
                        text_parts.append(paragraph_text)
    except zipfile.BadZipFile as error:
        raise RuntimeError('Invalid docx file. Please upload a valid .docx document.') from error
    except ET.ParseError as error:
        raise RuntimeError('Unable to parse docx content.') from error

    return '\n'.join(text_parts)


def load_text_from_args(inline_text: str, input_path: str):
    if inline_text:
        return inline_text
    if input_path:
        if Path(input_path).suffix.lower() == '.docx':
            return extract_docx_text(input_path)
        return Path(input_path).read_text(encoding='utf-8', errors='ignore')
    return ''


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--mode', required=True, choices=['face', 'audio', 'video', 'text', 'code'])
    parser.add_argument('--input', default='')
    parser.add_argument('--inline-text', default='')
    parser.add_argument('--task-id', required=True)
    parser.add_argument('--output-dir', required=True)
    args = parser.parse_args()

    Path(args.output_dir).mkdir(parents=True, exist_ok=True)

    if args.mode == 'face':
        result = run_face_detection(args.input, args.task_id, args.output_dir)
    elif args.mode == 'audio':
        result = run_audio_detection(args.input, args.task_id)
    elif args.mode == 'video':
        result = run_video_detection(args.input, args.task_id, args.output_dir)
    elif args.mode == 'text':
        result = run_text_detection(load_text_from_args(args.inline_text, args.input), args.task_id)
    elif args.mode == 'code':
        result = run_code_detection(load_text_from_args(args.inline_text, args.input), args.task_id)
    else:
        raise RuntimeError(f'Unsupported mode: {args.mode}')

    print(json.dumps(result, ensure_ascii=False))


if __name__ == '__main__':
    main()
