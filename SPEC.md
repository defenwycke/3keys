# 3keys — spec (draft 0.1, 06.12.2026)

Working title. A free, offline, printable 2-of-3 multisig Bitcoin vault.
Fill it like a piggy bank, hide the keys like treasure, open it with any 2 of 3.

## 1. The kit

| Item | Holds | Secret? |
|---|---|---|
| Key card ×3 | **one device** (Quick, Extra safe): printed once all 3 keys exist and **before** any words are shown, carrying the wallet map QR ("WALLET MAP · NOT THE KEY"), wallet fingerprint, Key ID, network and 12 empty lines; the words are then handwritten onto it. **Each key on its own device** (or no printer): printed blank, "Key n of 3", fingerprint and Key ID handwritten | **Yes** (words) |
| Wallet map card ×3 | only when the key cards do not carry the map (each key on its own device, combine, rebuild, no printer); printed with the kit, one kept with each key card: wallet map QR, wallet fingerprint, all 3 Key IDs | No |
| Passphrase ×3 | one per key (Extra safe only), generated: 6 random BIP39 words, lower case, joined by '-' (66 bits: a thief holding 2 cards and the map tests guesses offline, so 4 words / 44 bits was too few). Typed with spaces or capitals it still works (BIP39-word passphrases are normalised); anything else is used exactly as typed | **Yes** |
| Passphrase letter | printed with the key cards (one device: wallet fingerprint filled in; filled in by hand as each key's words are written) and again with the kit, in **2 copies** sealed in 2 places that hold no key card: 3 labelled lines and the exact form to write | **Yes** (once filled) |
| Receive card ×20 per batch | one address (QR + text, grouped by 4), number, tick box, wallet fingerprint, "used on ___ / amount ___". Printed only **after all 3 key cards pass Check** against a scanned printed wallet map card (Check is the only defence against a device or setup code that slipped in a key not on the cards); the printed practice kit is exempt | No, private |
| Vault name (optional) | a label of up to 24 characters printed next to the wallet fingerprint on every printed item; not part of the keys or wallet map, changeable and reprintable any time | No |
| Vault birthday | set-up date (dd.mm.yyyy) on the map sheet and recovery guide; for real bitcoin also the block height estimated from the device clock (an offline device cannot ask the network), so a recovery rescan knows where to start | No |
| Map sheet | where each key lives, where the passphrase letter is, setup date, batches printed, "swept on ___" | No |
| Recovery guide | how to sweep with 3keys, and **without** it (Sparrow / Electrum / Bitcoin Core) | No |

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

All key handling happens in the **offline** single HTML file. Its CSP (`connect-src 'none'`, `img-src data:` …) blocks fetch, XHR and loads, but **not** WebRTC or top-level navigation (shown in the 08.12 review), so a CSP is not an air gap. The screens that show or take words (create's dice/words/passphrase steps, Check's card entry, Sweep's signing) therefore refuse to run while `navigator.onLine` is true; on practice networks an "I understand the risk" link overrides. Every printed item states PRACTICE COINS ONLY or REAL BITCOIN, and the page follows the network the wallet map names (coin 0 or 1) rather than the dropdown.

1. **Create** (offline, on a device that never goes online again or is wiped after: the device sees all 3 keys here, so this is the riskiest moment, not the sweep). For each key: dice (~50 rolls of a d6) + `crypto.getRandomValues`, mixed by SHA-256 (either source alone is enough); or **dice only**: entropy = first 16 bytes of SHA-256(rolls as ASCII digits), the COLDCARD / SeedSigner method, so a second offline device gives the same words from the same rolls. This proves the page did not choose the words; it does not stop a compromised device from keeping them (hence the never-online device). One device (decided 08.12): make all 3 keys first (dice, then the passphrase is chosen, no words shown), then print the finished key cards (allowed online: nothing secret is on screen), then show each key's words and passphrase to write onto its printed card and into the letter (offline again). The secrets stay in memory until each key's words are on paper, then that key's are dropped. Each key on its own device keeps the old order: blank key cards first. Any number of rolls ≥ 50 is accepted and every roll is hashed in; past ~50 the 128-bit result cannot get stronger, extra rolls only cover a sloppy roll. Show 12 words → user copies by hand → generate passphrase. No typing back while creating (the user's call, 07.12: typing words is a keylogging risk on phones and repeats the separate card check, which stays its own step and never blocks printing).
   Create opens with a choice of three modes:
   - **Quick**: 50 dice rolls once for the whole vault, mixed with device randomness into all 3 keys (each key tagged apart), **no passphrases**: nothing to remember. Any 2 cards can spend. Decided 08.12 after the July 2026 COLDCARD RNG thefts: one device's randomness alone must never make all 3 keys. Tap timing/position and (Android) motion sensors are mixed in as a bonus, never counted.
   - **Extra safe**: dice (or dice only) and one passphrase per key, as below.
   - **Printed practice kit** (practice coins only, refused on mainnet): all 3 keys made at once and printed with their words and the wallet map QR on each key card, no passphrases. For learning the process.
   Dice check (`diceCheck`): after 30 rolls, flags a face that never came up, a lopsided spread (chi-square, p < 0.001), a run of 7+ of one face, or counting patterns (over half the steps ±1). Shows 6 face bars; warns, never blocks. No score for device randomness: a rigged generator passes every test. Build the wallet map. Print the kit: 3 wallet map cards, receive cards batch 1, map sheet, recovery guide.
   The default is all 3 keys on one device in one sitting: no extra questions. A small link offers
   **each key on its own device** (safest): device 1 makes Key 1 and shows a setup code
   `3KSETUP1;net=<network>;keys=[fp/48h/coinh/0h/2h]xpub` (public parts only: QR, file, text); device 2 continues from
   it, makes Key 2, shows the setup code with both; the device that makes Key 3 finishes the vault (no separate combine
   step). The code sets the network. A repeat of an earlier key is refused. Words go on blank key cards printed
   beforehand; the finished kit has one wallet map card per key (QR + wallet fingerprint + key IDs). A compromised device
   then sees at most 1 key, which cannot spend. It only protects if all 3 keys are on different devices; the page says so.
   Fallback: "Combine" joins 3 separate key codes `3KKEY1;key=<n>;net=<network>;[…]xpub`.
2. **Recovery check** (offline, before funding). The wallet map field starts empty: scan a **printed** wallet map card (2 cards without any map cannot open the vault); without a camera, paste the map and type the fingerprint printed on the card. Each key on its own device: each device checks its own card, and the last one prints the receive cards once the user confirms the others passed. Lost every map card: **rebuild** it from all 3 key cards (any order; the wallet fingerprint, printed on the receive cards and map sheet and written on the key cards, picks the right result). The map cards, map sheet and guide can be printed again from a wallet map alone (Check my cards), no keys needed. Enter each card's words + passphrase; the page proves it is Key n of this wallet map (a wrong passphrase gives a key that is not in the map, and is refused). Three proven cards ⇒ every pair can sign, so checking each card once is equivalent to checking all three pairs. The page shows the fingerprint, and addresses #1–20 only once all 3 cards have passed (so nobody funds an unproven vault from the screen).
3. **Receive** (paper only). Next unticked card, tick it.
4. **Refill** (offline, no secrets). Scan the wallet map, print the next 20, re-show address #1 to prove it is the same wallet.
5. **Sweep** (the only exit, retires the vault).
   1. *Prepare* (online, no keys): wallet map → find funded addresses up to last batch + 20 → one-output transaction to the user's own wallet address → unsigned PSBT as QR.
   2. *Sign* (offline): read the sweep code (one QR, an animated QR of numbered parts `3KP<i>/<n>:…`, or a file), show destination + amount + fee; the user types characters 9–16 of the destination read from their own wallet's screen; enter 2 cards + passphrases, sign; the signed transaction leaves the same three ways.
   3. *Broadcast* (online). The server may lie (hide a deposit, fake a txid), so the user confirms the amount arrived **in their own wallet**, re-checks with another server if possible, and keeps the key cards until nothing has arrived for a year.

   4. *Raise fee* (if stuck): the helper turns the earlier sweep code, or the signed transaction plus the wallet map
      (it refetches the deposits' earlier transactions), into a new code with the same deposits, destination, lock and
      combine card and a higher fee (at least old fee + 1 sat/vB); any 2 cards sign it and it replaces the stuck one.

   Every sweep signals replace-by-fee (sequence `0xfffffffd`) and sets nLockTime to the current block height
   (anti-fee-sniping, as Bitcoin Core does). RBF is not a theft risk here: a replacement needs 2 key cards' signatures,
   and RBF-sniping bots only win against weak keys (puzzle keys, brainwallets) whose private key can be found from the
   revealed public key. Nodes accept replacements regardless of the signal since Core 28 (full RBF), so turning it off
   would protect nothing and would only remove the fee bump. A lock height far above the device clock's estimate is
   flagged; a wrong lock can only delay a sweep, never redirect it.

   The sweep code (`3KSWEEP2;net=…;wallet=…;to=…;fee=…;lock=…;in=<t>:<vout>:<index>,…;tx=<raw earlier tx>,…`) carries each
   deposit's **whole earlier transaction**. The signer hashes it to get the txid and reads the amount and script from it,
   then rebuilds the whole transaction from its own wallet map. Why: segwit v0 signs only each input's own amount, so with
   amounts stated by the helper (the old 3KSWEEP1) a helper that lied differently in two signing sessions could splice the
   signatures into one sweep paying the difference as fee (proved on regtest in the 08.12 review: 0.99 of 2 BTC burnt).
   Now a forged amount changes the earlier transaction's id, and the sweep spends a coin that does not exist (test: Core
   rejects it, missing-inputs). 3KSWEEP1 codes are refused. A lying helper can still (a) give a wrong destination: caught
   by the typed middle characters; (c) leave a deposit out or fake a broadcast: caught in the user's own wallet.
   Also refused: a deposit not paying its claimed receive card, a repeated field, a fee under 1 sat/vB, over 500 deposits.
   The helper picks deposits: by default every **confirmed** deposit worth more than the fee it adds (an unconfirmed
   one may come from a transaction its sender can replace, which would hold the sweep up) (~106 vB each), at most the
   500 largest, so dust cannot jam a vault; the user can untick any (then the vault is not empty). **Combine**
   (`card=<index>` in the sweep code; the signer checks it is its own map's card and at most 20 cards past the highest
   deposit it collects, so a lying helper cannot park the vault where no scan or gap limit looks, or refuses) sends the picked deposits to the vault's next unused receive card instead (cheap at low fee rates; the offline
   page recognises its own card and says the vault stays open). A fee over 5% of the amount, or over 500 sat/vB,
   must be ticked as accepted. The destination's middle (characters 9–16) is hidden until typed or scanned from the
   user's own wallet. Animated QR parts carry the code's id (`3KP<i>/<n>/<id>:`) and the joined code is checked.
   Passphrases: generated ones are stored in their generated form; own ones exactly as typed (as Sparrow/Core
   use them). Check and Sign try the typed form, then the generated form.
   v1 signs both keys on the same offline device, one after the other. Taproot would sign every input's amount and avoid
   the big code, but Sparrow and Electrum cannot recover a Taproot multisig vault today, so the format stays P2WSH.

## 4. Threats

| Threat | Defence |
|---|---|
| Hacked or fake website | offline file, published hash signed with the Defenwycke key, reproducible build |
| Malware online | key screens refuse to run online; single output, middle of the address typed from the user's own wallet screen |
| Lying online helper | amounts read from the deposits' own earlier transactions; destination checked; arrival checked in the user's own wallet |
| Cheating device in the setup-code chain (slips in its own key) | receive cards print only after all 3 cards pass Check |
| Bad randomness | dice + CSPRNG mixed; dice-only mode independently checkable |
| One location lost or robbed | 2-of-3 + passphrases (6 words: out of reach even with 2 cards and the map) |
| Passphrase forgotten | sealed letter in 2 copies, 2 more locations |
| "3keys support" scam | printed on the guide, map sheet and letter: no support, nobody genuine asks for words |
| Author disappears | standard descriptor, recover in Sparrow / Core |
| Copy mistakes | the separate card check, required before the receive cards print |
| Sweep stuck as fees rise | RBF signalled; Raise fee re-signs with 2 cards, from the sweep code or the signed transaction |
| Another site frames the page | both pages refuse to run inside a frame |
| Fee sniping (miner reorg for fees) | nLockTime = current height |

Not defended: a user who types words into another site or reads them to a scammer; malware on the device used to
create or sign (that is why it must stay offline). 2-of-3 here protects against loss and theft of a card, not against
a compromised creation device: say so plainly.

## 5. Status

`npm test` runs `test/e2e.mjs` against a local Bitcoin Core regtest node:
addresses from our code == Core `deriveaddresses`, descriptor checksum == Core `getdescriptorinfo`,
and a sweep signed by each key pair is accepted and mined by Core.

`test/ui.mjs` drives the built offline page (`npm run build` → `dist/3keys.html`) in headless Chromium:
the page runs under its own CSP, `fetch` is blocked, zero network requests, Create → print → Check works,
printed addresses match, and the printed QR codes scan back to the wallet map / address.

`test/sweep-ui.mjs` runs the whole sweep through both built pages against Core regtest (helper's Esplora calls answered
from Core): deposits incl. batch 2 found, address check enforced, wrong passphrase and repeated card refused,
signed offline, RBF + lock height set, broadcast at 1 sat/vB and left stuck, fee raised from the same code,
re-signed with another key pair, replacement accepted by Core (stuck one evicted), mined at the raised fee,
vault empty, offline page made zero network requests.

`test/dice.mjs`: dice-only words match a from-scratch BIP39 in Python (hashlib only) for 42 roll strings; the word list
hash equals the official BIP39 english.txt; official BIP39 vectors pass. `test/ui.mjs` also drives dice-only creation,
and each-key-on-its-own-device creation (3 browser contexts pass the setup code along: repeat key refused, the code sets
the network, the Key 3 device's map equals the map rebuilt from the cards, all 3 cards check out; Combine fallback
refuses a code in the wrong box and a duplicate key).

`test/scan.mjs`: QR scanning in the built pages: Chromium's fake camera plays a video of a setup code and the page
reads it live under its own CSP (camera stopped after the read); a photo of a wallet map is read; an address QR
`bitcoin:BCRT1…?amount=…` becomes the plain lower-case address; zero network requests.

On-page word keyboard (`web/wordpad.js`), on Check and Sweep: words and passphrase are entered by tapping the page's own
letter keys, so the phone's keyboard (third-party keyboard apps, autocorrect, typing history) never sees them; the fields
carry `inputmode="none"`. Letters that cannot lead to a BIP39 word are disabled, a word is entered as soon as only one fits
(at most 4 letters), suggestions show while 6 or fewer fit; after 12 words it moves to the passphrase (generated
passphrases are 4 BIP39 words). "Use my keyboard instead" for a made-up passphrase. A failed check keeps the 12 words.

QR scanning (`web/scan.js`): every code field on both pages has "Scan QR": live camera via getUserMedia, or "take a
photo" (file input with capture) where a saved page cannot use the camera live. Used only for public codes.

Version: `package.json` version is built into both pages (header and footer, which points to SHA256SUMS). "How 3keys works": a plain explainer inside the offline page (works offline), linked from the home screen.

Not built yet: Sparrow cross-check of the recovery guide, reproducible build + signed release, test on real phones (Android Chrome, iPhone Safari) opening the saved file.

## Added 08.12

- **One card per device at sweep.** After the first card signs, "sign the second card on another offline device" hands on a half-signed sweep: a standard PSBT (QR, text or .psbt file) carrying every deposit's full earlier transaction. The second device reads it from its own wallet map, checks the address again (characters 9–16), and signs with any other card. A card that already signed is refused.
- **PSBT in and out (BIP174).** The offline Sweep takes a 3keys sweep code or a PSBT: from Sparrow, Nunchuk, Bitcoin Core, or a half-signed sweep. A PSBT is never signed as it came: every input must carry its full earlier transaction (amounts proven) and pay one of this vault's receive cards; there must be exactly one output (no change); the transaction is rebuilt from this page's own wallet map, keeping only the skeleton and this vault's own signatures, and must have the same id. Tested against Bitcoin Core: Core builds a PSBT from the wallet map (watch-only, as Sparrow would), 3keys signs it on two devices, Core accepts and mines it; Core reads 3keys' half-signed PSBT as "next: signer".
- **Test spend.** Before saving, send a small amount to receive card #1 and move it to the next card with 2 key cards (the helper's "Move within this vault", the combine path): proves the cards really spend, on the real network. On the map sheet: "Test spend on".
- **Paper that lasts.** Card stock, laser printer, black pigment/archival pen, waterproof sleeve; optionally a steel copy of a card's words kept with that card only.
- **Yearly look.** Once a year see that each card is where the map sheet says and readable (map sheet has dated lines); every few years, or if a card is worn, run Check my cards offline and copy a worn card onto a fresh printed one.
- **Later: legacy option.** Inheritance with a dated heir route (miniscript: heir card + either of two solicitors' cards from a fixed date; optionally both solicitors from a later date; heir card in 2 copies) was discussed and left out for now.

