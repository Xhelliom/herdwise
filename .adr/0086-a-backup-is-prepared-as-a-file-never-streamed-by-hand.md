# 0086 — A backup is prepared as a file, then served: never generated into the response

**Status:** Accepted
**Date:** 2026-12-22

## Context

A backup holds the deliverables, so it can weigh gigabytes. Generating it straight into the response looks
like the obvious way to need no disk. Measured on Bun 1.3.14, with a client reading at 20 MB/s:

| Response body | Slow client | An error half-way |
|---|---|---|
| `ReadableStream` (pull), async generator | the whole backup in memory: 3 GB | ends **normally**: a truncated file, exit code 0 |
| `ReadableStream` `type: "direct"`, awaiting `flush(true)` | same, 3 GB | same |
| `Bun.file(path)` | 42 MB | `Content-Length` is announced: the browser sees the cut |

## Decision

- The bridge writes the backup to a temporary file (`backups/*.part`, 0600), then serves it with `Bun.file`.
- `POST /api/backup/prepare` writes it, with the browser's `collie:` preferences sent in its body; the page then
  follows a plain link. A form POST would send `Origin: null` (our `no-referrer` policy) and be refused by the
  same-origin gate, which stays as it is.
- The file goes one hour later, when the next one is prepared, or at the next start.

## Consequences

- Downloading needs free disk for one more backup. A full disk is said on the screen, before any download.
- A cut download can resume (`Range`), which a generated response could not offer.
- `Bun.serve`'s idle timeout (180 s) still cuts a client that reads nothing at all for that long.
- Worth revisiting if Bun gives JS streams real backpressure and a way to abort the connection.
