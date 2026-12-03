"""Regenerate checked-in branding artwork. Requires Python and Pillow."""
import json
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

root = Path(__file__).resolve().parent.parent
brand = json.loads((root / 'config/branding.json').read_text(encoding='utf-8'))
assets = root / 'build/assets'
assets.mkdir(parents=True, exist_ok=True)
scale = 4
logo = Image.new('RGBA', (256*scale, 256*scale))
draw = ImageDraw.Draw(logo)
draw.rounded_rectangle((8*scale, 8*scale, 248*scale, 248*scale), radius=48*scale, fill='#192d4c')
points = [(64,188), (64,68), (87,68), (168,148), (168,68), (192,68), (192,188), (169,188), (88,108), (88,188)]
draw.polygon([(x*scale,y*scale) for x,y in points], fill='#78dcd0')
logo.resize((512,512), Image.Resampling.LANCZOS).save(assets/'app.png')
logo.resize((64,64), Image.Resampling.LANCZOS).save(assets/'tray.png')
logo.resize((256,256), Image.Resampling.LANCZOS).save(assets/'app.ico', sizes=[(16,16),(24,24),(32,32),(48,48),(64,64),(128,128),(256,256)])

logo.save(assets/'app.icns', sizes=[(16,16),(32,32),(64,64),(128,128),(256,256),(512,512),(1024,1024)])
# Monochrome menu-bar glyph, with a Retina representation for macOS.
mask = Image.new('RGBA', (88,88))
md = ImageDraw.Draw(mask)
md.polygon([((x-64)/128*72+8, (y-68)/120*68+10) for x,y in points], fill=(0,0,0,255))
mask.resize((22,22), Image.Resampling.LANCZOS).save(assets/'trayTemplate.png')
mask.resize((44,44), Image.Resampling.LANCZOS).save(assets/'trayTemplate@2x.png')

def font(size, bold=False):
    return ImageFont.truetype(str(Path('C:/Windows/Fonts')/('segoeuib.ttf' if bold else 'segoeui.ttf')), size)

# NSIS uses native-size 24-bit bitmaps for the welcome/finish and page header.
side = Image.new('RGB', (164,314))
d = ImageDraw.Draw(side)
for y in range(314):
    d.line((0,y,164,y), fill=(16+int(y/314*9), 31+int(y/314*14), 54+int(y/314*22)))
for radius in [65,95,125]:
    d.ellipse((124-radius,240-radius,124+radius,240+radius), outline='#28455c', width=1)
side.paste(logo.resize((76,76),Image.Resampling.LANCZOS),(18,26),logo.resize((76,76),Image.Resampling.LANCZOS))
d.text((23,121),'NEXUS',font=font(23,True),fill='#f4f8ff')
d.text((23,148),'NORTH',font=font(23,True),fill='#78dcd0')
d.line((24,194,57,194),fill='#78dcd0',width=2)
d.text((24,213),'Your workspace,',font=font(11),fill='#b6c8da')
d.text((24,231),'connected.',font=font(11),fill='#b6c8da')
d.text((24,286),'DESKTOP WORKSPACE',font=font(8),fill='#a4bacd')
side.save(assets/'installer-sidebar.bmp')
header=Image.new('RGB',(150,57),'white')
mark=logo.resize((40,40),Image.Resampling.LANCZOS)
header.paste(mark,(4,8),mark)
h=ImageDraw.Draw(header)
h.text((52,10),'Nexus',font=font(14,True),fill='#192d4c')
h.text((52,29),'North',font=font(13),fill='#267f80')
header.save(assets/'installer-header.bmp')
# PNG review artifact, not included in the installed application.
preview=Image.new('RGB',(340,354),'#edf1f6')
preview.paste(side,(16,20))
preview.paste(header,(184,20))
preview.save(assets/'installer-artwork.png')
dmg = Image.new('RGB', (620,420), '#f5f7fb')
mark = logo.resize((48,48), Image.Resampling.LANCZOS)
dmg.paste(mark, (38,32), mark)
dd = ImageDraw.Draw(dmg)
dd.text((102,34), brand['name'], font=font(24,True), fill='#192d4c')
dd.text((103,68), brand['tagline'], font=font(12), fill='#64748b')
dd.line((278,195,340,195), fill='#39a9a6', width=3)
dd.line((326,181,340,195,326,209), fill='#39a9a6', width=3)
dd.text((182,343), 'Drag the app into Applications', font=font(16), fill='#53627a')
dmg.save(assets/'dmg-background.png')
print('Generated Windows and macOS icons and installer artwork')

