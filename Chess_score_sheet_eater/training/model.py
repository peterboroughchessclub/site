"""The network, and how a picture is prepared for it.

The app repeats `normalise` in TypeScript (src/core/recognition/ink-reading.ts). If one
changes, the other must too.
"""

import torch
from torch import nn

# One row of the form is 40 pixels high, with a little of its neighbours in view.
HEIGHT, WIDTH = 48, 160
# Index 0 is CTC's "blank": no character here, or still the same one.
ALPHABET = "KQRBNPabcdefgh12345678xO-+#="
INDEX = {char: i + 1 for i, char in enumerate(ALPHABET)}


def normalise(images: torch.Tensor) -> torch.Tensor:
    """From paper = 1 and ink = 0 to paper = 0 and the darkest ink = 1, for pen or pencil."""
    ink = 1 - images
    strong = ink.flatten(1).kthvalue(int(HEIGHT * WIDTH * 0.98), dim=1).values
    return (ink / strong.clamp(min=0.15)[:, None, None, None]).clamp(0, 1)


class Reader(nn.Module):
    """Pictures (batch, 1, 48, 160) to log-probabilities (batch, 40 positions, 29 classes).

    Only convolutions: each position sees about two characters. A recurrent layer would
    also learn which moves are usual, but that is the job of the game search, and it would
    work against descriptive notation, of which there is hardly any training data.
    """

    def __init__(self) -> None:
        super().__init__()

        def conv(a: int, b: int, kernel=3, padding=1) -> nn.Sequential:
            return nn.Sequential(
                nn.Conv2d(a, b, kernel, padding=padding, bias=False), nn.BatchNorm2d(b), nn.ReLU()
            )

        self.layers = nn.Sequential(
            conv(1, 24),
            nn.MaxPool2d(2),
            conv(24, 48),
            conv(48, 48),
            nn.MaxPool2d(2),
            conv(48, 96),
            conv(96, 96),
            nn.MaxPool2d((2, 1)),
            conv(96, 128),
            conv(128, 128),
            nn.MaxPool2d((2, 1)),
            nn.Dropout2d(0.15),
            conv(128, 192, (3, 3), (0, 1)),
            nn.Dropout(0.25),
            nn.Conv2d(192, len(ALPHABET) + 1, 1),
        )

    def forward(self, images: torch.Tensor) -> torch.Tensor:
        return self.layers(images).squeeze(2).transpose(1, 2).log_softmax(2)


def decode(scores: torch.Tensor) -> list[str]:
    """The likeliest character at each position, without repeats and blanks."""
    texts = []
    for row in scores.argmax(2).tolist():
        kept = [a for a, b in zip(row, [0, *row]) if a != b and a != 0]
        texts.append("".join(ALPHABET[i - 1] for i in kept))
    return texts
