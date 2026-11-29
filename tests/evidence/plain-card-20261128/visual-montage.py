from pathlib import Path
from PIL import Image, ImageDraw
p = Path(r'D:\AI-Workspace\Projects\服装平台\tests\evidence\plain-card-20261128')
names = ['login','opening-code','intro','intro-editor','showcase-empty','showcase-items','contact','cards-empty','cards-items','notification-unbound','notification-active']
for start in range(0,len(names),2):
    selected = names[start:start+2]
    sheet = Image.new('RGB',(844,len(selected)*882),(236,236,236))
    draw = ImageDraw.Draw(sheet)
    for row,name in enumerate(selected):
        for column,width in enumerate([390,430]):
            x = 8 if column == 0 else 406
            y = row*882
            draw.text((x,y+6),f'{name} {width} / WCC web mapping',fill=(0,0,0))
            with Image.open(p / f'visual-mini-{name}-{width}-web-map.png') as image:
                sheet.paste(image,(x,y+30))
    sheet.save(p / f'visual-mini-sheet-{start//2+1}.png')
print('Created 6 screenshot sheets; 22 source screenshots preserved.')
