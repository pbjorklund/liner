# /// script
# dependencies = ["pillow", "numpy"]
# ///
"""Make the print layers for the landing page. Run: uv run scripts/sleeve.py PHOTO

Hero: give Liner a jazz sleeve using William P. Gottlieb's 1946 Lester Young
portrait (public domain). The mask follows the 888 x 950 Wikimedia scan:
https://upload.wikimedia.org/wikipedia/commons/f/f4/Lester_Young_%28Gottlieb_09441%29.jpg
https://www.loc.gov/item/2023868430/

The sleeve is editorial artwork. The reader section instead uses the app's
screenshots from scripts/shot.mjs to show each action at desktop/phone size.
"""
from pathlib import Path
import sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

root = Path(__file__).resolve().parents[1]
site = root / 'site'
rng = np.random.default_rng(42)
photo = Image.open(sys.argv[1]).convert('L')
if photo.size != (888, 950):
    raise ValueError('Use the 888 by 950 scan of Gottlieb 09441')
mask = Image.new('L', photo.size)
pen = ImageDraw.Draw(mask)
pen.polygon([(82,334),(80,300),(84,276),(98,245),(118,223),(153,207),(191,200),(231,202),(259,211),(284,232),(302,259),(312,288),(313,326),(305,357),(299,363),(320,362),(361,357),(387,343),(401,314),(421,294),(445,289),(466,304),(482,321),(473,340),(497,377),(511,379),(529,406),(574,481),(593,486),(600,500),(610,513),(624,518),(636,507),(665,498),(692,498),(714,508),(726,525),(709,552),(700,570),(703,605),(739,698),(758,731),(771,741),(789,792),(810,827),(839,950),(0,950),(0,871),(78,855),(90,782),(74,704),(54,636),(49,553),(57,510),(79,468),(96,450),(108,445),(110,416),(99,404),(86,376)],fill=255)
pen.polygon([(271,449),(289,421),(306,388),(352,376),(391,363),(427,329),(442,329),(469,368),(537,500),(513,525),(480,517),(448,533),(400,541),(354,508)],fill=0)
pen.polygon([(482,579),(524,553),(553,578),(593,646),(634,709),(601,749),(553,756),(500,745),(468,714),(442,649),(484,632)],fill=0)
pen.polygon([(474,355),(566,473),(586,486),(552,426),(513,375)],fill=0)
# Let the portrait run off the lower edge, as on a printed 12-inch jacket.
box=(50,196,808,917)
size=(1210,1151)
alpha=mask.crop(box).resize(size).filter(ImageFilter.GaussianBlur(1))
gray=np.asarray(photo.crop(box).resize(size),dtype=float)
y,x=np.indices(gray.shape)
ink=np.clip((gray-37)/158,0,1)**.8
screen=(np.cos((x*.92+y*.39)*1.02)+np.sin((y*.92-x*.39)*1.02))/4
weight=np.clip((ink+screen*.64-.44+rng.normal(0,.045,gray.shape))*4+.5,0,1)
color=np.array([21,21,19])+weight[:,:,None]*np.array([219,212,185])
color+=rng.normal(0,6,gray.shape)[:,:,None]
image=Image.fromarray(np.uint8(np.clip(color,0,255)))
image.putalpha(alpha)
image.save(site/'art/young.webp',quality=89,method=6)
Image.fromarray(np.uint8(np.clip(rng.normal(132,49,(256,256)),0,255))).save(site/'art/grain.png')
