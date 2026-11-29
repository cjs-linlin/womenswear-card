from pathlib import Path
from PIL import Image, ImageDraw
p = Path(r'D:\AI-Workspace\Projects\服装平台\tests\evidence\plain-card-20261128')
for name in ['empty','list','search','no-match','last-page','create-dialog','create-validation','created','invite','operations']:
    sheet=Image.new('RGB',(1854,940),(236,236,236))
    draw=ImageDraw.Draw(sheet)
    for x,width in [(8,1440),(1456,390)]:
        draw.text((x,8),f'Current admin / {name} / {width}',fill=(0,0,0))
        with Image.open(p/f'visual-admin-{name}-{width}.png') as image:
            sheet.paste(image,(x,32))
    sheet.save(p/f'visual-admin-sheet-{name}.png')
print('Created 10 screenshot pairs; 20 source screenshots preserved.')
