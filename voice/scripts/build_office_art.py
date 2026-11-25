"""Build local derived pixel art. Requires Pillow only for rebuilding, not Iris runtime."""
from pathlib import Path
import hashlib
import json
from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / 'assets/office'


def build():
    generated = []
    def save(image, name, recipe):
        path = ASSETS / name
        image.save(path)
        generated.append({'file': name, 'recipe': recipe, 'sha256': hashlib.sha256(path.read_bytes()).hexdigest()})
    for path in sorted(ASSETS.glob('*.png')):
        if path.stem.isupper():
            image = Image.open(path).convert('RGBA')
            box = image.getbbox()
            if box:
                save(image.crop(box), 'trim_' + path.name, {'source': path.name, 'alpha_crop': box})
    base = Image.open(ASSETS / 'floor_1.png').convert('L')
    palettes = {'blue': ('#152a37', '#47697c'), 'wood': ('#352722', '#8f6644'),
                'purple': ('#231f35', '#635773')}
    for name, (dark, light) in palettes.items():
        save(ImageOps.colorize(base, dark, light), 'floor_' + name + '.png',
             {'source': 'floor_1.png', 'dark': dark, 'light': light})
    source = Image.open(ASSETS / 'kenney_characters.png').convert('RGBA')
    def tile(col, row):
        return source.crop((col*17, row*17, col*17+16, row*17+16))
    outfits = {'iris': [(0, 1), (3, 0), (12, 0), (21, 2)],
               'research': [(0, 0), (3, 0), (15, 0), (20, 0)],
               'build': [(0, 2), (3, 0), (9, 0), (21, 2)],
               'review': [(1, 0), (3, 0), (12, 4), (20, 4)],
               'generic': [(1, 1), (3, 0), (6, 0), (21, 2)]}
    for name, layers in outfits.items():
        image = Image.new('RGBA', (16, 16))
        for col, row in layers:
            image.alpha_composite(tile(col, row))
        save(image, 'staff_' + name + '.png', {'source': 'kenney_characters.png', 'layers': layers, 'tile': 16, 'margin': 1})
    (ASSETS / 'derived.json').write_text(json.dumps({'generated': generated}, indent=2), encoding='utf-8')
    print(f'Built {len(generated)} derived PNGs; original images unchanged.')


if __name__ == '__main__':
    build()
