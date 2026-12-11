# Glossary

Single context for the `watch` app. Terms only — no implementation.

## Port

Re-implementing the `watch` app on the CAFE stack (Cloudflare + Alchemy + Effect UI + Effect + XState) with behavior unchanged, judged by `docs/agents/acceptance.md`. The port added no features and redesigned no flows; later features are separate changes.

## Parity

The state of behaving exactly like the current app: same lookups, same results, same links, same notes. The acceptance criteria define it; the e2e suite checks it.

## Provider

A third-party embed host the app links to (`VidSrc`, `VidLink`, `VidZee`, `Nxsha`, `2Embed`, `2Embed.cc`, `VidCore`, `Ythd`, `Nontongo`, `AutoEmbed`, `VidFast`). The app hosts nothing.

## Directory

A provider page that lists its live mirror domains, such as `vidsrc.domains`. The app reads it at runtime, so a domain move needs no code edit.

## Mirror

One domain of a provider, taken from its directory. A mirror keeps that provider's URL shape.

## Multi-source host

A provider that keeps several sources inside its own player. One dead CDN link is its problem, not ours.
