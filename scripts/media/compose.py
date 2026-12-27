#!/usr/bin/env python3
"""Put the share picture, the map-and-world picture and the demo video together.

  python3 scripts/media/compose.py <flow.webm> <orbit.webm> <orbit lead-in seconds> <top-down preview.png>

Reads the 3D stills from marketing/media (PNG, as shot.mjs writes them), writes
JPEGs there and public/og.jpg. Needs Pillow and ffmpeg.
"""
import os, subprocess, sys, tempfile
from PIL import Image, ImageDraw, ImageFont

flow, orbit, lead_in, top_down = sys.argv[1:5]
MEDIA = "marketing/media"
INK = (22, 33, 28)
BOLD = "/System/Library/Fonts/Supplemental/Arial Bold.ttf"
REGULAR = "/System/Library/Fonts/Supplemental/Arial.ttf"

hero = Image.open(f"{MEDIA}/hallstatt-3d.png").convert("RGB")

# Share picture, 1200 x 630: the world on top, the name on a band below.
W, H, band = 1200, 630, 150
pic = hero.resize((W, int(hero.height * W / hero.width)))
top = (pic.height - (H - band)) // 2 + 40
card = Image.new("RGB", (W, H), INK)
card.paste(pic.crop((0, top, W, top + H - band)), (0, 0))
d = ImageDraw.Draw(card)
d.rectangle((0, H - band, W, H - band + 6), fill=(255, 200, 61))
d.text((48, H - band + 26), "World Cloner", font=ImageFont.truetype(BOLD, 62), fill=(255, 255, 255))
d.text((50, H - band + 100), "Turn a real place into a Minecraft world. Free, in your browser.", font=ImageFont.truetype(REGULAR, 28), fill=(228, 232, 223))
card.save("public/og.jpg", quality=86, optimize=True)

# The top-down picture of the world next to the 3D view.
flat = Image.open(top_down).convert("RGB")
flat.save(f"{MEDIA}/hallstatt-top.png")
h = 900
left = flat.resize((int(flat.width * h / flat.height), h))
right = hero.resize((int(hero.width * h / hero.height), h))
pair = Image.new("RGB", (left.width + right.width + 12, h), INK)
pair.paste(left, (0, 0))
pair.paste(right, (left.width + 12, 0))
pair.save(f"{MEDIA}/hallstatt-map-and-world.jpg", quality=88)

for name in os.listdir(MEDIA):
    if name.endswith("-3d.png"):
        Image.open(f"{MEDIA}/{name}").convert("RGB").save(f"{MEDIA}/{name[:-4]}.jpg", quality=88)
        os.remove(f"{MEDIA}/{name}")

# Video: the app, then the flight, each with a caption on a strip below the picture.
with tempfile.TemporaryDirectory() as tmp:
    for name, text in [("cap1", "Mark any place on the map"), ("cap2", "Get it as a Minecraft world")]:
        strip = Image.new("RGBA", (1280, 80), INK + (255,))
        draw = ImageDraw.Draw(strip)
        font = ImageFont.truetype(BOLD, 36)
        draw.text(((1280 - draw.textlength(text, font=font)) / 2, 19), text, font=font, fill=(255, 255, 255, 255))
        strip.save(f"{tmp}/{name}.png")
    part = "fps=30,scale=1280:720,setsar=1,pad=1280:800:0:0"
    graph = f"[0:v]{part}[a0];[a0][2:v]overlay=0:720[a];[1:v]{part}[b0];[b0][3:v]overlay=0:720[b];[a][b]concat=n=2:v=1[v]"
    subprocess.run(
        ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-ss", "2.8", "-i", flow, "-ss", lead_in, "-t", "10.8", "-i", orbit,
         "-i", f"{tmp}/cap1.png", "-i", f"{tmp}/cap2.png", "-filter_complex", graph, "-map", "[v]",
         "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "24", "-movflags", "+faststart", f"{MEDIA}/world-cloner-demo.mp4"],
        check=True,
    )
print("wrote public/og.jpg and", MEDIA)
