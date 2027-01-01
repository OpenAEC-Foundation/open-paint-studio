"""Regenerate application icons from approved Snap Store masters (requires Pillow).

Outputs in icons.json that name another generator (the web icons) are left to that script.
The SHA-256 of every icon made here is recorded in icons.json; another Pillow version can give other bytes.
"""
import base64
import hashlib
import io
import json
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
LIST = ROOT / 'docs/branding/icons.json'
apps = json.loads(LIST.read_text(encoding='utf-8'))
for app in apps:
    source = ROOT / app['source']
    if hashlib.sha256(source.read_bytes()).hexdigest() != app['sha256']:
        raise ValueError(f'Approved logo checksum differs: {source}')
    image = Image.open(source).convert('RGBA')
    if image.width != image.height:
        raise ValueError(f'Logo must be square: {source}')
    outputs = [output for output in app['outputs'] if 'generator' not in output]
    for output in outputs:
        path = ROOT / output['path']
        path.parent.mkdir(parents=True, exist_ok=True)
        suffix = path.suffix.lower()
        size = tuple(output.get('size', [512, 512]))
        if suffix == '.svg':
            buffer = io.BytesIO()
            image.resize((512, 512), Image.Resampling.LANCZOS).save(buffer, format='PNG')
            encoded = base64.b64encode(buffer.getvalue()).decode('ascii')
            path.write_text('<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 512 512"><image width="512" height="512" href="data:image/png;base64,' + encoded + '" xlink:href="data:image/png;base64,' + encoded + '"/></svg>\n', encoding='utf-8', newline='\n')
        elif suffix == '.ico':
            image.resize((256, 256), Image.Resampling.LANCZOS).save(path, sizes=[(s,s) for s in (16,24,32,48,64,128,256)])
        elif suffix == '.icns':
            # Scaled up: the approved source is 512 px and no larger original exists.
            image.resize((1024,1024), Image.Resampling.LANCZOS).save(path)
        else:
            image.resize(size, Image.Resampling.LANCZOS).save(path, optimize=True)
        output['sha256'] = hashlib.sha256(path.read_bytes()).hexdigest()
    print(app['name'] + ': ' + str(len(outputs)) + ' icons regenerated')
LIST.write_text(json.dumps(apps, indent=2, ensure_ascii=False) + '\n', encoding='utf-8', newline='\n')
