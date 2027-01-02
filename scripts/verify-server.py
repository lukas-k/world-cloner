#!/usr/bin/env python3
"""Load a generated world in a real Minecraft server and check known blocks.

  python3 scripts/verify-server.py --accept-eula <server.jar> <java> <outDir> [workDir]

<outDir> is what `npm run generate` wrote (world folder plus probes.json).
Running the server means accepting the Minecraft EULA
(https://aka.ms/MinecraftEULA); the flag makes that explicit.
"""
import json, os, re, shutil, subprocess, sys, threading, time

if len(sys.argv) < 5 or sys.argv[1] != "--accept-eula":
    sys.exit(__doc__)
jar, java, out_dir = (os.path.abspath(a) for a in sys.argv[2:5])
work = os.path.abspath(sys.argv[5]) if len(sys.argv) > 5 else os.path.join(out_dir, "server")
meta = json.load(open(os.path.join(out_dir, "probes.json")))

shutil.rmtree(work, ignore_errors=True)
os.makedirs(work)
shutil.copytree(os.path.join(out_dir, meta["folder"]), os.path.join(work, "world"))
open(os.path.join(work, "eula.txt"), "w").write("eula=true\n")
open(os.path.join(work, "server.properties"), "w").write(
    "level-name=world\nonline-mode=false\nserver-port=25598\nspawn-protection=0\nview-distance=4\nmax-tick-time=-1\nsync-chunk-writes=false\n"
)

proc = subprocess.Popen([java, "-Xmx2G", "-jar", jar, "nogui"], cwd=work, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
lines = []
done = threading.Event()

def pump():
    for line in proc.stdout:
        lines.append(line.rstrip())
        if "Done (" in line:
            done.set()

threading.Thread(target=pump, daemon=True).start()
if not done.wait(240):
    proc.kill()
    print("\n".join(lines[-40:]))
    sys.exit("server did not start")

def send(cmd):
    proc.stdin.write(cmd + "\n")
    proc.stdin.flush()

checks = list(meta["probes"])
# Far outside the generated area the world must be empty.
checks.append({"x": 40000, "y": 64, "z": 40000, "block": "minecraft:air"})
checks.append({"x": 40000, "y": -64, "z": 40000, "block": "minecraft:air"})
for c in checks:
    send(f"forceload add {c['x']} {c['z']}")
time.sleep(4)
# Blocks renamed after the version the world is written for: the upgraded world holds the new name.
RENAMED = {}
passed = failed = 0
for c in checks:
    ok = False
    if "entity" in c:
        # An entity may have moved a little since the world was written (animals walk), or been renamed by a newer game.
        kind = c["entity"]
        mark = len(lines)
        send(f"execute positioned {c['x']} {c['y']} {c['z']} if entity @e[type={kind},distance=..24]")
        time.sleep(0.25)
        ok = any("Test passed" in l for l in lines[mark:])
        if not ok and kind == "minecraft:boat":
            mark = len(lines)
            send(f"execute positioned {c['x']} {c['y']} {c['z']} if entity @e[type=minecraft:oak_boat,distance=..24]")
            time.sleep(0.25)
            ok = any("Test passed" in l for l in lines[mark:])
        passed += ok
        failed += not ok
        if not ok:
            print(f"  no {c['entity']} near {c['x']} {c['y']} {c['z']}")
        continue
    for name in [c["block"]] + ([RENAMED[c["block"]]] if c["block"] in RENAMED else []):
        mark = len(lines)
        send(f"execute if block {c['x']} {c['y']} {c['z']} {name}")
        time.sleep(0.25)
        if any("Test passed" in l for l in lines[mark:]):
            ok = True
            break
    passed += ok
    failed += not ok
    if not ok:
        print(f"  wrong block at {c['x']} {c['y']} {c['z']}, expected {c['block']}")
time.sleep(3)
send("stop")
proc.wait(120)

log = "\n".join(lines)
# Server log lines at WARN or above, minus the server's own startup notices.
problems = [
    l for l in lines
    if re.search(r"/(WARN|ERROR|FATAL)\]|Exception", l)
    and not re.search(r"OFFLINE/INSECURE|authenticate usernames|without internet access|online-mode|Ambiguity between arguments", l)
]
print(f"checks passed: {passed}/{len(checks)}, failed: {failed}")
print(f"log problems: {len(problems)}")
for l in problems[:25]:
    print("  " + l[:300])
sys.exit(0 if passed == len(checks) and not problems else 1)
