# 3keys

A free, offline, printable **2-of-3 multisig** Bitcoin vault. Three paper keys, kept apart; any two open it, one found key opens nothing.

> **Release candidate (v1.0.0-rc.1).** 3keys has been through several rounds of adversarial review and an end-to-end test against Bitcoin Core, but no independent audit yet. Try it with practice coins (Testnet / Signet) first, and review the code before you trust it with real bitcoin. I'm actively looking for review before 1.0.0 — see [Reviewing and contributing](#reviewing-and-contributing) below.

- **3 key cards**: 12 handwritten words each, with an optional passphrase per card. Any 2 open the vault; one found card opens nothing.
- **20 receive cards**: one address each, used once and ticked off. Print more any time from the wallet map, no keys needed.
- **One way out**: sweep everything to your own wallet, then the vault is retired.
- **Standard formats only** (BIP39, BIP48, P2WSH `sortedmulti`, output descriptors), so Sparrow, Electrum or Bitcoin Core can open a vault without 3keys.

How it works and why: [SPEC.md](SPEC.md).

## Use it

- **Page:** https://defenwycke.github.io/3keys/ (the offline page) and https://defenwycke.github.io/3keys/3keys-online.html (the online helper, for checking balances and sweeps).
- **Computer or Android:** download `3keys.html` itself (from the release, or the page's link), not "Save page": Chrome on Android saves pages in a format that does not run them. Open the saved file on a device that will never go online again (or that you wipe afterwards), turn on airplane mode.
- **iPhone:** a saved page can't run on iPhone (the Files app only previews it). Open the address in Safari, then turn on airplane mode before you create keys. The page needs nothing more once loaded.
- **Check the file:** compare it with `SHA256SUMS` in the **signed release** (below). The site only ever serves the latest signed release: its files are checked against my signature before they go live, so the site's `SHA256SUMS` and `SHA256SUMS.asc` are the release's own. Build it yourself and you get the same hash.
- **Development build:** work in progress is at `/3keys/next/`, with a red banner. It is not signed: for testing only, never for real bitcoin.

## Reviewing and contributing

I want eyes on this before anyone trusts it with real bitcoin. The whole thing is one `3keys.html` you can read end to end, plus [SPEC.md](SPEC.md) for how and why.

- **Found a bug or a safety hole?** Open an issue. Anything that could lose funds, mislead someone, or weaken a key is the most useful thing you can send.
- **Reviewed the code and it looks sound?** Say so in an issue too — a public "I read this and here's what I checked" is worth as much as a bug report.
- **Fixing something?** A pull request is welcome. Keep it small, and run `npm test` first (it checks against a real Bitcoin Core node).
- No telemetry, no accounts, no support desk. Everything happens in the open here.

## Check a release

Every release lists the SHA-256 of both pages in `SHA256SUMS`, signed with my key (`SHA256SUMS.asc`).

```
gpg --import defenwycke.asc
gpg --verify SHA256SUMS.asc SHA256SUMS     # must say: Good signature from "defenwycke"
sha256sum -c SHA256SUMS                    # both pages: OK
```

Key fingerprint: `777F E81F 8CC0 77FD 3D08  055E 852C 2B31 90F5 B928`. Check it against the copy in this repository and on my GitHub profile, not only the one inside the release.

You can also rebuild the pages yourself (below) and compare: the build is reproducible, so the hashes match.

## Build and test

```
npm ci
npm run build                          # dist/3keys.html and dist/3keys-online.html, prints their sha256
BITCOIND=/path/to/bitcoind npm test    # Bitcoin Core regtest + headless browser tests
```

The tests check the code against a real Bitcoin Core node (descriptor checksum, addresses, sweeps signed by every key pair, broadcast and mined, fee raised by replacement), drive both pages in a headless browser under their own no-network rules, check dice-only words against an independent BIP39 implementation, confirm the device-randomness self-test refuses a stuck generator, and read QR codes through a fake camera.

## Licence

MIT.
