#!/usr/bin/env python3
"""Builds public/assets from CC0 sources. Only needed to change the assets.

    pip install pyarrow fsspec aiohttp requests pillow numpy opencv-python-headless OpenEXR
    python tools/assets.py --cache /some/scratch/folder

Surfaces are Poly Haven materials: 4K maps read from the MatSynth dataset, with
ambient occlusion from Poly Haven's own 1K packed maps. Skies are Poly Haven
HDRIs. Everything used here is CC0.
"""
import argparse
import json
import os
import time
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
from pathlib import Path

import cv2
import fsspec
import numpy as np
import OpenEXR
import pyarrow.parquet as pq
import requests
from PIL import Image, ImageDraw, ImageFile, ImageFilter

Image.MAX_IMAGE_PIXELS = None
# Large progressive JPEGs need a bigger encoder buffer.
ImageFile.MAXBLOCK = 1 << 26
HF = 'https://huggingface.co/datasets'
MATSYNTH = f'{HF}/gvecchio/MatSynth/resolve/main/'
PH1K = f'{HF}/hanshuo123i/polyhaven-textures-1k/resolve/main'
ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'public' / 'assets' / 'v1'

# key: (MatSynth name, Poly Haven name, largest size)
SURFACES = {
    'concrete': ('th_concrete_wall_008', 'concrete_wall_008', 4096),
    'concrete_dark': ('th_concrete_wall_005', 'concrete_wall_005', 2048),
    'asphalt': ('th_asphalt_002', 'asphalt_02', 4096),
    # Only published here at 1K; shipped at that size rather than scaled up.
    'snow': (None, 'snow_02', 1024),
    'cobble': ('th_cobblestone_floor_005', 'cobblestone_floor_05', 4096),
    'sandstone': ('th_sandstone_blocks_005', 'sandstone_blocks_05', 4096),
    'brick': ('th_brick_wall_005', 'brick_wall_005', 4096),
    'plaster': ('th_plastered_wall', 'plastered_wall', 2048),
    'roughplaster': ('th_rough_plaster_003', 'rough_plaster_03', 2048),
    'roof': ('th_roof_009', 'roof_09', 2048),
    'plate': ('th_metal_plate', 'metal_plate', 2048),
    'corrugated': ('th_corrugated_iron', 'corrugated_iron', 2048),
    'container': ('th_container_side', 'container_side', 2048),
    'rust': ('th_rusty_metal_sheet', 'rusty_metal_sheet', 2048),
    'paintrust': ('th_rusty_metal_002', 'rusty_metal_02', 2048),
    'planks': ('th_weathered_planks', 'weathered_planks', 2048),
    # Open ground for the Wildlands.
    'rock': ('th_rock_boulder_dry', 'rock_boulder_dry', 4096),
    'sand': (None, 'sand_01', 1024),
    'grass': (None, 'aerial_grass_rock', 1024),
}
# Painted surfaces are stored grey and tinted by the game: key -> mean brightness.
GREY = {'plaster': 205, 'container': 190, 'corrugated': 185}

SKIES = {
    'noon': 'emb-ai/RoboBenchMart_pbr_hdri/resolve/main/hdri/kloofendal_48d_partly_cloudy_puresky_4k.hdr',
    'noon2': 'emb-ai/RoboBenchMart_pbr_hdri/resolve/main/hdri/qwantani_puresky_4k.hdr',
    'overcast': 'emb-ai/RoboBenchMart_pbr_hdri/resolve/main/hdri/kloofendal_overcast_puresky_4k.hdr',
    'snow': 'emb-ai/RoboBenchMart_pbr_hdri/resolve/main/hdri/overcast_soil_puresky_4k.hdr',
    'dusk': 'ZhengGuangze/HDRI/resolve/main/belfast_sunset_puresky_4k.exr',
    'dusk2': 'ZhengGuangze/HDRI/resolve/main/qwantani_dusk_1_puresky_4k.exr',
    'night': 'ZhengGuangze/HDRI/resolve/main/rooftop_night_4k.exr',
}
COLUMNS = ['name', 'basecolor', 'normal', 'roughness', 'metallic', 'height']


def download(url, path):
    if path.exists() and path.stat().st_size:
        return path
    path.parent.mkdir(parents=True, exist_ok=True)
    part = path.with_suffix(path.suffix + '.part')
    with requests.get(url, stream=True, timeout=600) as r:
        r.raise_for_status()
        with open(part, 'wb') as f:
            for chunk in r.iter_content(1 << 20):
                f.write(chunk)
    part.rename(path)
    return path


def catalogue(fs, cache):
    """Where every MatSynth material lives, read from the name columns only."""
    index = cache / 'matsynth.json'
    if index.exists():
        return json.loads(index.read_text())
    tree = requests.get('https://huggingface.co/api/datasets/gvecchio/MatSynth/tree/main/data?limit=1000', timeout=60).json()

    def read(path):
        with fs.open(MATSYNTH + path, block_size=1 << 18, cache_type='readahead') as f:
            p = pq.ParquetFile(f)
            return [{'file': path, 'group': g, 'i': i, 'name': n}
                    for g in range(p.metadata.num_row_groups)
                    for i, n in enumerate(p.read_row_group(g, columns=['name']).column('name').to_pylist())]

    files = [x['path'] for x in tree if x['path'].endswith('.parquet')]
    with ThreadPoolExecutor(12) as ex:
        rows = [r for part in ex.map(read, files) for r in part]
    index.write_text(json.dumps(rows))
    return rows


def fetch_material(fs, row, folder):
    if (folder / 'height.png').exists():
        return
    for attempt in range(4):
        try:
            with fs.open(MATSYNTH + row['file'], block_size=1 << 23, cache_type='readahead') as f:
                table = pq.ParquetFile(f).read_row_group(row['group'], columns=COLUMNS)
            break
        except Exception:
            if attempt == 3:
                raise
            time.sleep(2 ** attempt)
    data = table.slice(row['i'], 1).to_pylist()[0]
    assert data['name'] == row['name'], (data['name'], row['name'])
    folder.mkdir(parents=True, exist_ok=True)
    for column in COLUMNS[1:]:
        value = data[column]
        if value:
            (folder / f'{column}.png').write_bytes(value['bytes'] if isinstance(value, dict) else value)


def open_map(folder, name, size, mode):
    path = folder / f'{name}.png'
    if not path.exists():
        return Image.new(mode, (size, size), 0)
    img = Image.open(path)
    # 16 bit greys must be scaled down, not clipped.
    if img.mode.startswith('I'):
        img = Image.fromarray((np.asarray(img, np.float32) / 257).clip(0, 255).astype(np.uint8))
    return img.convert(mode).resize((size, size), Image.LANCZOS)


def save(img, path, quality, subsampling=0):
    path.parent.mkdir(parents=True, exist_ok=True)
    img.save(path, 'JPEG', quality=quality, subsampling=subsampling, optimize=True, progressive=True)


def write_tiers(key, color, normal, orm, largest):
    for tier, size in (('1k', 1024), ('2k', 2048), ('4k', 4096)):
        if size > largest:
            continue
        scale = lambda im: im if im.width == size else im.resize((size, size), Image.LANCZOS)
        save(scale(color), OUT / 'tex' / f'{key}_{tier}_c.jpg', 92, 2)
        save(scale(normal), OUT / 'tex' / f'{key}_{tier}_n.jpg', 93)
        save(scale(orm), OUT / 'tex' / f'{key}_{tier}_o.jpg', 90)


def build_surface(key, cache):
    matsynth, ph_name, largest = SURFACES[key]
    if matsynth is None:
        maps = [Image.open(download(f'{PH1K}/{ph_name}/{ph_name}_{kind}_1k.jpg', cache / 'ph1k' / f'{ph_name}_{kind}.jpg')).convert('RGB')
                for kind in ('diff', 'nor_gl', 'arm')]
        write_tiers(key, *maps, largest)
        return maps
    folder = cache / 'mat' / key
    color = open_map(folder, 'basecolor', largest, 'RGB')
    normal = open_map(folder, 'normal', largest, 'RGB')
    rough = open_map(folder, 'roughness', largest, 'L')
    metal = open_map(folder, 'metallic', largest, 'L')
    # Occlusion is smooth, so Poly Haven's 1K version scales up cleanly.
    try:
        arm = Image.open(download(f'{PH1K}/{ph_name}/{ph_name}_arm_1k.jpg', cache / 'arm' / f'{ph_name}.jpg'))
        occlusion = arm.convert('RGB').getchannel('R').resize((largest, largest), Image.BICUBIC)
    except Exception as error:
        print(f'  {key}: no occlusion map ({error})')
        occlusion = Image.new('L', (largest, largest), 255)
    if key in GREY:
        grey = np.asarray(color.convert('L'), np.float32)
        grey = (grey * (GREY[key] / grey.mean())).clip(0, 255).astype(np.uint8)
        color = Image.fromarray(grey).convert('RGB')
    orm = Image.merge('RGB', (occlusion, rough, metal))
    write_tiers(key, color, normal, orm, largest)
    return color, normal, orm


def crate(color, normal, orm):
    """A plank crate: the photographed boards with a frame and brace on top."""
    n = color.width
    u = n / 1024
    mask = Image.new('L', (n, n), 0)
    d = ImageDraw.Draw(mask)
    edge = int(104 * u)
    for box in ((0, 0, n, edge), (0, n - edge, n, n), (0, 0, edge, n), (n - edge, 0, n, n)):
        d.rectangle(box, fill=255)
    d.line((edge, n - edge, n - edge, edge), fill=255, width=int(110 * u))
    # Frame boards are the same wood turned a quarter, and a little paler.
    frame = color.rotate(90).point(lambda v: min(255, int(v * 1.28 + 8)))
    shadow = mask.filter(ImageFilter.GaussianBlur(14 * u))
    dark = color.point(lambda v: int(v * 0.5))
    base = Image.composite(dark, color, shadow)
    base = Image.composite(frame, base, mask)
    # Bevel the frame in the normal map.
    height = np.asarray(mask.filter(ImageFilter.GaussianBlur(5 * u)), np.float32) / 255
    dy, dx = np.gradient(height)
    nm = np.asarray(normal, np.float32) / 127.5 - 1
    nm[..., 0] -= dx * 5 * u
    nm[..., 1] += dy * 5 * u
    nm /= np.linalg.norm(nm, axis=2, keepdims=True) + 1e-6
    bevel = Image.fromarray(((nm + 1) * 127.5).clip(0, 255).astype(np.uint8))
    packed = orm.copy()
    draw, mark = ImageDraw.Draw(base), ImageDraw.Draw(packed)
    r = 13 * u
    for x in (52 * u, n - 52 * u):
        for y in (52 * u, n - 52 * u, n / 2):
            draw.ellipse((x - r, y - r, x + r, y + r), fill=(58, 54, 50))
            mark.ellipse((x - r, y - r, x + r, y + r), fill=(255, 90, 235))
    write_tiers('crate', base, bevel, packed, n)


def hazard(color, normal, orm):
    """Yellow and black warning paint, worn through to the rusty sheet."""
    n = color.width
    stripes = Image.new('L', (n, n), 0)
    d = ImageDraw.Draw(stripes)
    step = n // 4
    for x in range(-n, n * 2, step):
        d.polygon([(x, 0), (x + step // 2, 0), (x + step // 2 - n, n), (x - n, n)], fill=255)
    base = np.asarray(color, np.float32)
    lum = base.mean(axis=2, keepdims=True) / (base.mean() + 1e-6)
    paint = np.where(np.asarray(stripes)[..., None] > 127, [28, 25, 22], [222, 168, 28]) * np.clip(lum, 0.6, 1.25)
    noise = cv2.resize(np.random.default_rng(7).random((64, 64)).astype(np.float32), (n, n), interpolation=cv2.INTER_CUBIC)
    wear = np.clip((noise - 0.62) * 5, 0, 1)[..., None]
    out = Image.fromarray((paint * (1 - wear) + base * wear).clip(0, 255).astype(np.uint8))
    write_tiers('hazard', out, normal, orm, n)


def build_sky(key, cache):
    url = SKIES[key]
    source = download(f'{HF}/{url}', cache / 'sky' / f'{key}{Path(url).suffix}')
    out = OUT / 'sky' / f'{key}.hdr'
    out.parent.mkdir(parents=True, exist_ok=True)
    if source.suffix == '.exr':
        channels = OpenEXR.File(str(source)).channels()
        img = next(iter(channels.values())).pixels[..., :3][..., ::-1].astype(np.float32)
    else:
        img = cv2.imread(str(source), cv2.IMREAD_ANYDEPTH | cv2.IMREAD_COLOR)
    assert img is not None, source
    if img.shape[1] != 4096:
        img = cv2.resize(img, (4096, 2048), interpolation=cv2.INTER_AREA)
    cv2.imwrite(str(out), np.nan_to_num(img, posinf=65000).clip(0, 65000).astype(np.float32))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--cache', default=str(ROOT / '.asset-cache'))
    parser.add_argument('--skies-only', action='store_true')
    parser.add_argument('--only', nargs='*', help='rebuild just these surfaces')
    args = parser.parse_args()
    cache = Path(args.cache)
    skies_only = args.skies_only
    only = args.only
    cache.mkdir(parents=True, exist_ok=True)
    fs = fsspec.filesystem('http', client_kwargs={'trust_env': True})
    rows = {r['name']: r for r in catalogue(fs, cache)}

    with ThreadPoolExecutor(3) as ex:
        list(ex.map(lambda k: fetch_material(fs, rows[SURFACES[k][0]], cache / 'mat' / k), [k for k in SURFACES if SURFACES[k][0]]))
    print('downloaded surfaces', flush=True)
    for key in ([] if skies_only else [k for k in SURFACES if not only or k in only]):
        maps = build_surface(key, cache)
        if key == 'planks':
            crate(*maps)
        if key == 'rust':
            hazard(*maps)
        print(' ', key, flush=True)
    with ThreadPoolExecutor(4) as ex:
        list(ex.map(lambda k: build_sky(k, cache), SKIES))
    print('built skies', flush=True)

    files = {str(p.relative_to(OUT)).replace(os.sep, '/'): p.stat().st_size
             for p in sorted(OUT.rglob('*')) if p.is_file() and p.name not in ('manifest.json', 'CREDITS.md')}
    (OUT / 'manifest.json').write_text(json.dumps({'files': files}))
    sources = '\n'.join(f'| {k} | [{v[1]}](https://polyhaven.com/a/{v[1]}) |' for k, v in SURFACES.items())
    skies = '\n'.join(f'| {k} | [{Path(v).stem[:-3]}](https://polyhaven.com/a/{Path(v).stem[:-3]}) |' for k, v in SKIES.items())
    (OUT / 'CREDITS.md').write_text(
        '# Asset credits\n\nSurfaces and skies are by [Poly Haven](https://polyhaven.com), released as\n'
        '[CC0](https://creativecommons.org/publicdomain/zero/1.0/). 4K surface maps come from\n'
        'the [MatSynth](https://huggingface.co/datasets/gvecchio/MatSynth) dataset.\n'
        '`crate` and `hazard` are composed from the planks and rusty sheet.\n\n'
        f'| Surface | Source |\n| --- | --- |\n{sources}\n\n| Sky | Source |\n| --- | --- |\n{skies}\n')
    total = sum(files.values())
    print(f'{len(files)} files, {total / 1e6:.0f} MB, largest {max(files.values()) / 2**20:.1f} MiB')


if __name__ == '__main__':
    main()
