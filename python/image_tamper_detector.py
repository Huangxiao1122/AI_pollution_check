import argparse
import io
import json
import os
from pathlib import Path

import cv2
import numpy as np
from PIL import Image


def build_ela_map(image: Image.Image, quality: int = 90) -> np.ndarray:
    buffer = io.BytesIO()
    image.save(buffer, format='JPEG', quality=quality)
    buffer.seek(0)
    recompressed = Image.open(buffer).convert('RGB')
    original = np.asarray(image.convert('RGB')).astype(np.float32)
    compressed = np.asarray(recompressed).astype(np.float32)
    diff = np.abs(original - compressed)
    ela = diff.mean(axis=2)
    ela = cv2.GaussianBlur(ela, (5, 5), 0)
    return ela


def normalize_map(ela: np.ndarray) -> np.ndarray:
    max_value = float(ela.max())
    if max_value <= 1e-6:
        return np.zeros_like(ela, dtype=np.uint8)
    normalized = np.clip((ela / max_value) * 255.0, 0, 255)
    return normalized.astype(np.uint8)


def create_mask(normalized: np.ndarray) -> np.ndarray:
    threshold_value = max(25, int(np.percentile(normalized, 92)))
    _, mask = cv2.threshold(normalized, threshold_value, 255, cv2.THRESH_BINARY)
    kernel = np.ones((5, 5), np.uint8)
    mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, kernel)
    mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, kernel)
    return mask


def extract_regions(mask: np.ndarray) -> list:
    contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    height, width = mask.shape[:2]
    regions = []
    for contour in contours:
        x, y, w, h = cv2.boundingRect(contour)
        area = w * h
        if area < max(64, int(width * height * 0.002)):
            continue
        regions.append({
            'x': int(x),
            'y': int(y),
            'width': int(w),
            'height': int(h),
            'area': int(area)
        })
    regions.sort(key=lambda item: item['area'], reverse=True)
    return regions


def save_outputs(image: np.ndarray, normalized: np.ndarray, mask: np.ndarray, regions: list, output_dir: Path) -> dict:
    output_dir.mkdir(parents=True, exist_ok=True)

    heatmap = cv2.applyColorMap(normalized, cv2.COLORMAP_JET)
    overlay = cv2.addWeighted(image, 0.65, heatmap, 0.35, 0)
    for region in regions:
        x = region['x']
        y = region['y']
        w = region['width']
        h = region['height']
        cv2.rectangle(overlay, (x, y), (x + w, y + h), (255, 255, 255), 2)

    heatmap_path = output_dir / 'heatmap_overlay.png'
    mask_path = output_dir / 'tamper_mask.png'
    raw_heatmap_path = output_dir / 'heatmap_raw.png'

    cv2.imwrite(str(heatmap_path), overlay)
    cv2.imwrite(str(mask_path), mask)
    cv2.imwrite(str(raw_heatmap_path), normalized)

    return {
        'heatmap_overlay': str(heatmap_path),
        'tamper_mask': str(mask_path),
        'heatmap_raw': str(raw_heatmap_path)
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument('--input', required=True)
    parser.add_argument('--task-id', required=True)
    parser.add_argument('--output-dir', required=True)
    args = parser.parse_args()

    image = Image.open(args.input).convert('RGB')
    image_bgr = cv2.cvtColor(np.asarray(image), cv2.COLOR_RGB2BGR)

    ela = build_ela_map(image)
    normalized = normalize_map(ela)
    mask = create_mask(normalized)
    regions = extract_regions(mask)

    tampered_area = int(np.count_nonzero(mask))
    total_area = int(mask.shape[0] * mask.shape[1])
    area_ratio = tampered_area / total_area if total_area else 0.0
    intensity_score = float(normalized.mean() / 255.0)
    risk_score = round(min(1.0, intensity_score * 0.55 + area_ratio * 3.0), 4)
    is_tampered = bool(regions) and risk_score >= 0.08

    outputs = save_outputs(image_bgr, normalized, mask, regions, Path(args.output_dir))

    result = {
        'task_id': args.task_id,
        'data_type': 'image',
        'detect_mode': 'tamper_localization',
        'status': 'succeeded',
        'summary': 'The current implementation uses a local ELA-based detector to estimate suspicious edited regions.',
        'risk_score': risk_score,
        'is_tampered': is_tampered,
        'tamper_regions': regions,
        'tamper_region': regions,
        'evidence': [
            {
                'type': 'heatmap_overlay',
                'path': outputs['heatmap_overlay']
            },
            {
                'type': 'tamper_mask',
                'path': outputs['tamper_mask']
            },
            {
                'type': 'heatmap_raw',
                'path': outputs['heatmap_raw']
            }
        ],
        'evidence_path': outputs['heatmap_overlay'],
        'report_path': None
    }

    print(json.dumps(result, ensure_ascii=False))


if __name__ == '__main__':
    main()
