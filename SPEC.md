# Paper Vault — spec (draft 0.1, 06.12.2026)

Working title. A free, offline, printable 2-of-3 multisig Bitcoin vault.
Fill it like a piggy bank, hide the keys like treasure, open it with any 2 of 3.

## 1. The kit

| Item | Holds | Secret? |
|---|---|---|
| Key card ×3 | 12 handwritten BIP39 words, "Key n of 3", wallet fingerprint, wallet map QR (fold-over: words inside, QR outside) | **Yes** (words) |
| Passphrase ×3 | one per key, generated (4 random words), memorised + one sealed letter kept away from all key cards | **Yes** |
| Receive card ×20 per batch | one address (QR + text, grouped by 4), number, wallet fingerprint, "used on ___ / amount ___" | No, private |
| Map sheet | where each key lives, where the passphrase letter is, setup date, batches printed, "swept on ___" | No |
| Recovery guide | how to sweep with Paper Vault, and **without** it (Sparrow / Electrum / Bitcoin Core) | No |

## 2. Wallet format (standard only: the escape hatch)

- Seeds: BIP39, 12 words (128-bit entropy), English list, each key with its own BIP39 passphrase.
- Account per key: BIP48 `m/48'/0'/0'/2'` (mainnet), `m/48'/1'/0'/2'` (test networks).
- Script: P2WSH `sortedmulti(2, K1, K2, K3)`.
- Wallet map = output descriptor with checksum, receive branch only:
  `wsh(sortedmulti(2,[fp1/48h/0h/0h/2h]xpub1/0/*,[fp2/…]xpub2/0/*,[fp3/…]xpub3/0/*))#checksum`
- Wallet fingerprint (printed on every item) = first 4 bytes of SHA-256 of the descriptor, hex.
  Ties the kit together; not a key fingerprint.
- Receive addresses = `/0/i`, i = 0…19 for batch 1, 20…39 for batch 2, …

Any wallet that imports the descriptor and 2 seeds (+ passphrases) can sweep. Tested against Bitcoin Core.

## 3. Flows

All key handling happens in the **offline** single HTML file (network blocked by CSP `connect-src 'none'`).

1. **Create** (offline). For each key: dice (~50 rolls of a d6) + `crypto.getRandomValues`, mixed by SHA-256 (either source alone is enough); optional dice-only mode, checkable in an independent BIP39 tool. Show 12 words → user copies by hand → confirm 3 random words → generate passphrase → confirm. Build the wallet map. Print receive cards batch 1 + key card QR stickers / templates.
2. **Recovery check** (offline, before funding). For each pair (1+2, 2+3, 1+3): enter words + passphrases, rebuild, show fingerprint and addresses #1–20, must match the printed cards. Wrong passphrase is caught: the derived key must appear in the wallet map.
3. **Receive** (paper only). Next unticked card, tick it.
4. **Refill** (offline, no secrets). Scan the wallet map, print the next 20, re-show address #1 to prove it is the same wallet.
5. **Sweep** (the only exit, retires the vault).
   1. *Prepare* (online, no keys): wallet map → find funded addresses up to last batch + 20 → one-output transaction to the user's own wallet address → unsigned PSBT as QR.
   2. *Sign* (offline): scan PSBT, enter 2 cards + passphrases, show destination + amount + fee, sign, signed transaction as QR.
   3. *Broadcast* (online).

## 4. Threats

| Threat | Defence |
|---|---|
| Hacked or fake website | offline file, published signed hash, reproducible build |
| Malware online | keys only offline; single output, checked on the hardware wallet screen |
| Bad randomness | dice + CSPRNG mixed; dice-only mode independently checkable |
| One location lost or robbed | 2-of-3 + passphrases |
| Passphrase forgotten | sealed letter, 4th location |
| Author disappears | standard descriptor, recover in Sparrow / Core |
| Copy mistakes | word confirmation, 3-pair recovery check |

Not defended: a user who types words into another site or reads them to a scammer.

## 5. Proof of concept status

`npm test` runs `test/e2e.mjs` against a local Bitcoin Core regtest node:
addresses from our code == Core `deriveaddresses`, descriptor checksum == Core `getdescriptorinfo`,
and a sweep signed by each key pair is accepted and mined by Core.
