"""Takes the last noise out of the drawn picture and makes the small file for the website. Needs Pillow and numpy.

python art/finish.py local/art/queen-full.png public/content/img/silver-queen-library.webp
"""
import sys

import numpy as np
from PIL import Image

SPREAD, REACH = 0.05, 3

picture = np.asarray(Image.open(sys.argv[1]).convert('RGB'), dtype=np.float32) / 255
total, weights = np.zeros_like(picture), np.zeros(picture.shape[:2] + (1,), np.float32)


def patch(a):
    """The mean of each 3 by 3 square, which says more about a place than one noisy point."""
    for axis in (0, 1):
        a = (np.roll(a, 1, axis) + a + np.roll(a, -1, axis)) / 3
    return a


# Averages with the places around that look alike, so that edges stay sharp.
for dy in range(-REACH, REACH + 1):
    for dx in range(-REACH, REACH + 1):
        moved = np.roll(picture, (dy, dx), (0, 1))
        unlike = patch(((moved - picture) ** 2).mean(axis=2, keepdims=True))
        weight = np.exp(-unlike / (2 * SPREAD**2) - (dx * dx + dy * dy) / (2 * REACH**2))
        total += moved * weight
        weights += weight
result = Image.fromarray((np.clip(total / weights, 0, 1) * 255 + 0.5).astype(np.uint8))
result.save(sys.argv[2], quality=86, method=6)
