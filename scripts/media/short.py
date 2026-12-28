#!/usr/bin/env python3
"""Make the upright (9:16) version of the demo video for YouTube Shorts.

  python3 scripts/media/short.py

Reads marketing/media/world-cloner-demo.mp4, writes
marketing/media/world-cloner-short.mp4 (1080 x 1920). The video sits in the
middle over a blurred copy of itself; the name is above it, the address below.
Needs Pillow and ffmpeg.
"""
import os, subprocess, tempfile
from PIL import Image, ImageDraw, ImageFont

MEDIA = "marketing/media"
W, H = 1080, 1920
BOLD = "/System/Library/Fonts/Supplemental/Arial Bold.ttf"
REGULAR = "/System/Library/Fonts/Supplemental/Arial.ttf"
INK = (22, 33, 28, 235)
SUN = (255, 200, 61, 255)

# The demo is 1280 x 800; at full width it is 675 high.
video_h = round(800 * W / 1280)
video_y = (H - video_h) // 2 - 40

text = Image.new("RGBA", (W, H), (0, 0, 0, 0))
d = ImageDraw.Draw(text)


def centred(y, words, font, fill):
    width = d.textlength(words, font=font)
    d.text(((W - width) / 2, y), words, font=font, fill=fill)


# Above the video: what it is.
d.rectangle((0, video_y - 330, W, video_y), fill=INK)
centred(video_y - 290, "Any real place", ImageFont.truetype(BOLD, 92), (255, 255, 255, 255))
centred(video_y - 180, "as a Minecraft world", ImageFont.truetype(BOLD, 76), SUN)
centred(video_y - 76, "Free, in your browser. Java Edition.", ImageFont.truetype(REGULAR, 40), (228, 232, 223, 255))

# Below the video: where to get it, and the line Mojang asks fan projects to carry.
bottom = video_y + video_h
d.rectangle((0, bottom, W, bottom + 250), fill=INK)
d.rectangle((0, bottom, W, bottom + 8), fill=SUN)
centred(bottom + 48, "worldcloner.app", ImageFont.truetype(BOLD, 84), (255, 255, 255, 255))
centred(bottom + 160, "Not an official Minecraft product. Not approved by", ImageFont.truetype(REGULAR, 28), (200, 206, 196, 255))
centred(bottom + 196, "or associated with Mojang or Microsoft.", ImageFont.truetype(REGULAR, 28), (200, 206, 196, 255))

with tempfile.TemporaryDirectory() as tmp:
    overlay = os.path.join(tmp, "text.png")
    text.save(overlay)
    graph = (
        f"[0:v]split[a][b];"
        f"[a]scale={W}:{H}:force_original_aspect_ratio=increase,crop={W}:{H},boxblur=30:4,eq=brightness=-0.12[back];"
        f"[b]scale={W}:{video_h}[front];"
        f"[back][front]overlay=0:{video_y}[mid];"
        f"[mid][1:v]overlay=0:0,format=yuv420p[out]"
    )
    subprocess.run(
        ["ffmpeg", "-y", "-loglevel", "error", "-i", f"{MEDIA}/world-cloner-demo.mp4", "-i", overlay,
         "-filter_complex", graph, "-map", "[out]", "-r", "30", "-c:v", "libx264", "-crf", "20",
         "-preset", "slow", "-movflags", "+faststart", f"{MEDIA}/world-cloner-short.mp4"],
        check=True,
    )
print(f"wrote {MEDIA}/world-cloner-short.mp4")
