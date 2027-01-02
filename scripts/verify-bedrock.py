#!/usr/bin/env python3
"""Load a generated Bedrock world in the official Bedrock Dedicated Server and check known blocks.

  python3 scripts/verify-bedrock.py --accept-eula <serverDir> <outDir>

<serverDir> is the unpacked Linux server from https://www.minecraft.net/download/server/bedrock
<outDir>    is what `EDITION=bedrock npm run generate` wrote (world folder plus probes.json).

The server is a Linux x86-64 program; it is run in Docker (ubuntu:24.04, emulated on
other machines), which must be running. Downloading and running it means accepting
the Minecraft EULA (https://aka.ms/MinecraftEULA); the flag makes that explicit.
"""
import json, os, re, shutil, subprocess, sys, threading, time

if len(sys.argv) < 4 or sys.argv[1] != "--accept-eula":
    sys.exit(__doc__)
server, out_dir = (os.path.abspath(a) for a in sys.argv[2:4])
repo = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
meta = json.load(open(os.path.join(out_dir, "probes.json")))

shutil.rmtree(os.path.join(server, "worlds"), ignore_errors=True)
shutil.copytree(os.path.join(out_dir, meta["folder"]), os.path.join(server, "worlds", "world"))
props = open(os.path.join(server, "server.properties")).read()
for key, value in (("level-name", "world"), ("content-log-console-output-enabled", "true"), ("allow-cheats", "true")):
    props = re.sub(rf"(?m)^{key}=.*$", f"{key}={value}", props)
open(os.path.join(server, "server.properties"), "w").write(props)

# What each probed block is called in Bedrock, from the generated table.
names = {}
for m in re.finditer(r"""^\s+['"]([^'"]+)['"]: \[['"]([^'"]+)['"]""", open(os.path.join(repo, "src/gen/bedrockBlocks.ts")).read(), re.M):
    names.setdefault(m.group(1).split("[")[0], m.group(2))

command = ["docker", "run", "--rm", "-i", "--platform", "linux/amd64", "-v", f"{server}:/bds", "-w", "/bds", "ubuntu:24.04", "bash", "-c",
           "apt-get update -qq >/dev/null 2>&1; apt-get install -y -qq libcurl4 >/dev/null 2>&1; LD_LIBRARY_PATH=. ./bedrock_server"]
proc = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
lines = []
started = threading.Event()

def pump():
    for line in proc.stdout:
        lines.append(line.rstrip())
        if "Server started" in line:
            started.set()

threading.Thread(target=pump, daemon=True).start()
if not started.wait(600):
    proc.kill()
    print("\n".join(lines[-40:]))
    sys.exit("server did not start")

def send(cmd):
    proc.stdin.write(cmd + "\n")
    proc.stdin.flush()

probes = [p for p in meta["probes"] if "block" in p and p["block"].split("[")[0] in names]
# Nobody is in the world to keep it loaded: ticking areas do (the game allows ten).
places = []
for p in probes:
    if (p["x"] >> 4, p["z"] >> 4) not in places and len(places) < 10:
        places.append((p["x"] >> 4, p["z"] >> 4))
        send(f"tickingarea add circle {p['x']} {p['y']} {p['z']} 1 probe{len(places)}")
time.sleep(25)
mark = len(lines)
asked = [p for p in probes if (p["x"] >> 4, p["z"] >> 4) in places]
for p in asked:
    send(f"testforblock {p['x']} {p['y']} {p['z']} {names[p['block'].split('[')[0]].replace('minecraft:', '')}")
    time.sleep(1.2)
time.sleep(4)
send("stop")
try:
    proc.wait(90)
except subprocess.TimeoutExpired:
    proc.kill()

version = next((l.split("Version:")[1].strip() for l in lines if "Version:" in l), "?")
found = sum("Successfully found the block" in l for l in lines[mark:])
problems = [l for l in lines if re.search(r"\bERROR\b", l) or "unknown block" in l.lower()]
for l in lines[mark:]:
    if "testforblock" in l.lower() or "did not match" in l.lower() or "is not" in l.lower():
        print("  " + l[:200])
print(f"Bedrock server {version}: blocks found {found}/{len(asked)}")
print(f"log problems: {len(problems)}")
for l in problems[:20]:
    print("  " + l[:200])
sys.exit(0 if found == len(asked) and asked and not problems else 1)
