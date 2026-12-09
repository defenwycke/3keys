# 3keys v1.0.0-rc.1

3keys is a free, offline, printable **2-of-3 multisig** Bitcoin vault. Three paper keys, kept apart; any two open it, one found key opens nothing. It uses standard formats only (BIP39, BIP48, P2WSH `sortedmulti`, output descriptors), so Sparrow, Electrum or Bitcoin Core can open a vault without 3keys.

This is the first release candidate. It moves 3keys off "experimental": the code has been through several rounds of adversarial review, an end-to-end test against Bitcoin Core (vaults funded, swept by every key pair, broadcast and mined), and a focused security audit of the Bitcoin logic and key generation. **There is no independent third-party audit yet.**

Please try it with **practice coins (Testnet / Signet) first.** Review the code before you trust it with real bitcoin, and send a small amount through a vault yourself before you rely on it. Independent review is very welcome — open an issue.

## In this release
- Make a 2-of-3 vault offline: **Quick** (dice only, no passphrases) or **Extra safe** (dice plus a passphrase per card). Every key mixes in at least 50 dice rolls, and the device's randomness is self-tested before use.
- **20 single-use receive cards**; print more any time from the wallet map, no keys needed.
- **Check a balance** read-only, online, by scanning the map — no keys touched.
- **Sweep** the whole vault to your own wallet with any 2 cards, signed offline; raise the fee by replacement if it is slow.
- **Printed kit**: start-here guide, key cards, receive cards, wallet map, check-balance and getting-your-bitcoin-out sheets, and a recovery guide for Sparrow.

## Verify this release
Each release carries the SHA-256 of both pages in `SHA256SUMS`, signed with my key.

```
gpg --import defenwycke.asc
gpg --verify SHA256SUMS.asc SHA256SUMS
sha256sum -c SHA256SUMS
```

Key fingerprint: `777F E81F 8CC0 77FD 3D08 055E 852C 2B31 90F5 B928`. Check it against the copy in the repository and on my GitHub profile. You can also rebuild the pages yourself — the build is reproducible, so the hashes match.
