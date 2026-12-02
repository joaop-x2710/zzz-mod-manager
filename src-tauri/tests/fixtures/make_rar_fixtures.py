import struct
import sys
import zlib
from pathlib import Path

ENTRIES = [
    ("Mod/mod.ini", b"[Constants]\nglobal persist $var = 1\n"),
    ("Mod/readme.txt", b"hello from rar\n"),
]
EVIL_ENTRIES = [
    ("Mod/mod.ini", b"[Constants]\n"),
    ("..\\evil.txt", b"pwned\n"),
]
CJK_ENTRIES = [
    ("Mod日/mod.ini", b"[Constants]\nglobal persist $var = 1\n"),
]
DOS_TIME = (46 << 25) | (1 << 21) | (1 << 16)


def rar4_block(head_type, flags, body):
    size = 7 + len(body)
    tail = struct.pack("<BHH", head_type, flags, size) + body
    return struct.pack("<H", zlib.crc32(tail) & 0xFFFF) + tail


def rar4(entries):
    out = bytearray(b"Rar!\x1a\x07\x00")
    out += rar4_block(0x73, 0, struct.pack("<HI", 0, 0))
    for name, data in entries:
        raw = name.encode()
        body = struct.pack(
            "<IIBIIBBHI",
            len(data),
            len(data),
            2,
            zlib.crc32(data),
            DOS_TIME,
            29,
            0x30,
            len(raw),
            0x20,
        ) + raw
        out += rar4_block(0x74, 0x8000, body) + data
    out += rar4_block(0x7B, 0x4000, b"")
    return bytes(out)


def vint(n):
    out = bytearray()
    while True:
        b = n & 0x7F
        n >>= 7
        if n:
            out.append(b | 0x80)
        else:
            out.append(b)
            return bytes(out)


def rar5_block(fields):
    size = vint(len(fields))
    return struct.pack("<I", zlib.crc32(size + fields)) + size + fields


def rar5(entries):
    out = bytearray(b"Rar!\x1a\x07\x01\x00")
    out += rar5_block(vint(1) + vint(0) + vint(0))
    for name, data in entries:
        raw = name.encode()
        fields = (
            vint(2)
            + vint(0x0002)
            + vint(len(data))
            + vint(0x0004)
            + vint(len(data))
            + vint(0x20)
            + struct.pack("<I", zlib.crc32(data))
            + vint(0)
            + vint(0)
            + vint(len(raw))
            + raw
        )
        out += rar5_block(fields) + data
    out += rar5_block(vint(5) + vint(0) + vint(0))
    return bytes(out)


def main():
    out_dir = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).parent
    (out_dir / "sample_rar4.rar").write_bytes(rar4(ENTRIES))
    (out_dir / "sample_rar5.rar").write_bytes(rar5(ENTRIES))
    (out_dir / "sample_rar5_cjk.rar").write_bytes(rar5(CJK_ENTRIES))
    (out_dir / "evil_rar4.rar").write_bytes(rar4(EVIL_ENTRIES))


if __name__ == "__main__":
    main()
