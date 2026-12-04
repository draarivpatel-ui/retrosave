# RetroSave Devpost Submission

## Tagline

A deterministic retro dungeon crawler that turns every run into inspectable, verifiable evidence.

## Links

- Live demo: https://aariv.xyz/retrosave/
- Demo video: https://youtu.be/5YUloNEqmZI
- Source code: https://github.com/draarivpatel-ui/retrosave

## Problem

Speedrun and high-score claims are difficult to compare when gameplay is probabilistic, inputs are invisible, and replay files are opaque or easy to edit. RetroSave makes the game deterministic and exposes the evidence behind every run without requiring an emulator, server, install, or build step.

## What it does

RetroSave is an original browser dungeon crawler with 12 seeded, connected floors. Every seed produces reproducible rooms, enemies, pickups, bosses, and exit paths. The game records a compact input stream, exports it as an RSAVE1 replay token, and resimulates that token to compare score, floor, and final-state digests.

The built-in TAS and seed-forensics lab compares five seeds across all floors. It reports shortest exit paths, reachable tile ratios, enemy and pickup budgets, boss health, and a deterministic bot probe. A frame-diff tool pinpoints where two replays diverge, while five tamper probes show that corrupted payloads, invalid masks, wrong engine versions, and forged digests fail closed.

## How it was built

The game is dependency-free JavaScript, HTML, and CSS. It uses a fixed 60 Hz simulation, Mulberry32 random streams, FNV-1a checksums, canonical replay serialization, strict schema validation, and a pure JavaScript SHA-256 implementation for audit exports. The interface runs as a static page and keeps scores locally in the browser.

## Verification

The repository documents 423 Node tests covering deterministic generation, replay parsing, Unicode hashing, sprite validation, physics boundaries, fatal-frame accounting, score validation, tamper rejection, audit digest parity, formula-safe CSV output, bookmark validation, and browser-controller behavior through a deterministic DOM harness.

## 60-second judge demo script

1. Open the live demo and press Start seed. Move, fire, dash, and show the fixed 60 Hz telemetry update.
2. Press Daily dungeon and explain that every player receives the same UTC-dated seed for direct score comparison.
3. Export a replay, copy the RSAVE1 token, import it, and step through frames in the replay inspector.
4. Open the TAS lab and analyze five seeds. Point out the shortest-path, reachability, enemy, boss, and pickup columns.
5. Run all tamper probes. Show that bit flips, out-of-order inputs, invalid masks, wrong engine versions, and forged digests are rejected or flagged.
6. Export the audit report and show that one SHA-256 digest is reused across the page, JSON, CSV, and Markdown outputs.

## AI assistance disclosure

AI coding assistance helped draft implementation and documentation artifacts. The author directed the design, reviewed the result, and remains responsible for the submitted artifact.
