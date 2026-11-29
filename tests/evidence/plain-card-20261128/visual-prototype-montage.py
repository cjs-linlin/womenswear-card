from pathlib import Path
from PIL import Image, ImageDraw
p=Path(r'D:\AI-Workspace\Projects\服装平台\tests\evidence\plain-card-20261128')
for name in ['intro','showcase','contact','questionnaire','templates']:
    sheet=Image.new('RGB',(844,882),(236,236,236));draw=ImageDraw.Draw(sheet)
    for x,width in [(8,390),(406,430)]:
        draw.text((x,8),f'HTML prototype / {name} / {width}',fill=(0,0,0))
        with Image.open(p/f'visual-prototype-{name}-{width}.png') as image:sheet.paste(image,(x,30))
    sheet.save(p/f'visual-prototype-sheet-{name}.png')
print('Created 5 screenshot pairs; 11 original captures preserved.')
