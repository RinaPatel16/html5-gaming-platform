# Game capabilities

| Game | Input | Orientation | Score verification | Practice | Daily | Hints | Bundle |
|---|---|---|---|---|---|---|---|
| Glowworm | keys, swipe, d-pad | any | full replay | yes | yes | — | 14.5 KB |
| Pair Bloom | pointer, keyboard | any | full replay (peeks = assisted) | yes | yes | peek (assisted) | 13.5 KB |
| Sprint Sums | keypad, keyboard | any | full replay | yes | yes | — | 13.0 KB |
| Reflex Lab | pointer, key | any | plausibility | yes | yes | — | 11.3 KB |
| Prism Breaker | pointer, keys | portrait | plausibility (max score bound) | yes | yes | — | 14.4 KB |

All games: SDK v1, mute, pause on hidden tab, reduced-motion aware, no external network.

## server-reveal (Phase 3, SCR-013)
For hidden-information games. The host sends `seed: 0` and `reveal: true` in `HOST_INIT`/`HOST_RESTART`. The game asks for faces with
`sdk.reveal(variant, 'flip', index)` or `sdk.reveal(variant, 'peek')`, which sends `GAME_REVEAL { requestId, variant, action, index? }`;
the host forwards it to `POST /game-sessions/:id/reveal` and answers with `HOST_REVEAL { requestId, ok, faces[] }`.
The final replay must equal the server's reveal log. `HOST_INIT.variant` is set when the mode fixes the variant (daily, events, challenges).

## Controls (PLY-011)
`HOST_INIT.controls` / `HOST_SETTINGS.controls` carry `{ leftHanded, sensitivity, keys }`. The SDK translates remapped keys before the
game's own listeners run and sets `html[data-hand=left]`; games may read `sdk.sensitivity` (0.5–2) for movement speed.
