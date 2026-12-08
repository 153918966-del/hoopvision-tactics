import struct
import sys
from pathlib import Path

iconset_dir = Path(sys.argv[1])
out_icns = Path(sys.argv[2])

chunks = [
    (b"icp4", "icon_16x16.png"),
    (b"icp5", "icon_32x32.png"),
    (b"icp6", "icon_32x32@2x.png"),
    (b"ic07", "icon_128x128.png"),
    (b"ic11", "icon_16x16@2x.png"),
    (b"ic12", "icon_32x32@2x.png"),
    (b"ic08", "icon_256x256.png"),
    (b"ic13", "icon_128x128@2x.png"),
    (b"ic09", "icon_512x512.png"),
    (b"ic14", "icon_256x256@2x.png"),
    (b"ic10", "icon_512x512@2x.png"),
]

body = bytearray()
for tag, filename in chunks:
    p = iconset_dir / filename
    if p.exists():
        data = p.read_bytes()
        body += tag + struct.pack(">I", 8 + len(data)) + data

header = b"icns" + struct.pack(">I", 8 + len(body))
out_icns.write_bytes(header + body)
print(f"Wrote {out_icns} ({8 + len(body)} bytes)")
