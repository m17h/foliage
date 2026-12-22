"""Cuts, cleans and levels the recordings of sources.json into one strip per set (32-bit float, 48 kHz, mono).

  python -I prepare.py <sources.json> <folder with the downloaded files> <output folder>

Needs numpy, scipy and soundfile. Each take: found at its time (or, for "auto", picked from the file's
separate hits), rumble removed, tape hiss lowered, trimmed to its start and its end, peak at -1 dBFS.
Takes lie end to end with 60 ms of silence between them; takes.json says where each one is.
"""
import glob, json, os, sys
from math import gcd
import numpy as np
import soundfile as sf
from scipy.signal import butter, sosfiltfilt, resample_poly, stft, istft

SR = 48000
GAP = int(SR * 0.06)
spec, folder, out = sys.argv[1:4]
sources = json.load(open(spec, encoding='utf8'))


def load(name):
    pattern = glob.escape(name[2:]) + '.wav' if name.startswith('V:') else glob.escape(name) + '*'
    path = glob.glob(os.path.join(folder, '**', pattern), recursive=True)[0]
    x, sr = sf.read(path, dtype='float64', always_2d=True)
    x = x.mean(1)
    if sr != SR:
        g = gcd(sr, SR)
        x = resample_poly(x, SR // g, sr // g)
    return sosfiltfilt(butter(2, 28, 'hp', fs=SR, output='sos'), x)


def clean(x, floor=0.16):
    """Lowers steady hiss and hum: each band is turned down where it is near its quietest level in the file."""
    f, t, X = stft(x, SR, nperseg=1024, noverlap=768)
    m = np.abs(X)
    noise = np.percentile(m, 8, axis=1, keepdims=True) * 1.9
    g = np.clip(1 - (noise / (m + 1e-12)) ** 2, 0, 1) ** 0.5
    k = np.ones(5) / 5
    g = np.apply_along_axis(lambda v: np.convolve(v, k, 'same'), 0, g)
    g = np.maximum(floor, g)
    # An attack opens at once; what follows closes slowly, so nothing chirps.
    for i in range(1, g.shape[1]):
        g[:, i] = np.maximum(g[:, i], g[:, i - 1] * 0.8)
    _, y = istft(X * g, SR, nperseg=1024, noverlap=768)
    y = y[: len(x)]
    return np.pad(y, (0, len(x) - len(y)))


def env(x, w=96):
    n = len(x) // w
    return np.sqrt((x[: n * w].reshape(n, w) ** 2).mean(1) + 1e-14)


def cut(x, at, longest, before=0.25, after=0.5, loose=False):
    """The take that starts near `at` seconds: from its attack to where it has died away."""
    a, b = max(0, int((at - before) * SR)), min(len(x), int((at + after) * SR))
    e = 20 * np.log10(env(x[a:b]))
    level = 20 * np.log10(np.abs(x[a : min(len(x), int((at + longest) * SR))]).max() + 1e-12)
    loud = np.where(e > level - 24)[0]
    start = a + (loud[0] if len(loud) else 0) * 96
    # Back to where the attack begins.
    while start > a and np.sqrt((x[max(0, start - 96) : start] ** 2).mean() + 1e-14) > 10 ** ((level - 42) / 20):
        start -= 96
    if not loose:
        # Hits start on their attack, so layers land together.
        e = 20 * np.log10(env(x[start : start + int(longest * SR)], 48))
        start += max(0, int(np.argmax(e > e.max() - 11)) - 4) * 48
    start = max(0, start - (96 if loose else 0))
    y = x[start : start + int(longest * SR)].copy()
    e = 20 * np.log10(env(y, 480))
    top = int(np.argmax(e))
    # The next separate hit, or silence, ends it.
    low = e[top]
    end = len(e)
    for i in range(top + 4, len(e)):
        low = min(low, e[i])
        if e[i] > low + 14 and low < e[top] - 20 and i * 0.01 > 0.12:
            end = i - 1
            break
        if e[i] < e[top] - 58:
            end = i
            break
    return y[: max(960, end * 480)]


def hits(x, skip=0.0, until=1e9):
    """Start times of the file's separate hits, loudest first."""
    e = 20 * np.log10(env(x, 480))
    found = []
    i = int(skip * 100)
    while i < min(len(e) - 30, until * 100):
        if e[i] > e.max() - 14 and e[i] == e[i : i + 12].max() and e[max(0, i - 12) : i].min() < e[i] - 14:
            after = e[i + 1 : i + 60]
            found.append((i * 0.01, e[i], e[i] - np.median(after)))
            i += 20
        i += 1
    return found


def finish(y, bed):
    fade_in = SR // 100 if bed else 24
    y[:fade_in] *= np.linspace(0, 1, fade_in)
    n = min(len(y) // 3, SR // 50 if bed else int(SR * 0.08))
    y[-n:] *= np.cos(np.linspace(0, np.pi / 2, n))
    return y * (0.891 / np.abs(y).max())


takes = {}
files = {}
for name, s in sources['sets'].items():
    cuts = []
    if 'auto' in s:
        key, count = s['auto'][0], s['auto'][1]
        x = files.setdefault(key, None)
        x = files[key] = clean(load(key)) if x is None else x
        h = sorted(hits(x, *(s['auto'][2:] or [0.2])), key=lambda v: -v[1] - v[2] * 0.5)[:count]
        cuts = [(key, cut(x, t, s['max'], 0.08, 0.1, s.get('loose'))) for t, _, _ in sorted(h)]
    for take in s.get('takes', []):
        key = take[0]
        if files.get(key) is None:
            raw = load(key)
            files[key] = raw if key.startswith('V:') else clean(raw)
        x = files[key]
        if s.get('bed'):
            y = x[int(take[1] * SR) : int((take[1] + s['max']) * SR)].copy()
        else:
            y = cut(x, take[1] if len(take) > 1 else 0.02, s['max'], *((s.get('before', 0.3), 0.5) if len(take) > 1 else (0.02, 0.6)), s.get('loose'))
        cuts.append((key, y))
    strip, where, at = [], [], 0
    for _, y in cuts:
        if 'hp' in s:
            y = sosfiltfilt(butter(2, s['hp'], 'hp', fs=SR, output='sos'), y)
        y = finish(y, s.get('bed'))
        where.append([round(at / SR, 4), round((at + len(y)) / SR, 4)])
        strip += [y, np.zeros(GAP)]
        at += len(y) + GAP
    np.concatenate(strip).astype('<f4').tofile(os.path.join(out, name + '.f32'))
    takes[name] = where
    print(f"{name:18} {len(where)} takes  " + ' '.join(f"{b - a:.2f}" for a, b in where))
json.dump(takes, open(os.path.join(out, 'takes.json'), 'w'))
print(round(sum(b - a for w in takes.values() for a, b in w)), 'seconds in all')
