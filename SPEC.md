# 3keys — spec

A free, offline, printable 2-of-3 multisig Bitcoin vault. Three paper keys,
kept in three places. Any two open it; one key found on its own opens nothing.

This describes v1.0.0-rc.1 as it is built, and why each part is the way it is.
The vault uses standard formats only, so any two keys plus the wallet map
recover the coins in Sparrow, Electrum or Bitcoin Core, with or without 3keys.

## 1. The kit

A finished kit is a printed dossier. Every page carries a running header with
the wallet fingerprint (and the vault name, if one is set) and the network, so
pages from two different vaults can never be mixed up.

| Item | What it holds | Secret? |
|---|---|---|
| Title page | the 3keys mark, "Bitcoin wallet", the vault name or fingerprint, the network and the date | No |
| Overview | what the vault can do, a diagram of receive → vault → sweep, and the list of sheets in the kit | No |
| Start here | the six setup steps, the three safety rules, and a pointer to the balance and "getting your bitcoin out" sheets for later | No |
| Key card ×3 | **one device** (Quick, Extra safe): printed once all 3 keys exist and **before** any words are shown, carrying the wallet map QR ("WALLET MAP · NOT THE KEY"), the wallet fingerprint, Key ID, network and 12 empty lines; the words are then handwritten onto it. **Each key on its own device** (or no printer): printed blank, "Key n of 3", fingerprint and Key ID written by hand | **Yes** (words) |
| Wallet map card ×3 | printed only when the key cards do not carry the map (each key on its own device, combine, rebuild, no printer); one kept with each key card: wallet map QR, wallet fingerprint, all 3 Key IDs | No |
| Passphrase ×3 | one per key, **Extra safe only**: 6 random BIP39 words, lower case, joined by `-` (66 bits). Typed with spaces or capitals it still works (BIP39-word passphrases are normalised); anything else is used exactly as typed | **Yes** |
| Passphrase letter | **Extra safe only**: printed with the key cards and again with the kit, in **2 copies** sealed in 2 places that hold no key card; 3 labelled lines and the exact form to write | **Yes** (once filled) |
| Check & hide sheet | step 3 (check each card against a scanned wallet map) and step 4 (hide each card in a different location), with the table of where each card and the passphrase letter live | No (the filled-in table is sensitive) |
| Receive card ×20 per batch | one single-use deposit address (QR + text, grouped by 4), a number, a tick box, the wallet fingerprint, "used on ___ / amount ___". A receive card only ever takes coins in; it is never used to pay out. Printed only **after all 3 key cards pass Check**; the printed practice kit is exempt | private |
| Wallet map sheet | where each key lives, where the passphrase letter is, the setup date, batches printed, "swept on ___" | No |
| Check your balance sheet | one QR and three steps to see the balance online, read-only, with no keys | No |
| Getting your bitcoin out sheet | how to spend or move: sweep the whole vault to your own everyday wallet, then spend from there | No |
| Recovery guide | how to sweep with 3keys, and **without** it (Sparrow / Electrum / Bitcoin Core) | No |
| Wallet map & keys sheet | the output descriptor and a QR per key, for recovery in another wallet | No |
| Vault name (optional) | a label of up to 24 characters printed next to the wallet fingerprint on every item; not part of the keys or the wallet map, changeable and reprintable any time | No |
| Vault birthday | the set-up date (dd.mm.yyyy); for real bitcoin also the block height estimated from the device clock (an offline device cannot ask the network), so a recovery rescan knows where to start | No |

## 2. Wallet format (standard only: the escape hatch)

- Seeds: BIP39, 12 words (128-bit entropy), English list. Extra safe adds one
  BIP39 passphrase per key; Quick uses no passphrase (an empty one).
- Account per key: BIP48 `m/48'/0'/0'/2'` (mainnet), `m/48'/1'/0'/2'` (test networks).
- Script: P2WSH `sortedmulti(2, K1, K2, K3)`.
- Wallet map = output descriptor with checksum, receive branch only:
  `wsh(sortedmulti(2,[fp1/48h/0h/0h/2h]xpub1/0/*,[fp2/…]xpub2/0/*,[fp3/…]xpub3/0/*))#checksum`
- Wallet fingerprint (printed on every item) = first 4 bytes of SHA-256 of the
  descriptor, hex. It ties the kit together; it is not a key fingerprint.
- Receive addresses = `/0/i`, i = 0…19 for batch 1, 20…39 for batch 2, …

Any wallet that imports the descriptor and 2 seeds (+ passphrases) can sweep.
Tested against Bitcoin Core.

## 3. Making a vault — Create

All key handling happens in the **offline** single HTML file. Its CSP
(`connect-src 'none'`, `img-src data:` …) blocks fetch, XHR and loads, but not
WebRTC or top-level navigation, so a CSP is not an air gap. The screens that
show or take words (Create's dice/words/passphrase steps, Check's card entry,
Sweep's signing) therefore refuse to run while `navigator.onLine` is true; on
practice networks an "I understand the risk" link overrides. Every printed item
states PRACTICE COINS ONLY or REAL BITCOIN, and the page follows the network the
wallet map names (coin 0 or 1) rather than the dropdown.

Create happens on a device that never goes online again, or is wiped after: the
device sees all 3 keys here, so this is the riskiest moment, not the sweep. The
dice prove the page did not choose the words; they do not stop a compromised
device from keeping them, which is why the device must stay offline.

**Randomness.** Every mode mixes in at least 50 dice rolls (50 × log2 6 ≈ 129
bits). The device's own randomness (`crypto.getRandomValues`) is mixed in with
them by SHA-256, and either source alone is enough. Before any key material is
drawn the device RNG is self-tested: two independent draws must differ and
neither may be a block of identical bytes, or the page fails closed and makes no
key — this catches a stuck or absent generator (as in the July 2026 Coldcard RNG
thefts). A subtly biased generator a self-test cannot see; that is what the dice
are for. Past ~50 rolls the 128-bit result cannot get stronger — extra rolls
only cover a sloppy one. A dice check (`diceCheck`) runs after 30 rolls and
flags a face that never came up, a lopsided spread (chi-square, p < 0.001), a
run of 7+ of one face, or counting patterns; it warns, never blocks. There is no
score for device randomness — a rigged generator passes every test.

Create opens with a choice of three modes:

- **Quick** (the default on mainnet): 50 dice rolls once for the whole vault,
  mixed with device randomness into all 3 keys (each key tagged apart), **no
  passphrases** — nothing to remember. Any 2 cards can spend, so they go in 3
  different places. One device's randomness alone must never make all 3 keys,
  which is why the dice are mandatory and mixed into every key.
- **Extra safe**: dice (or **dice only**) and one passphrase per key. A thief
  needs 2 cards and their passphrases. Dice only derives the seed from the rolls
  alone — entropy = first 16 bytes of SHA-256(rolls as ASCII digits), the
  Coldcard / SeedSigner method — so a second offline device reproduces the same
  words from the same rolls.
- **Printed practice kit** (practice coins only, refused on mainnet): all 3 keys
  made and printed for you, words and the wallet map QR on each card, no
  passphrases. For learning the process.

**Order on one device** (the default): make all 3 keys first (dice, then the
passphrase is chosen, no words shown), print the finished key cards (allowed even
online — nothing secret is on screen), then offline show each key's words and
passphrase to write onto its printed card and into the letter. The secrets stay
in memory until each key's words are on paper, then that key's are dropped. No
typing words back while creating: typing them is a keylogging risk on phones, and
the separate card check (step 3) already covers copy mistakes.

**Each key on its own device** (a link offers it; safest): device 1 makes Key 1
and shows a setup code `3KSETUP1;net=<network>;keys=[fp/48h/coinh/0h/2h]xpub`
(public parts only: QR, file or text); device 2 continues from it and makes Key
2; the device that makes Key 3 finishes the vault. The code sets the network; a
repeat of an earlier key is refused. Words go on blank key cards printed
beforehand, and the kit gets one wallet map card per key. A compromised device
then sees at most 1 key, which cannot spend. It only protects if all 3 keys are
on different devices, and the page says so. Fallback: **Combine** joins 3
separate key codes `3KKEY1;key=<n>;net=<network>;[…]xpub`.

## 4. Check (before funding)

Offline. The wallet map field starts empty: scan a **printed** wallet map (2
cards with no map cannot open the vault); without a camera, paste the map and
type the fingerprint printed on the card. Enter each card's words + passphrase;
the page proves it is Key n of this wallet map (a wrong passphrase gives a key
not in the map, and is refused). Three proven cards mean every pair can sign, so
checking each card once is equivalent to checking all three pairs. The page shows
the fingerprint, and addresses #1–20, only once all 3 cards have passed — so
nobody funds an unproven vault from the screen. Check is the only defence against
a device or setup code that slipped in a key not on the cards, which is why the
receive cards print only after it passes.

Each key on its own device: each device checks its own card, and the last prints
the receive cards once the user confirms the others passed. Lost every map card:
**rebuild** it from all 3 key cards (any order; the wallet fingerprint picks the
right result). The map cards, map sheet and guide reprint from a wallet map alone
(Check my cards), no keys needed.

## 5. Receive and refill

- **Receive** (paper only): take the next unticked receive card, give that one
  address to whoever is paying in, tick it. Each address is used once.
- **Refill** (offline, no secrets): scan the wallet map, print the next 20 cards,
  and re-show address #1 to prove it is the same wallet.

## 6. Check balance (read-only)

The online helper opens on a **Check balance** tab — the read-only front door,
separate from spending. Scan the wallet map, tap Check balance, and it looks up
every receive card up to the last printed batch (plus a gap, so a later deposit
cannot hide) and shows the total and each deposit, confirmed or not. No keys are
touched. Amounts come from each deposit's own transaction, so a lying server can
hide coins but cannot invent them; the helper says to re-check with another
server or in Sparrow before trusting a zero. "Sweep or move these deposits"
carries the found deposits straight into Prepare, with no re-scan.

## 7. Sweep (the only exit; retires the vault)

1. **Prepare** (online, no keys): wallet map → find funded addresses up to the
   last batch + 20 → a one-output transaction to the user's own wallet address →
   an unsigned sweep code.
2. **Sign** (offline): read the sweep code (one QR, an animated QR of numbered
   parts `3KP<i>/<n>/<id>:…`, or a file), see the destination, amount and fee;
   type characters 9–16 of the destination read from the user's own wallet
   screen; enter 2 cards + passphrases and sign. The signed transaction leaves
   the same three ways. One card per device: after the first signs, "sign the
   second card on another offline device" hands on a half-signed PSBT; a card
   that already signed is refused.
3. **Broadcast** (online). The server may lie (hide a deposit, fake a txid), so
   the user confirms the amount arrived **in their own wallet**, re-checks with
   another server if possible, and keeps the key cards until nothing more has
   arrived for a year.
4. **Raise fee** (if stuck): the helper turns the earlier sweep code, or the
   signed transaction plus the wallet map, into a new code with the same
   deposits, destination, lock and combine card and a higher fee (at least old
   fee + 1 sat/vB); any 2 cards sign it and it replaces the stuck one.

Every sweep signals replace-by-fee (sequence `0xfffffffd`) and sets nLockTime to
the current block-height estimate (anti-fee-sniping, as Bitcoin Core does). RBF
is not a theft risk here: a replacement needs 2 key cards, and RBF-sniping bots
only win against weak keys whose private key can be found from the revealed
public key. A lock height far above the device clock's estimate is flagged (on
every network); a wrong lock can only delay a sweep, never redirect it.

**The sweep code** (`3KSWEEP2;net=…;wallet=…;to=…;fee=…;lock=…;in=<t>:<vout>:<index>,…;tx=<raw earlier tx>,…`)
carries each deposit's **whole earlier transaction**. The signer hashes it for
the txid and reads the amount and script from it, then rebuilds the whole
transaction from its own wallet map. Why: segwit v0 signs only each input's own
amount, so with amounts merely stated by the helper (the old `3KSWEEP1`) a helper
that lied differently in two signing sessions could splice the signatures into
one sweep paying the difference as fee. Now a forged amount changes the earlier
transaction's id and the sweep spends a coin that does not exist (Core rejects it,
missing-inputs). `3KSWEEP1` codes are refused. A lying helper can still give a
wrong destination (caught by the typed middle characters) or leave a deposit out
or fake a broadcast (caught in the user's own wallet).

Also refused: a deposit not paying its claimed receive card, a repeated field, a
fee under 1 sat/vB, over 500 deposits. The helper picks deposits by default: every
**confirmed** deposit worth more than the fee it adds (~106 vB each), at most the
500 largest, so dust cannot jam a vault; the user can untick any. **Combine**
(`card=<index>` in the code) sends the picked deposits to the vault's next unused
receive card instead of out — the offline page recognises its own card and says
the vault stays open; it is used to consolidate small deposits cheaply, or to
move within the vault. A fee over 5% of the amount, or over 500 sat/vB, must be
ticked as accepted.

**PSBT in and out (BIP174).** The offline Sweep also takes a plain PSBT from
Sparrow, Nunchuk, Bitcoin Core, or a half-signed 3keys sweep. A PSBT is never
signed as it came: every input must carry its full earlier transaction and pay
one of this vault's receive cards; there must be exactly one output (no change);
the transaction is rebuilt from this page's own wallet map, keeping only the
skeleton and this vault's own signatures, and must have the same id. Tested
against Bitcoin Core both ways.

v1 signs both keys on the same offline device, one after the other (or one card
per device, above). Taproot would sign every input's amount and avoid the big
code, but Sparrow and Electrum cannot recover a Taproot multisig vault today, so
the format stays P2WSH.

## 8. Looking after it

- **Prove it before you trust it.** On a real vault, after the cards pass Check,
  send a small amount to receive card #1 and **check the balance** to confirm
  coins arrive. Do not test by sweeping or moving on mainnet: spending the vault
  publishes its script. Rehearse the full sweep on a free practice kit instead.
- **Paper that lasts.** Card stock, a laser printer, black pigment or an archival
  pen, a waterproof sleeve; optionally a steel copy of a card's words, kept with
  that card only.
- **Yearly look.** Once a year, check that each card is where the map sheet says
  and still readable (the map sheet has dated lines). Every few years, or if a
  card is worn, run Check my cards offline and copy a worn card onto a fresh one.
- **Later: legacy option.** Inheritance with a dated heir route (miniscript) was
  discussed and left out for now.

## 9. Threats

| Threat | Defence |
|---|---|
| Hacked or fake website | offline file, published hash signed with the Defenwycke key, reproducible build |
| Malware online | key screens refuse to run online; single output, middle of the address typed from the user's own wallet screen |
| Lying online helper | amounts read from the deposits' own earlier transactions; destination checked; arrival and balance checked in the user's own wallet / another server |
| Cheating device in the setup-code chain (slips in its own key) | receive cards print only after all 3 cards pass Check |
| Bad randomness | dice (≥50 rolls, ~129 bits) mixed into every key and mandatory; device RNG self-tested and fails closed if stuck or absent; dice-only mode independently checkable |
| One location lost or robbed | 2-of-3 + passphrases (6 words: out of reach even with 2 cards and the map) |
| Passphrase forgotten | sealed letter in 2 copies, in 2 more locations |
| "3keys support" scam | printed on the guide, map sheet and letter: no support, nobody genuine asks for your words |
| Author disappears | standard descriptor, recover in Sparrow / Electrum / Core |
| Copy mistakes | the separate card check, required before the receive cards print |
| Sweep stuck as fees rise | RBF signalled; Raise fee re-signs with 2 cards, from the sweep code or the signed transaction |
| Another site frames the page | both pages refuse to run inside a frame |
| Fee sniping (miner reorg for fees) | nLockTime = current height estimate |

Not defended: a user who types words into another site or reads them to a
scammer; malware on the device used to create or sign (that is why it must stay
offline). 2-of-3 here protects against loss and theft of a card, not against a
compromised creation device — and I say so plainly in the app.

## 10. Status

Released as **v1.0.0-rc.1**: a signed, reproducible release whose hash is signed
with the Defenwycke key, served from the site only after that signature and the
hashes are verified. `package.json`'s version is built into both pages (header,
and footer linking SHA256SUMS). Proven end-to-end on live signet: a real vault
funded from a faucet, the balance read through the live helper, and a sweep built,
signed offline by two different key pairs, broadcast and confirmed, emptying the
vault.

Tests (`npm test`, against a local Bitcoin Core regtest node):

- `test/e2e.mjs` — addresses from our code equal Core `deriveaddresses`, the
  descriptor checksum equals Core `getdescriptorinfo`, and a sweep signed by each
  key pair is accepted and mined.
- `test/ui.mjs` — drives the built offline page in headless Chromium under its own
  CSP: `fetch` blocked, zero network requests, Create → print → Check works,
  printed addresses and QR codes match the wallet map; also dice-only and
  each-key-on-its-own-device creation, and the device-RNG self-test refusing a
  stuck generator.
- `test/sweep-ui.mjs` — the whole sweep through both built pages against Core
  (Esplora calls answered from Core): deposits incl. batch 2 found, balance
  shown read-only, address check enforced, wrong passphrase and repeated card
  refused, signed offline, RBF + lock set, broadcast at 1 sat/vB and left stuck,
  fee raised from the same code, re-signed with another pair, replacement
  accepted and mined, vault empty, zero network requests from the offline page.
- `test/dice.mjs` — dice-only words match a from-scratch BIP39 in Python for 42
  roll strings; the word-list hash equals the official BIP39 english.txt;
  official BIP39 vectors pass.
- `test/scan.mjs` — QR scanning in the built pages through a fake camera, under
  the CSP, with zero network requests.

On-page word keyboard (`web/wordpad.js`, on Check and Sweep): words and passphrase
are tapped on the page's own keys (`inputmode="none"`), so the phone's keyboard
never sees them. QR scanning (`web/scan.js`): live camera or a photo, for public
codes only.

Still pending: an independent third-party security audit; testing on real phones
(Android Chrome, iPhone Safari) opening the saved file; a Sparrow walk-through of
the recovery guide.
