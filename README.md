# 3keys

A free, offline, printable **2-of-3 multisig** Bitcoin vault. Fill it like a piggy bank, hide the keys like treasure, open it with any 2 of 3.

> **Experimental: not yet reviewed.** Use practice coins (Testnet / Signet) only. Don't put real bitcoin in a 3keys vault yet.

- **3 key cards**: 12 handwritten words each, plus their own passphrase. Any 2 open the vault; one found card opens nothing.
- **20 receive cards**: one address each, used once and ticked off. Print more any time from the wallet map, no keys needed.
- **One way out**: sweep everything to your own wallet, then the vault is retired.
- **Standard formats only** (BIP39, BIP48, P2WSH `sortedmulti`, output descriptors), so Sparrow, Electrum or Bitcoin Core can open a vault without 3keys.

How it works and why: [SPEC.md](SPEC.md).

## Use it

- **Page:** https://defenwycke.github.io/3keys/ (the offline page) and https://defenwycke.github.io/3keys/3keys-online.html (the online helper for sweeps).
- **Computer or Android:** save the page, open the saved file on a device that will never go online again (or that you wipe afterwards), turn on airplane mode.
- **iPhone:** a saved page can't run on iPhone (the Files app only previews it). Open the address in Safari, then turn on airplane mode before you create keys. The page needs nothing more once loaded.
- **Check the file:** the site publishes `SHA256SUMS`. Build it yourself (below) and you get the same hash.

## Build and test

```
npm ci
npm run build                          # dist/3keys.html and dist/3keys-online.html, prints their sha256
BITCOIND=/path/to/bitcoind npm test    # Bitcoin Core regtest + headless browser tests
```

The tests check the code against a real Bitcoin Core node (descriptor checksum, addresses, sweeps signed by every key pair, broadcast and mined, fee raised by replacement), drive both pages in a headless browser under their own no-network rules, check dice-only words against an independent BIP39 implementation, and read QR codes through a fake camera.

## Licence

MIT.
