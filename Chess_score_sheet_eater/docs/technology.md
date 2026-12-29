# Technology choices

Versions, licences and package sizes were read from the npm registry on 28 December 2026.
Everything here runs locally in the browser. Nothing needs a server beyond static file hosting.

## In use now

| Choice | What it does | Why this one | Alternatives | Limitations |
| --- | --- | --- | --- | --- |
| **React 19** | Turns state into UI | It is the subject of the experiment | Vue, Svelte, Solid | Re-renders whole components, so you need to understand when |
| **TypeScript 6.0**, strict | Checks types before running | Catches mistakes at module boundaries | Plain JavaScript | Erased at runtime: data from files and workers still needs checking |
| **Vite 8** | Dev server and production bundler | Built-in support for workers and WASM assets | Next.js (server-focused), Webpack | Development and production bundles differ, so test both |
| **React Router 8** | Maps URLs to screens | Makes the Back button work, which matters on phones | TanStack Router, a hand-written switch | The host must serve `index.html` for unknown paths |
| **chess.js 1.4** | Legal moves, SAN, PGN, FEN | BSD licence, small, and tolerant of sloppy notation | chessops | Mutable; ignores PGN variations |
| **react-chessboard 5** | Draws the board; dragging and arrows | MIT licence; saves writing touch dragging | chessground (GPL), hand-written SVG | No keyboard control, hence the "Type a move" box |
| **Vitest and Testing Library** | Run the tests | Shares Vite's configuration | Jest, Playwright | jsdom has no layout, so dragging needs a real browser |

**Why not TypeScript 7?** It is out (7.1.2), but `typescript-eslint` 8.77 supports only
versions below 6.1. Linting enforces our main architectural rule, so we stay on 6.0 for now.
`typescript-eslint` is pinned to exactly 8.77.0 because 8.78.0 failed to install: one of its
packages was missing from npm at the time.

## WebAssembly and machine learning

### Stockfish.js 19.0.2 (in use since Stage 2)
The chess engine compiled to WASM, spoken to through UCI text commands. The two files in
`public/engines` came from the project's GitHub release and matched its published SHA-256 digests.
We copied them instead of installing the npm package, which is 196 MB because it contains
every build. It ships in several builds:

| Build | Size | Threads | Special headers |
| --- | --- | --- | --- |
| Full | about 94 MB | Yes | Yes |
| Full, single-threaded | about 94 MB | No | No |
| Lite | about 1.6 MB | Yes | Yes |
| **Lite, single-threaded** | about 1.7 MB | No | No |

We use **lite, single-threaded**, which is also its author's recommendation. It works on any
static host. It is weaker than the full engine but still far stronger than any human.

**Licence:** Stockfish is GPL-3.0. Using it privately is unrestricted. If you distribute the
app, expect to have to offer its source under compatible terms. Decide before publishing it.

### OpenCV.js 5.0.0-release.1 (in use since Stage 3)
A large C++ image library compiled to WASM, from the `@techstark/opencv-js` package (Apache-2.0).
We use it to even out lighting, separate ink from paper, keep long straight lines, group connected
lines, and undo perspective. It runs locally, in a worker.

**Was it worth its size?** We wrote three of its steps in plain TypeScript and timed both on one
900 x 1600 photo (development PC, 28 December 2026):

| Step | OpenCV | Plain TypeScript |
| --- | --- | --- |
| Remove the writing to estimate the paper | 41 ms | 98 ms |
| Median blur | 86 ms | 320 ms |
| Separate ink from paper | 5 ms | 16 ms |

OpenCV is about 2.5 to 4 times faster, but plain TypeScript would still be fast enough. The price is a
15.6 MB worker file, 3.9 MB when compressed for download. We keep OpenCV because it made
experimenting quick, and nobody pays for it until they open a photo. **If download size ever
matters, replacing it is realistic:** only `pipeline.ts` calls it, and it uses about ten functions.

Limitations we met:
- Images live in WASM memory, which JavaScript's garbage collector cannot see. Each `Mat` must be
  deleted by hand; `withMats` in `pipeline.ts` does it.
- `mat.data` is a view of that memory. If the memory grows, the view silently becomes empty, so
  copy the pixels before doing anything else.
- The module is really a Promise, although its types say otherwise.

### ONNX Runtime Web 1.31 (in use since Stage 6)
Runs a trained network in the browser. ONNX is a file format for networks that most training tools can write, so
the model is trained in Python and run in JavaScript. MIT licence, made by Microsoft.

| Loaded with the first photo that is read | Size | Compressed |
| --- | --- | --- |
| The runtime (WebAssembly) | 14.8 MB | 3.9 MB |
| Our model, `public/reader/reader.onnx` | 2.6 MB | barely smaller |

- **Why the plain WebAssembly build:** we import `onnxruntime-web/wasm`. The model needs 17 ms for a cell, so the
  larger builds for the graphics chip (WebGPU) would gain nothing you could notice.
- **One thread.** More need special headers from the web server, as with Stockfish.
- **It must be told where its WebAssembly file is** (`wasmPaths` in `read.worker.ts`), and that file must
  come from the same version as the JavaScript.

**Alternatives:** TensorFlow.js also runs in the browser, but suits models made with TensorFlow. A network
this small could even be written out by hand in TypeScript, which would save the runtime's download.

### Our handwriting model (in use since Stage 6)
A small convolutional network with 640,000 weights. It looks at a cell from left to right and gives, at 40
positions, the probability of each of 28 characters or of nothing. It was trained with CTC, so those
probabilities can score any spelling directly.

| Choice | Why |
| --- | --- |
| Train on the HCS scoresheet data | Real moves by real players, already labelled. EMNIST has only single letters |
| Convolutions only, no recurrent layer | A recurrent layer also learns which moves are common. Our search knows chess better, and that habit would spoil descriptive notation |
| PyTorch on the processor | No graphics card needed: about an hour |

**Licence: open question.** The authors call the data free for researchers. Ask them before publishing the app.
Details and credit are in [training/README.md](../training/README.md).

### Tesseract.js 7 (only in the measurements)
General OCR for printed text. Its own FAQ answers "Is handwritten text supported?" with **"No"**, and our
measurements agree: it needs 352 corrections where our model needs 23. It was in the app as a
stand-in until Stage 6, and `npm run measure` still compares against it.

### IndexedDB, service workers and the web app manifest (in use since Stage 7)
These are part of the browser, so there is nothing to install, and nothing leaves the device.

| | What it does here | Alternative | Limitation |
| --- | --- | --- | --- |
| **IndexedDB** | Keeps games and the photos of the current scan | `localStorage` is simpler, but holds only about 5 MB of text and blocks the page | An old interface without Promises. The browser may clear it |
| **Service worker** | Answers the app's own requests from a store, so it opens without a connection | vite-plugin-pwa, which generates one | Needs https, except on localhost |
| **Manifest** | Lets a phone put the app on its home screen, in its own window | A native app | On an iPhone: Share, then "Add to Home Screen" |
| **Web Share** | Opens the phone's own share menu with the PGN | Copy or download, which are always there | Missing in some browsers on computers |

**To try it on your phone you need https.** Over plain http the browser offers neither offline use nor the share
menu. Any static host with https will do, but settle the licence question above before making it public.
