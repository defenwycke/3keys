# Paper Vault (working title)

A free, offline, printable **2-of-3 multisig** Bitcoin vault.

- 3 key cards (12 handwritten words + own passphrase each): any 2 open the vault
- 20 printed single-use receive cards, refillable from the wallet map
- one exit: sweep everything to your own wallet, then the vault is retired
- standard formats only, so Sparrow / Electrum / Bitcoin Core can recover it without this tool

See [SPEC.md](SPEC.md).

## Status

Proof of concept: `src/vault.js` (core) and `test/e2e.mjs`, which checks it against a real
Bitcoin Core regtest node (descriptor checksum, 20 addresses, PSBT, sweeps signed by every
key pair, broadcast + mined).

```
npm install
npm run build          # dist/paper-vault.html, the one offline file, prints its sha256
BITCOIND=/path/to/bitcoind npm test   # Core regtest proof + build + headless browser test
```
