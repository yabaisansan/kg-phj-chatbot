#!/usr/bin/env python3
"""픽셀 그림 텍스트(art/pixel/*.txt)를 게임용 SVG(public/game-data/pixel-art/*.svg)로 만든다.

사용법 (chatbot 폴더에서):
    python3 scripts/build-pixel-art.py            # SVG 만들기
    python3 scripts/build-pixel-art.py --preview  # + 확인용 확대 PNG(art/pixel/_preview.png)

텍스트 파일 형식:
    # 메모 (무시)
    a=#202020 b=#fdd9ae ...     ← 글자 하나 = 색 하나
    ---
    ..aaaa..                     ← 한 글자 = 게임 속 1px, '.'은 투명
    .abbbba.

- 모든 줄은 길이가 같아야 한다.

변형 파일(관객용 색 바꾸기·앉은 자세)은 그림 없이 이렇게만 적어도 된다:
    base=veteran_1               ← 이 그림을 바탕으로
    pose=sit                     ← (선택) 다리를 접어 앉은 자세로
    pose=back swap=be>c head=19  ← (선택) 뒷모습: 위에서 19줄(머리) 안의 b·e 글자를 c(머리카락)로 바꾼다
    a=#5a3a22 j=#b03030          ← 바꿀 색만 적는다
- 캔버스는 기존 캐릭터와 같은 32×48(그림이 더 넓으면 그만큼 넓힘). 발이 바닥선에 닿게
  아래쪽에 맞추고 가운데 정렬한다. (그림자는 넣지 않는다)
- SVG는 정수 좌표 사각형만 쓰므로(crispEdges) 게임에서 1px도 번지지 않는다.
"""
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / 'art' / 'pixel'
OUT = ROOT / 'public' / 'game-data' / 'pixel-art'
CANVAS_W, CANVAS_H, FLOOR = 32, 48, 47      # 그림 맨 아랫줄(발)이 FLOOR-1에 온다 — 임시 그림의 발 위치와 같음


def read_raw(path: Path):
    palette, rows, opts, body = {}, [], {}, False
    for line in path.read_text(encoding='utf-8').splitlines():
        s = line.strip()
        if not s or s.startswith('#'):
            continue
        if s == '---':
            body = True
            continue
        if body:
            rows.append(s)
            continue
        for pair in s.split():
            k, v = pair.split('=')
            (opts if k in ('base', 'pose', 'swap', 'head') else palette)[k] = v
    return palette, rows, opts


def sit(rows):
    """서 있는 그림 → 앉은 그림: 다리를 지우고 발밑에 접은 다리(3줄)를 붙인다."""
    def segs(r):
        out, x = [], 0
        while x < len(r):
            if r[x] != '.':
                x0 = x
                while x < len(r) and r[x] != '.':
                    x += 1
                out.append((x0, x - 1))
            else:
                x += 1
        return out
    last = segs(rows[-1])
    lo, hi = last[0][0], last[-1][1]
    i = len(rows) - 1
    while i > 0 and len(segs(rows[i - 1])) == 2 and segs(rows[i - 1])[0][0] >= lo - 1 and segs(rows[i - 1])[-1][1] <= hi + 1:
        i -= 1                                             # 위로 올라가며 다리 줄을 찾는다
    leg = rows[i][lo]
    body = rows[:i]
    w = len(rows[0])
    knees = ''.join(leg if lo - 2 <= x <= hi + 2 else '.' for x in range(w))
    return body + [knees, knees, ''.join(leg if lo - 1 <= x <= hi + 1 else '.' for x in range(w))]


def parse(path: Path, seen=()):
    palette, rows, opts = read_raw(path)
    if 'base' in opts:                                     # 다른 그림을 바탕으로 한 변형
        if opts['base'] in seen:
            raise SystemExit(f'{path.name}: base가 서로를 가리킵니다')
        bpal, brows = parse(SRC / f"{opts['base']}.txt", seen + (path.stem,))
        palette, rows = {**bpal, **palette}, rows or brows
    if opts.get('pose') == 'back':                         # 뒷모습: 머리 부분의 얼굴·눈·안경을 머리카락 색으로 덮는다
        src_chars, _, to = opts.get('swap', '').partition('>')
        head = int(opts.get('head', len(rows) // 2))
        if not src_chars or len(to) != 1:
            raise SystemExit(f'{path.name}: pose=back에는 swap=바꿀글자>머리카락글자 가 필요합니다')
        rows = [''.join(to if (y < head and ch in src_chars) else ch for ch in r) for y, r in enumerate(rows)]
    if opts.get('pose') == 'sit':
        rows = sit(rows)
    if not rows:
        raise SystemExit(f'{path.name}: 그림 줄이 없습니다')
    widths = {len(r) for r in rows}
    if len(widths) != 1:
        bad = [f'{i + 1}번째 줄 {len(r)}칸' for i, r in enumerate(rows) if len(r) != len(rows[0])]
        raise SystemExit(f'{path.name}: 줄 길이가 다릅니다 (첫 줄 {len(rows[0])}칸) — {", ".join(bad)}')
    unknown = {c for r in rows for c in r} - set(palette) - {'.'}
    if unknown:
        raise SystemExit(f'{path.name}: 색이 정해지지 않은 글자 {sorted(unknown)}')
    return palette, rows


def layout(rows):
    w, h = len(rows[0]), len(rows)
    cw = max(CANVAS_W, w)
    ox, oy = (cw - w) // 2, FLOOR - h
    if oy < 0:
        raise SystemExit(f'그림 높이 {h}px이 너무 큽니다 (최대 {FLOOR}px)')
    return cw, ox, oy


def to_svg(palette, rows):
    cw, ox, oy = layout(rows)
    rects = []
    for y, row in enumerate(rows):          # 같은 색이 이어지는 칸은 사각형 하나로 합친다
        x = 0
        while x < len(row):
            c = row[x]
            n = 1
            while x + n < len(row) and row[x + n] == c:
                n += 1
            if c != '.':
                rects.append(f'<rect x="{ox + x}" y="{oy + y}" width="{n}" height="1" fill="{palette[c]}"/>')
            x += n
    return (f'<svg xmlns="http://www.w3.org/2000/svg" width="{cw}" height="{CANVAS_H}" '
            f'viewBox="0 0 {cw} {CANVAS_H}" shape-rendering="crispEdges">\n' + '\n'.join(rects) + '\n</svg>\n')


def preview(items, zoom=6):
    from PIL import Image, ImageDraw
    cell = (CANVAS_W + 4) * zoom
    cols = min(len(items), 8)
    rows_n = (len(items) + cols - 1) // cols
    sheet = Image.new('RGBA', (cols * cell, rows_n * (CANVAS_H * zoom + 18)), (98, 140, 70, 255))
    d = ImageDraw.Draw(sheet)
    for i, (name, palette, rows) in enumerate(items):
        cw, ox, oy = layout(rows)
        im = Image.new('RGBA', (cw, CANVAS_H), (0, 0, 0, 0))
        px = im.load()
        for y, row in enumerate(rows):
            for x, c in enumerate(row):
                if c != '.':
                    v = palette[c].lstrip('#')
                    px[ox + x, oy + y] = (int(v[0:2], 16), int(v[2:4], 16), int(v[4:6], 16), 255)
        im = im.resize((cw * zoom, CANVAS_H * zoom), Image.NEAREST)
        x0, y0 = (i % cols) * cell, (i // cols) * (CANVAS_H * zoom + 18)
        sheet.alpha_composite(im, (x0, y0))
        d.text((x0 + 4, y0 + CANVAS_H * zoom + 2), name, fill=(255, 255, 255, 255))
    out = SRC / '_preview.png'
    sheet.save(out)
    print(f'미리보기 → {out.relative_to(ROOT)}')


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    items = []
    for f in sorted(SRC.glob('*.txt')):
        palette, rows = parse(f)
        (OUT / f'{f.stem}.svg').write_text(to_svg(palette, rows), encoding='utf-8')
        items.append((f.stem, palette, rows))
        print(f'{f.name} → pixel-art/{f.stem}.svg ({len(rows[0])}×{len(rows)})')
    if '--preview' in sys.argv and items:
        preview(items)


if __name__ == '__main__':
    main()
