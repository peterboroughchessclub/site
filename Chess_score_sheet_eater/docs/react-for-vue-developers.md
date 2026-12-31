# React, coming from Vue

Every example is in this codebase, so open the file alongside.

## The one big difference

**In Vue, `setup` runs once and reactive data tracks who uses it. In React, the whole component
function runs again on every change.** Nearly everything else follows from that.

```ts
// Vue: created once, re-evaluated when its dependencies change
const fen = computed(() => fenAtPly(game.value, ply.value));

// React (BoardPage.tsx): a plain variable, recalculated on every render
const fen = fenAtPly(game, ply);
```

There is no `computed` because there is no need for it: you are already inside a function that
re-runs. `useMemo` can cache an expensive result, but add it when you have measured a problem.

| Vue | React | Example here |
| --- | --- | --- |
| `<template>` with `v-if`, `v-for` | JavaScript in JSX: `&&`, `.map()` | `MoveList.tsx` |
| `ref()`, changed with `.value =` | `useState()`, replaced through a setter | `MoveEntry.tsx` |
| `computed()` | A plain variable | `BoardPage.tsx` |
| `v-model` | `value` and `onChange`, written out | `MoveEntry.tsx` |
| `emit('move')` | Call a function prop: `onMove(move)` | `ChessBoard.tsx` |
| `<slot>` | The `children` prop | `Notice.tsx` |
| `provide` / `inject` | Context | `session-context.ts` |
| Pinia store | `useReducer` and context | `session.ts`, `SessionProvider.tsx` |
| `onMounted` / `onUnmounted` | `useEffect` and the function it returns | `BoardPage.tsx` |
| Composable (`useX`) | Custom hook (`useX`) | `useSession` |
| `<style scoped>` | CSS Modules | `*.module.css` |

## Four things likely to catch you out

**1. Changing data in place does nothing.** Vue notices `moves.push(m)`. React compares
references, sees the same array, and does not re-render. Always build a new value, as
`withMoveAt` in `game.ts` does. The payoff is the Undo button: the old game still exists
untouched, so undoing is just pointing back at it.

**2. State does not change until the next render.** After `setText('x')`, `text` still holds the
old value for the rest of that function. Each render sees a fixed snapshot.

**3. `useEffect` is not `watch`.** It is for connecting to things *outside* React: a window
listener (`BoardPage.tsx`), a native dialog (`PromotionPicker.tsx`) or a worker (`useEngine.ts`).
If you are using one to update state when other state changes, there is usually a better way.
`ChessBoard.tsx` shows one: the selected square is stored along with its position, so it simply
stops applying when the position changes.

**4. Effects run twice in development.** `StrictMode` mounts, unmounts and remounts each component
to expose missing clean-up. It does not happen in production. In `useEngine.ts`, a missing
clean-up would leave a second Stockfish running.

## Joining React to something that is not React

`EngineClient` is an ordinary class with its own state, changing whenever the worker sends a
message. In Vue you might make it `reactive()`. React needs telling, and `useEngine.ts` shows the
standard three-part answer:

| Hook | Job |
| --- | --- |
| `useState(() => new EngineClient(…))` | Create one client and keep it across renders |
| `useSyncExternalStore(subscribe, getState)` | Re-render when the client says it has changed |
| `useEffect` | Tell the client about a new position, and shut it down on leaving |

The scoresheet worker did not need this. It answers each request once instead of sending a stream, so
`useSheet.ts` awaits a Promise and stores the result in `useState`. It does need one safeguard: a slow,
older answer must not replace a newer one. A `useRef` counter handles that. A ref is a value that
survives re-renders without causing one, much like a plain variable in Vue's `setup`.

## Newer React worth knowing (Stage 7)

- **An effect may return only a cleanup function.** `useEffect(() => element.scrollIntoView())` crashed the whole
  screen: recent Chrome returns a promise there, and React called it as the cleanup. Use braces. Vue ignores what
  a `watchEffect` returns. The tests missed it, because jsdom has no `scrollIntoView`; only a browser showed it.
- **An effect that opens something slowly**, in `CameraDialog.tsx`. The cleanup may run before the camera has started,
  so the effect checks a `left` flag when it does. StrictMode runs every effect twice in development, which shows
  at once if a camera stays on. In Vue you would do the same with `onUnmounted`.
- **`useEffectEvent`**, in `useGameReading.ts`. An effect runs again when anything it uses changes. Sometimes it
  should run once and still see the latest values. In Vue you would choose between `watch` and `onMounted`; here you
  move that part into an effect event.
- **Ref functions with a cleanup**, in `GridOverlay.tsx`. A `ref` can be a function that runs when the element appears,
  and returns another for when it goes. Vue's nearest match is a custom directive with `mounted` and `unmounted`.
- **`key` to start afresh**, in `ScanWorkspace.tsx`. "New scan" only changes a key, and React builds the whole screen again
  with empty state. Vue's `:key` does the same.
- **State lives where it must survive.** Your confirmed moves used to be in the moves section, which is rebuilt when a
  sheet is added. Now one component above the photo, the board and the sending keeps them, and passes them down as props.

## Reading order

`core/chess/game.ts` → `core/chess/session.ts` → `app/SessionProvider.tsx` →
`features/chessboard/BoardPage.tsx` → `features/chessboard/ChessBoard.tsx`

Follow one move through: a piece is dropped → `ChessBoard` asks the core whether it is legal →
`onMove` → `dispatch({ type: 'movePlayed' })` → the reducer returns a new session → React
re-runs `BoardPage` → a new `fen` reaches the board.
